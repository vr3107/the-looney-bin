// POST /api/ai/tasks/:id/feedback { verdict: accepted|edited|rejected, seq?, detail? }
// POST /api/ai/tasks/:id/cancel
// POST /api/ai/tasks/:id/approve { accept: [edit index...], edits?: { index: "your text" } }
//   tailor_for_job: applies only the accepted edits (with your changes) to the original resume and
//   saves the tailored version with the job, using the same save and invention check as the MCP tool.
import { json, fail, readJson, now } from "../../../../_lib/core.js";
import { TOOLS, ToolError } from "../../../../_lib/mcp-tools.js";
import { applyEdits, unsupportedTerms } from "../../../../_lib/ai/validate.js";
import { bindTools } from "../../../../_lib/ai/tools.js";

export async function onRequestPost({ request, env, data, params }) {
  const db = env.DB,
    t = await db.prepare("SELECT id, status FROM ai_tasks WHERE id = ? AND user_id = ?").bind(String(params.id).slice(0, 80), data.user.id).first();
  if (!t) return fail("not_found", 404);
  if (params.action === "cancel") {
    if (t.status === "queued" || t.status === "running") await db.prepare("UPDATE ai_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?").bind(now(), t.id).run();
    return json({ ok: true });
  }
  if (params.action === "approve") {
    if (t.status !== "needs_approval") return fail("nothing_to_approve", 409);
    const row = await db.prepare("SELECT type, result FROM ai_tasks WHERE id = ?").bind(t.id).first(),
      r = JSON.parse(row.result || "{}");
    if (row.type !== "tailor_for_job" || !r.job?.id) return fail("nothing_to_approve", 409);
    const { body, error } = await readJson(request, 60_000);
    if (error) return error;
    const accept = new Set((Array.isArray(body.accept) ? body.accept : []).filter(Number.isInteger));
    if (!accept.size) return fail("nothing_accepted", 400);
    const resume = await bindTools(env, data.user, {}).read_resume({ resume_id: r.resume?.id }).catch(() => null);
    if (!resume) return fail("not_found", 404);
    const lines = resume.text.split("\n").slice(0, 400),
      chosen = r.edits
        .map((e, i) => (accept.has(i) ? { ...e, text: typeof body.edits?.[i] === "string" ? body.edits[i].trim().slice(0, 600) : e.text } : null))
        .filter(Boolean),
      // Terms the person typed themselves are theirs to claim; they are passed as confirmed.
      typed = Object.entries(body.edits || {}).filter(([i]) => accept.has(Number(i))).flatMap(([, v]) => unsupportedTerms(String(v), resume.text.toLowerCase(), ""));
    const text = applyEdits(lines, chosen).join("\n");
    try {
      const saved = await TOOLS.find((x) => x.name === "save_tailored_resume").run({ db, user: data.user, env, app: "AI v2" }, { job_id: r.job.id, base_resume_id: resume.id, tailored_text: text, user_confirmed_additions: typed.slice(0, 30) });
      await db.prepare("UPDATE ai_tasks SET status = 'done', approved_at = ?, updated_at = ? WHERE id = ?").bind(now(), now(), t.id).run();
      await db.prepare("INSERT OR REPLACE INTO ai_feedback (task_id, seq, user_id, verdict, detail, at) VALUES (?, -1, ?, ?, ?, ?)").bind(t.id, data.user.id, chosen.length === r.edits.length && !Object.keys(body.edits || {}).length ? "accepted" : "edited", JSON.stringify({ accepted: chosen.length, proposed: r.edits.length, changed: Object.keys(body.edits || {}).length }), now()).run();
      return json({ ok: true, saved });
    } catch (e) {
      if (e instanceof ToolError) return fail("validation_failed", 422, { message: e.message });
      throw e;
    }
  }
  if (params.action !== "feedback") return fail("not_found", 404);
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  if (!["accepted", "edited", "rejected"].includes(body.verdict)) return fail("verdict_invalid");
  const seq = Number.isInteger(body.seq) ? body.seq : -1;
  await db.prepare("INSERT INTO ai_feedback (task_id, seq, user_id, verdict, detail, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(task_id, seq, user_id) DO UPDATE SET verdict = excluded.verdict, detail = excluded.detail, at = excluded.at").bind(t.id, seq, data.user.id, body.verdict, body.detail ? JSON.stringify(body.detail).slice(0, 2000) : null, now()).run();
  return json({ ok: true });
}
