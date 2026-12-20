// Owners and admins: AI usage and switches.
// GET  /api/ai/admin/usage?days=7  – calls, failures, latency and tokens by feature and model; task outcomes
// GET  /api/ai/admin/flags         – current switches
// POST /api/ai/admin/flags { v2?, tailorV2?, agentsOff? } – takes effect within a minute, no deploy
import { json, fail, readJson, now } from "../../../_lib/core.js";
import { getFlags, setFlags, isStaff } from "../../../_lib/ai/flags.js";
import { AGENTS } from "../../../_lib/ai/agents/index.js";

export async function onRequestGet({ request, env, data, params }) {
  if (!isStaff(data.user)) return fail("forbidden", 403);
  const db = env.DB;
  if (params.action === "flags") return json({ flags: await getFlags(env, db), agents: Object.keys(AGENTS) });
  if (params.action !== "usage") return fail("not_found", 404);
  const days = Math.max(1, Math.min(90, Number(new URL(request.url).searchParams.get("days")) || 7)),
    since = now() - days * 86400;
  const { results: rows } = await db.prepare("SELECT feature, provider, model, ok, ms, input_tokens, output_tokens, note FROM ai_usage WHERE at > ? ORDER BY at DESC LIMIT 20000").bind(since).all();
  const groups = {};
  for (const r of rows) {
    const k = `${r.feature}|${r.provider}|${r.model}`,
      g = (groups[k] ||= { feature: r.feature, provider: r.provider, model: r.model, calls: 0, failed: 0, ms: [], input_tokens: 0, output_tokens: 0 });
    g.calls++;
    if (!r.ok) g.failed++;
    g.ms.push(r.ms);
    g.input_tokens += r.input_tokens || 0;
    g.output_tokens += r.output_tokens || 0;
  }
  const pct = (a, p) => (a.length ? a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))] : 0);
  const usage = Object.values(groups)
    .map((g) => ({ ...g, p50_ms: pct(g.ms, 0.5), p95_ms: pct(g.ms, 0.95), ms: undefined }))
    .sort((a, b) => b.calls - a.calls);
  // Server-side claim check on /api/tailor (report only): share of edits it would flag.
  let edits = 0,
    flagged = 0;
  for (const r of rows)
    if (r.feature === "tailor_check" && r.note)
      try {
        const n = JSON.parse(r.note);
        (edits += n.edits || 0), (flagged += n.flagged || 0);
      } catch {}
  const { results: tasks } = await db.prepare("SELECT type, status, COUNT(*) AS n FROM ai_tasks WHERE created_at > ? GROUP BY type, status").bind(since).all();
  const { results: steps } = await db.prepare("SELECT s.agent, s.status, COUNT(*) AS n, AVG(s.ms) AS avg_ms FROM ai_task_steps s JOIN ai_tasks t ON t.id = s.task_id WHERE t.created_at > ? GROUP BY s.agent, s.status").bind(since).all();
  const { results: fb } = await db.prepare("SELECT verdict, COUNT(*) AS n FROM ai_feedback WHERE at > ? GROUP BY verdict").bind(since).all();
  return json({ days, usage: usage.filter((u) => u.feature !== "tailor_check"), tailor_check: { edits, flagged }, tasks, steps, feedback: fb });
}
export async function onRequestPost({ request, env, data, params }) {
  if (!isStaff(data.user)) return fail("forbidden", 403);
  if (params.action !== "flags") return fail("not_found", 404);
  const { body, error } = await readJson(request, 2000);
  if (error) return error;
  await setFlags(env.DB, { v2: body.v2, tailorV2: body.tailorV2, agentsOff: body.agentsOff });
  return json({ ok: true, flags: await getFlags(env, env.DB) });
}
