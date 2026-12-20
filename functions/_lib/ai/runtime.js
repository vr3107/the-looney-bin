// The shared AI runtime. Every model call in The Looney Bin goes through here:
//   runJson(env, system, user, maxTokens, isUsable, opts)  – JSON answer, provider fallback (used by /api/tailor)
//   complete(env, { tier, system, user, maxTokens, json, isUsable, usage })  – agents: by tier
//   embed(env, texts, usage)  – embeddings for semantic matching
// opts.usage = { db, userId, taskId, feature, waitUntil, beforeCall } records an ai_usage row per call;
// beforeCall() runs before each model call (the orchestrator uses it for the daily quota and budget).
import { aiProviders, getModelText, parseModelJson, failureNote, gatewayOpts } from "./providers.js";
import { tierModels } from "./models.js";
import { logUsage, tokensOf } from "./usage.js";

async function tracked(provider, system, user, usage) {
  if (usage?.beforeCall) await usage.beforeCall();
  const t0 = Date.now();
  try {
    const result = await provider.run(system, user, provider.model);
    const tok = tokensOf(result);
    logUsage(usage, { provider: provider.name, model: provider.model, ok: true, ms: Date.now() - t0, input: tok.input, output: tok.output });
    return result;
  } catch (error) {
    logUsage(usage, { provider: provider.name, model: provider.model, ok: false, ms: Date.now() - t0, error: failureNote(error) });
    throw error;
  }
}
// Tries each provider in order until one returns usable JSON. Errors carry quota/busy flags and the
// list of attempts, exactly as /api/tailor has always reported them.
async function tryProviders(providers, system, user, isUsable, usage, wantJson = true) {
  let lastError,
    quotaHit = false,
    busyHit = false,
    attempts = [];
  for (const provider of providers) {
    try {
      const result = await tracked(provider, system, user, usage);
      const text = getModelText(result);
      const parsed = wantJson ? parseModelJson(text) : String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (!wantJson && !parsed) throw new Error("Empty model response");
      if (isUsable && !isUsable(parsed)) throw new Error("Unusable model response");
      return { parsed, model: `${provider.name}:${provider.model}`, provider: provider.name, attempts };
    } catch (error) {
      if (error?.budget || error?.quotaLimit) throw error; // our own limits: stop, don't try the next model
      attempts.push({ provider: `${provider.name}:${provider.model}`, error: failureNote(error) });
      lastError = error;
      if (error?.busy) busyHit = true;
      else if (error?.quota || /4006|daily free allocation|neurons|quota|exceeded/i.test(String(error?.message))) quotaHit = true;
    }
  }
  const error = lastError || new Error("No AI provider is configured");
  error.quota = quotaHit && !busyHit;
  error.busy = busyHit;
  error.attempts = attempts;
  throw error;
}
// Today's tailoring behavior (Groq first when configured, then the quality models).
export function runJson(env, system, user, maxTokens, isUsable, opts = {}) {
  // (also used by Resume Optimization: same providers and order as the Tailor resume screen)
  return tryProviders(aiProviders(env, maxTokens), system, user, isUsable, opts.usage);
}
// Agents: a tier's models on Workers AI first, Groq (if configured) as the last fallback.
export function complete(env, { tier = "fast", system, user, maxTokens = 1500, json = true, isUsable, usage }) {
  return tryProviders(aiProviders(env, maxTokens, { models: tierModels(env, tier), groq: "last" }), system, user, isUsable, usage, json);
}
// Embeddings, batched by 50. Returns Float32Array vectors in input order.
export async function embed(env, texts, usage) {
  if (!env.AI?.run) throw Object.assign(new Error("Embeddings need the Workers AI binding"), { quota: false });
  const model = tierModels(env, "embed")[0],
    out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50).map((t) => String(t).slice(0, 2000));
    const result = await tracked({ name: "cloudflare", model, run: (s, u, m) => env.AI.run(m, { text: batch }, ...gatewayOpts(env)) }, "", "", usage);
    const data = result?.data;
    if (!Array.isArray(data) || data.length !== batch.length) throw new Error("Unexpected embedding response");
    for (const v of data) out.push(Float32Array.from(v));
  }
  return { model, vectors: out };
}
export function cosine(a, b) {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) (dot += a[i] * b[i]), (na += a[i] * a[i]), (nb += b[i] * b[i]);
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
