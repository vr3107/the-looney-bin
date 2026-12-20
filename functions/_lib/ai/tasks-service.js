// Starting and reading AI v2 tasks: shared by /api/ai/tasks and the MCP analyze_match tool.
import { uid, now, rateOk } from "../core.js";
import { getFlags, v2Enabled } from "./flags.js";
import { bindTools } from "./tools.js";
import { runTask, WORKFLOWS } from "./orchestrator.js";
import { withMock } from "./mock.js";

export class TaskError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
const AVAILABLE = new Set(Object.keys(WORKFLOWS)); // Release 3 adds tailor_for_job, application_draft, career_advice
const PLANNED = new Set(["tailor_for_job", "application_draft", "career_advice"]);

// Validates, loads the owner's inputs, writes the task row and starts it. Returns { task, run }.
export async function startTask({ env: realEnv, user, type, input = {}, waitUntil }) {
  const env = withMock(realEnv),
    db = env.DB,
    flags = await getFlags(env, db);
  if (flags.v2 === "off") throw new TaskError("ai_v2_disabled", 503);
  if (!v2Enabled(flags, user)) throw new TaskError("ai_v2_not_available", 403);
  if (!AVAILABLE.has(type)) throw new TaskError(PLANNED.has(type) ? "task_type_unavailable" : "task_type_invalid", 400);
  if (!env.AI?.run && !env.GROQ_API_KEY) throw new TaskError("ai_not_configured", 503);
  if (!(await rateOk(db, "ai-task:" + user.id, 20, 3600))) throw new TaskError("rate_limited", 429);
  const running = await db.prepare("SELECT COUNT(*) AS n FROM ai_tasks WHERE user_id = ? AND status IN ('queued','running') AND updated_at > ?").bind(user.id, now() - 120).first();
  if ((running?.n || 0) >= 2) throw new TaskError("rate_limited", 429);
  // Inputs: ids for the person's own data; a job the person is viewing may be sent as public text.
  const job_id = typeof input.job_id === "string" ? input.job_id.slice(0, 160) : null,
    resume_id = typeof input.resume_id === "string" ? input.resume_id.slice(0, 160) : null,
    job = input.job && typeof input.job === "object" ? { title: String(input.job.title || "").slice(0, 240), company: String(input.job.company || "").slice(0, 240), location: String(input.job.location || "").slice(0, 240), url: String(input.job.url || "").slice(0, 500), description: String(input.job.description || "").slice(0, 20_000), id: null } : null;
  if (!job_id && !job) throw new TaskError("input_invalid");
  const tools = bindTools(env, user, {});
  let loaded;
  try {
    loaded = { job: await tools.read_job({ job_id, job }), resume: await tools.read_resume({ resume_id }) };
  } catch (e) {
    throw new TaskError(e?.message === "job_too_short" ? "job_too_short" : "not_found", e?.message === "job_too_short" ? 400 : 404);
  }
  const task = { id: uid(), type };
  await db.prepare("INSERT INTO ai_tasks (id, user_id, type, status, input, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?, ?)").bind(task.id, user.id, type, JSON.stringify({ job_id: loaded.job.id, job_title: loaded.job.title, resume_id: loaded.resume.id }), now(), now()).run();
  const run = runTask({ env, user, task, inputs: loaded, flags, waitUntil });
  if (waitUntil) waitUntil(run.catch(() => {}));
  return { task, run };
}
export async function readTask(db, user, id) {
  const t = await db.prepare("SELECT id, type, status, input, result, error, created_at, updated_at FROM ai_tasks WHERE id = ? AND user_id = ?").bind(String(id).slice(0, 80), user.id).first();
  if (!t) return null;
  const { results: steps } = await db.prepare("SELECT seq, agent, agent_version, prompt_version, status, checks, ms FROM ai_task_steps WHERE task_id = ? ORDER BY seq").bind(t.id).all();
  const parse = (s) => {
    try {
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  };
  return { id: t.id, type: t.type, status: t.status, input: parse(t.input), result: parse(t.result), error: t.error, created_at: t.created_at, updated_at: t.updated_at, steps: steps.map((s) => ({ ...s, checks: parse(s.checks) })) };
}
