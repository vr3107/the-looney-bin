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
const AVAILABLE = new Set(Object.keys(WORKFLOWS));
const PLANNED = new Set();
// Easy Apply questions sent by the browser (the employer's public form), trimmed and checked.
function cleanForm(form) {
  const qs = Array.isArray(form?.questions) ? form.questions.slice(0, 40) : [];
  return {
    questions: qs
      .filter((q) => q && typeof q.name === "string" && typeof q.label === "string")
      .map((q) => ({ name: q.name.slice(0, 200), label: q.label.slice(0, 300), required: !!q.required, type: ["text", "textarea", "select", "multiselect", "file"].includes(q.type) ? q.type : "text", options: Array.isArray(q.options) ? q.options.slice(0, 60).map((o) => ({ value: String(o?.value ?? "").slice(0, 200), label: String(o?.label ?? "").slice(0, 200) })) : [] })),
  };
}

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
  const tools = bindTools(env, user, {});
  let loaded;
  try {
    if (type === "career_advice") {
      loaded = { resume: await tools.read_resume({ resume_id }), jobs: await tools.read_saved_jobs({ limit: 15 }), question: String(input.question || "").slice(0, 500) };
      if (loaded.jobs.length < 2) throw new TaskError("not_enough_saved_jobs", 400);
    } else {
      if (!job_id && !job) throw new TaskError("input_invalid");
      if (type === "tailor_for_job" && !job_id) throw new TaskError("job_must_be_saved", 400);
      loaded = { job: await tools.read_job({ job_id, job, allowShort: type === "application_draft" }), resume: await tools.read_resume({ resume_id }) };
      if (type === "application_draft") {
        loaded.form = cleanForm(input.form);
        if (!loaded.form.questions.length) throw new TaskError("input_invalid");
      }
    }
  } catch (e) {
    if (e instanceof TaskError) throw e;
    throw new TaskError(e?.message === "job_too_short" ? "job_too_short" : "not_found", e?.message === "job_too_short" ? 400 : 404);
  }
  const task = { id: uid(), type };
  await db.prepare("INSERT INTO ai_tasks (id, user_id, type, status, input, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?, ?)").bind(task.id, user.id, type, JSON.stringify({ job_id: loaded.job?.id || null, job_title: loaded.job?.title || null, resume_id: loaded.resume.id, ...(loaded.jobs ? { jobs: loaded.jobs.length } : {}) }), now(), now()).run();
  const run = runTask({ env, user, task, inputs: loaded, flags, waitUntil });
  if (waitUntil) waitUntil(run.catch(() => {}));
  return { task, run };
}
export async function readTask(db, user, id) {
  const t = await db.prepare("SELECT id, type, status, input, result, error, created_at, updated_at FROM ai_tasks WHERE id = ? AND user_id = ?").bind(String(id).slice(0, 80), user.id).first();
  if (!t) return null;
  // A task still "running" after 4 minutes was cut off (the request ended): say so.
  if ((t.status === "running" || t.status === "queued") && now() - t.updated_at > 240) {
    await db.prepare("UPDATE ai_tasks SET status = 'failed', error = 'timed_out', updated_at = ? WHERE id = ? AND status IN ('running','queued')").bind(now(), t.id).run();
    t.status = "failed";
    t.error = "timed_out";
  }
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
