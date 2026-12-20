// POST /api/ai/tasks/:id/feedback { verdict: accepted|edited|rejected, seq?, detail? }
// POST /api/ai/tasks/:id/cancel
// POST /api/ai/tasks/:id/approve   (proposals arrive with Release 3 agents)
import { json, fail, readJson, now } from "../../../../_lib/core.js";

export async function onRequestPost({ request, env, data, params }) {
  const db = env.DB,
    t = await db.prepare("SELECT id, status FROM ai_tasks WHERE id = ? AND user_id = ?").bind(String(params.id).slice(0, 80), data.user.id).first();
  if (!t) return fail("not_found", 404);
  if (params.action === "cancel") {
    if (t.status === "queued" || t.status === "running") await db.prepare("UPDATE ai_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?").bind(now(), t.id).run();
    return json({ ok: true });
  }
  if (params.action === "approve") return t.status === "needs_approval" ? fail("not_implemented", 501) : fail("nothing_to_approve", 409);
  if (params.action !== "feedback") return fail("not_found", 404);
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  if (!["accepted", "edited", "rejected"].includes(body.verdict)) return fail("verdict_invalid");
  const seq = Number.isInteger(body.seq) ? body.seq : -1;
  await db.prepare("INSERT INTO ai_feedback (task_id, seq, user_id, verdict, detail, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(task_id, seq, user_id) DO UPDATE SET verdict = excluded.verdict, detail = excluded.detail, at = excluded.at").bind(t.id, seq, data.user.id, body.verdict, body.detail ? JSON.stringify(body.detail).slice(0, 2000) : null, now()).run();
  return json({ ok: true });
}
