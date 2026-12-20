// The AI v2 orchestrator. Workflows are fixed lists of stages written here; agents in one stage run
// side by side. A model never decides which tools or agents run.
// For every step: the agent gets only its listed tools → runs with a time limit → its output is
// validated by the agent → on any failure (or when switched off) its deterministic fallback is used
// → one ai_task_steps row is written. Model calls count toward the person's daily AI quota and the
// task's budget.
import { AGENTS } from "./agents/index.js";
import { bindTools, toolsFor } from "./tools.js";
import { now } from "../core.js";

export const BUDGET = { steps: 6, calls: 12, stepMs: 25_000 };
// How long a caller may hold the request open for each workflow. Work after the reply is cut off by
// Cloudflare about 30 seconds later, so long workflows finish inside the request.
export const MAX_WAIT = { match_analysis: 25, application_draft: 40, career_advice: 75, tailor_for_job: 110 };
const DAILY_DEFAULT = 60;

const matchInputs = {
  job_intelligence: (s) => ({ job: s.job }),
  resume_intelligence: (s) => ({ resume: s.resume }),
  matching_intelligence: (s) => ({ job: s.job, resume: s.resume, job_profile: s.out.job_intelligence, resume_profile: s.out.resume_intelligence }),
};
export const WORKFLOWS = {
  match_analysis: {
    stages: [["job_intelligence", "resume_intelligence"], ["matching_intelligence"]],
    // What each agent receives, from the loaded inputs and earlier outputs.
    input: matchInputs,
    result: (s) => ({
      ...s.out.matching_intelligence,
      job: { id: s.job.id, title: s.job.title, company: s.job.company },
      resume: { id: s.resume.id, name: s.resume.name },
      requirements: { must_have: s.out.job_intelligence?.must_have || [], nice_to_have: s.out.job_intelligence?.nice_to_have || [], responsibilities: s.out.job_intelligence?.responsibilities || [], seniority: s.out.job_intelligence?.seniority, years_required: s.out.job_intelligence?.years_required, workplace: s.out.job_intelligence?.workplace },
      resume_profile: { years_total: s.out.resume_intelligence?.years_total, roles: s.out.resume_intelligence?.roles || [], ambiguities: s.out.resume_intelligence?.ambiguities || [] },
    }),
  },
  // Release 3. Ends with a proposal the person approves (POST /api/ai/tasks/:id/approve).
  tailor_for_job: {
    stages: [["job_intelligence", "resume_intelligence"], ["matching_intelligence"], ["resume_optimization"]],
    input: { ...matchInputs, resume_optimization: (s) => ({ job: s.job, resume: s.resume, job_profile: s.out.job_intelligence, match: s.out.matching_intelligence }) },
    status: (r) => (r.edits?.length ? "needs_approval" : r.failed ? "failed" : "done"),
    result: (s) => ({ ...s.out.resume_optimization, job: { id: s.job.id, title: s.job.title, company: s.job.company }, resume: { id: s.resume.id, name: s.resume.name }, match_before: s.out.matching_intelligence?.score }),
  },
  application_draft: {
    stages: [["application_intelligence"]],
    input: { application_intelligence: (s) => ({ job: s.job, resume: s.resume, form: s.form }) },
    result: (s) => ({ ...s.out.application_intelligence, job: { id: s.job.id, title: s.job.title, company: s.job.company }, resume: { id: s.resume.id, name: s.resume.name } }),
  },
  career_advice: {
    stages: [["career_advisor"]],
    input: { career_advisor: (s) => ({ resume: s.resume, jobs: s.jobs, question: s.question }) },
    result: (s) => ({ ...s.out.career_advisor, resume: { id: s.resume.id, name: s.resume.name } }),
  },
};

class LimitError extends Error {}
// Counts one model call against the daily quota (shared with /api/tailor) and the task budget.
function quotaGuard(env, user, counter) {
  return async () => {
    if (++counter.calls > BUDGET.calls) throw Object.assign(new LimitError("budget_exceeded"), { budget: true });
    const day = new Date().toISOString().slice(0, 10),
      limit = Number(env.AI_DAILY_LIMIT) || DAILY_DEFAULT;
    const row = await env.DB.prepare("INSERT INTO usage (user_id, day, kind, count) VALUES (?, ?, 'ai', 1) ON CONFLICT(user_id, day, kind) DO UPDATE SET count = count + 1 RETURNING count").bind(user.id, day).first().catch(() => null);
    if ((row?.count || 1) > limit) throw Object.assign(new LimitError("daily_ai_limit"), { quotaLimit: true });
  };
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("step_timeout")), ms))]);

async function setTask(db, id, fields) {
  const keys = Object.keys(fields);
  await db.prepare(`UPDATE ai_tasks SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).bind(...keys.map((k) => fields[k]), now(), id).run();
}

// Runs a task row to the end. inputs = { job, resume } already loaded and owner-checked.
export async function runTask({ env, user, task, inputs, flags, waitUntil }) {
  const db = env.DB,
    wf = WORKFLOWS[task.type],
    counter = { calls: 0 },
    usage = { db, userId: user.id, taskId: task.id, feature: "", waitUntil, beforeCall: quotaGuard(env, user, counter) },
    state = { ...inputs, out: {} },
    off = new Set(flags?.agentsOff || []);
  let seq = 0;
  await setTask(db, task.id, { status: "running" });
  try {
    for (const stage of wf.stages) {
      const cur = await db.prepare("SELECT status FROM ai_tasks WHERE id = ?").bind(task.id).first();
      if (cur?.status === "cancelled") return { status: "cancelled" };
      await Promise.all(
        stage.map(async (id) => {
          const agent = AGENTS[id],
            mySeq = ++seq;
          if (mySeq > BUDGET.steps) throw Object.assign(new LimitError("budget_exceeded"), { budget: true });
          const ctx = { env, user, usage: { ...usage, feature: `agent:${id}` }, tools: toolsFor(bindTools(env, user, { ...usage, feature: `agent:${id}` }), agent.tools) },
            input = wf.input[id](state),
            t0 = Date.now();
          let res,
            status = "ok",
            reason = null;
          try {
            if (off.has(id)) throw new Error("agent_off");
            try {
              res = await withTimeout(agent.run(ctx, input), agent.timeoutMs || BUDGET.stepMs);
            } catch (e) {
              // One retry after a short pause for a temporary provider problem (busy, 5xx, timeout).
              if (e?.quotaLimit || e?.budget || e?.quota || !/busy|timeout|5\d\d|overload|unavailable|fetch failed|step_timeout/i.test(String(e?.message) + (e?.busy ? " busy" : ""))) throw e;
              await new Promise((r) => setTimeout(r, 1500));
              res = await withTimeout(agent.run(ctx, input), agent.timeoutMs || BUDGET.stepMs);
              reason = "retried once";
            }
            if (res?.output?.cached) status = "ok";
          } catch (e) {
            if (e?.quotaLimit) throw e; // stop the task: the person is out of AI calls for today
            reason = String(e?.message || e).slice(0, 120);
            res = agent.fallback(ctx, input);
            status = "fallback";
          }
          state.out[id] = res.output;
          await db
            .prepare("INSERT INTO ai_task_steps (task_id, seq, agent, agent_version, prompt_version, status, output, checks, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(task.id, mySeq, id, agent.version, agent.prompt || null, status, JSON.stringify(res.output).slice(0, 200_000), JSON.stringify({ ...(res.checks || {}), ...(reason ? { [status === "fallback" ? "fallback_reason" : "note"]: reason } : {}), ...(res.model ? { model: res.model } : {}) }), Date.now() - t0)
            .run();
        }),
      );
    }
    const result = wf.result(state),
      status = wf.status ? wf.status(result) : "done";
    await setTask(db, task.id, { status, result: JSON.stringify(result), ...(status === "failed" ? { error: "agent_failed" } : {}) });
    return { status, result };
  } catch (e) {
    const code = e?.quotaLimit ? "daily_ai_limit" : e?.budget ? "budget_exceeded" : "task_failed";
    console.warn("ai task failed", task.id, code, String(e?.message || e).slice(0, 160));
    await setTask(db, task.id, { status: "failed", error: code }).catch(() => {});
    return { status: "failed", error: code };
  }
}
