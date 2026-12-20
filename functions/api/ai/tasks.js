// AI v2 tasks (docs/AI_ARCHITECTURE.md).
// POST /api/ai/tasks { type, input: { job_id | job, resume_id? }, wait?: seconds (up to 25-150 by type) } → 200 done / 202 running
// GET  /api/ai/tasks?limit=20                                                   → your recent tasks
import { json, fail, readJson } from "../../_lib/core.js";
import { startTask, readTask, TaskError } from "../../_lib/ai/tasks-service.js";
import { MAX_WAIT } from "../../_lib/ai/orchestrator.js";

export async function onRequestPost({ request, env, data, waitUntil }) {
  const { body, error } = await readJson(request, 30_000);
  if (error) return error;
  try {
    const { task, run } = await startTask({ env, user: data.user, type: String(body.type || ""), input: body.input || {}, waitUntil });
    const wait = Math.max(0, Math.min(MAX_WAIT[body.type] || 25, Number(body.wait) || 0)) * 1000;
    if (wait) await Promise.race([run, new Promise((r) => setTimeout(r, wait))]);
    const t = await readTask(env.DB, data.user, task.id);
    return json({ task: t }, t.status === "done" || t.status === "failed" ? 200 : 202);
  } catch (e) {
    if (e instanceof TaskError) return fail(e.code, e.status);
    throw e;
  }
}
export async function onRequestGet({ request, env, data }) {
  const limit = Math.max(1, Math.min(50, Number(new URL(request.url).searchParams.get("limit")) || 20));
  const { results } = await env.DB.prepare("SELECT id, type, status, input, error, created_at, updated_at FROM ai_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT ?").bind(data.user.id, limit).all();
  return json({ tasks: results.map((t) => ({ ...t, input: JSON.parse(t.input || "{}") })) });
}
