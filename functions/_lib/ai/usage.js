// One ai_usage row per model call: which feature, provider and model, success, timing, tokens.
// Never the prompt, the resume or the answer. Failures to write are ignored: usage logging must
// never break an AI feature.
import { now } from "../core.js";

export function tokensOf(result) {
  const u = result?.usage || {};
  return { input: Number(u.prompt_tokens ?? u.input_tokens) || null, output: Number(u.completion_tokens ?? u.output_tokens) || null };
}
export function logUsage(usage, row) {
  const db = usage?.db;
  if (!db?.prepare) return;
  const p = db
    .prepare("INSERT INTO ai_usage (id, user_id, task_id, feature, provider, model, ok, error, input_tokens, output_tokens, ms, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), usage.userId || null, usage.taskId || null, String(usage.feature || "other").slice(0, 60), row.provider, String(row.model).slice(0, 120), row.ok ? 1 : 0, row.error ? String(row.error).slice(0, 200) : null, row.input ?? null, row.output ?? null, Math.round(row.ms || 0), row.note ? String(row.note).slice(0, 500) : null, now())
    .run()
    .catch(() => {});
  if (usage.waitUntil) usage.waitUntil(p);
  return p;
}
