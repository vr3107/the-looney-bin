// AI providers for The Looney Bin: Groq (optional, secret GROQ_API_KEY) and Cloudflare Workers AI
// (binding AI in wrangler.toml). Moved here from functions/api/tailor.js so every AI feature shares
// one implementation; behavior is unchanged (scripts/ai-contract-tests.mjs checks it).
// Keys are Cloudflare Pages secrets (Settings → Variables and Secrets), never in this repo.
const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_GROQ_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-120b"];
// Groq's free tier allows about 8,000 tokens a minute (prompt + reserved answer).
const GROQ_MAX_TOKENS = 4000;
const PROVIDER_TIMEOUT_MS = 120_000;

// Cloudflare Workers AI models, tried in order.
export const MODELS = [
  "@cf/qwen/qwen3.8-27b",
  "@cf/openai/gpt-oss-120b",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
];

export function getModelText(result) {
  if (typeof result === "string") return result;
  if (typeof result?.response === "string") return result.response;
  if (typeof result?.output_text === "string") return result.output_text;
  if (Array.isArray(result?.output)) {
    const parts = [];
    for (const item of result.output)
      for (const c of item?.content || []) if (typeof c?.text === "string") parts.push(c.text);
    if (parts.length) return parts.join("\n");
  }
  const choice = result?.choices?.[0];
  const content = choice?.message?.content ?? choice?.text;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => part?.text || "").join("\n");
  return "";
}
export function parseModelJson(text) {
  const trimmed = String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {}
  const start = trimmed.indexOf("{");
  if (start < 0) throw new Error("No JSON object in model response");
  let depth = 0,
    quoted = false,
    escaped = false;
  for (let i = start; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && --depth === 0) return JSON.parse(trimmed.slice(start, i + 1));
  }
  throw new Error("Incomplete JSON object in model response");
}
export function modelInput(model, system, user, maxTokens) {
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  if (model.includes("gpt-oss"))
    return { input: messages, reasoning: { effort: "low" }, max_output_tokens: maxTokens };
  if (model.includes("qwen3"))
    return { messages, max_completion_tokens: maxTokens, reasoning_effort: "low", temperature: 0.3 };
  return { messages, max_tokens: maxTokens, temperature: 0.3 };
}
// One call to an OpenAI-compatible Chat Completions API (Groq).
export async function chatCompletion({ baseUrl, apiKey, model, system, user, maxTokens, extra = {} }) {
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: maxTokens,
      temperature: 0.3,
      ...extra,
    }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, body);
  return body;
}
// A provider error, marked as a per-minute limit ("busy", worth retrying soon) or a quota.
export function providerError(status, body) {
  const message = body?.error?.message || body?.message || `HTTP ${status}`;
  const error = new Error(`${status}: ${message}`);
  error.status = status;
  error.busy = status === 429 && /per minute|\b[TR]PM\b|try again in|too large|over capacity/i.test(message);
  error.quota = !error.busy && (status === 429 || /quota|exceeded|insufficient|credit|per day|\bTPD\b|\bRPD\b/i.test(message));
  const wait = message.match(/try again in\s+(?:(\d+)m)?([\d.]+)s/i);
  if (wait) error.retryAfterMs = (Number(wait[1] || 0) * 60 + Number(wait[2])) * 1000;
  return error;
}
// Call once more after a short per-minute wait (Groq's free tier says how long to wait).
export async function withShortRetry(call) {
  try {
    return await call();
  } catch (error) {
    if (!error.busy || !(error.retryAfterMs <= 25_000)) throw error;
    await new Promise((resolve) => setTimeout(resolve, error.retryAfterMs + 500));
    return call();
  }
}
export const gatewayOpts = (env) => (env.AI_GATEWAY_ID ? [{ gateway: { id: String(env.AI_GATEWAY_ID) } }] : []);
// Every configured provider/model, in the order they are tried.
// Options (AI v2): models = the Workers AI list to use (default MODELS, today's tailoring order);
// groq = "first" (default, today's behavior), "last" or "off".
export function aiProviders(env, maxTokens, { models = MODELS, groq = "first" } = {}) {
  const groqList = [],
    cfList = [];
  if (env.GROQ_API_KEY && groq !== "off")
    for (const model of env.GROQ_MODEL ? [env.GROQ_MODEL] : DEFAULT_GROQ_MODELS)
      groqList.push({
        name: "groq",
        model,
        run: (system, user, m) =>
          withShortRetry(() => chatCompletion({ baseUrl: GROQ_BASE_URL, apiKey: env.GROQ_API_KEY, model: m, system, user, maxTokens: Math.min(maxTokens, GROQ_MAX_TOKENS), extra: /gpt-oss|qwen3/.test(m) ? { reasoning_effort: "low" } : {} })),
      });
  if (env.AI?.run)
    // With AI_GATEWAY_ID set, calls go through Cloudflare AI Gateway (logs, caching, rate limits).
    for (const model of models) cfList.push({ name: "cloudflare", model, run: (system, user, m) => env.AI.run(m, modelInput(m, system, user, maxTokens), ...gatewayOpts(env)) });
  return groq === "last" ? [...cfList, ...groqList] : [...groqList, ...cfList];
}
// Short, key-free description of why a provider failed (shown in "attempts").
export function failureNote(error) {
  return String(error?.message || error || "failed").replace(/\s+/g, " ").replace(/(key|token|bearer)[^\s,;]*\s*[:=]?\s*\S+/gi, "$1 …").slice(0, 400);
}
