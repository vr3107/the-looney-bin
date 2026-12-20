// Unit tests for the AI v2 agents (imported by scripts/ai-contract-tests.mjs). No database or real
// model: tools are stubbed and the mock model invents claims that validation must drop.
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (p) => import(path.join(ROOT, p));

export default async function () {
  const { AGENTS } = await imp("functions/_lib/ai/agents/index.js");
  const { mockAI } = await imp("functions/_lib/ai/mock.js");
  const core = await imp("functions/_lib/match-core.generated.js");
  let bad = 0;
  const { WORKFLOWS } = await imp("functions/_lib/ai/orchestrator.js");
  const okWf = (c, m) => (console.log((c ? "PASS " : "FAIL ") + m), c || bad++);
  okWf(["match_analysis", "tailor_for_job", "application_draft", "career_advice"].every((k) => WORKFLOWS[k]?.stages?.length) && Object.values(WORKFLOWS).every((w) => w.stages.flat().every((a) => AGENTS[a] && w.input[a])), "workflows: every stage names a registered agent with an input builder");
  const ok = (c, m) => (console.log((c ? "PASS " : "FAIL ") + m), c || bad++);
  const cache = new Map();
  const tools = {
    job_rules: core.atsJobProfile,
    resume_sections: core.atsResumeSections,
    resume_years: core.atsResumeYears,
    ats_breakdown: core.atsBreakdown,
    is_named_tool: (s) => core.atsJobProfile({ title: "", description: `${String(s).toLowerCase()}.` }).skills.some((x) => x.term === String(s).toLowerCase().trim()),
    cache_get: async (k, key) => cache.get(key) || null,
    cache_set: async (k, key, o, v) => cache.set(key, v),
    embed: async (texts) => ({ vectors: (await mockAI().run("e", { text: texts })).data.map((v) => Float32Array.from(v)), cached: 0 }),
  };
  const env = { AI: mockAI() },
    ctx = { env, tools, usage: {} };
  const job = { title: "Senior Data Engineer", company: "Acme", location: "Remote", description: "We need a Senior Data Engineer. Requirements: 5+ years of experience. Strong Python and SQL. Experience with data integration and Kafka is required. Nice to have: dbt. You will build pipelines for analytics teams across the company every day." };
  const resume = { id: "r1", name: "Jordan", text: "Jordan Lee\nSUMMARY\nData engineer.\nEXPERIENCE\nData Engineer, Northwind, 2019 - Present\n- Built ETL pipelines in Python and SQL that load 2 TB a day into the warehouse.\n- Designed dashboards for finance leaders using internal tools.\nEDUCATION\nBS Computer Science, 2015 - 2019" };
  const j = await AGENTS.job_intelligence.run(ctx, { job });
  ok(!j.output.must_have.some((m) => m.skill === "Rust") && j.checks.dropped >= 1, `job: invented requirement dropped (${j.checks.dropped} dropped)`);
  ok(j.output.must_have.every((m) => m.source === "rules" || job.description.includes(m.quote.split(" ")[1] || "")), "job: kept requirements quote the posting");
  ok(j.output.years_required === 5, "job: years from the posting");
  const j2 = await AGENTS.job_intelligence.run(ctx, { job });
  ok(j2.output.cached === true, "job: second run served from cache (no model call)");
  const r = await AGENTS.resume_intelligence.run(ctx, { resume });
  ok(!r.output.skills.some((s) => s.skill === "COBOL"), "resume: invented skill dropped");
  ok(r.output.years_total >= 7 && r.output.years_total < 8, `resume: years computed by code (${r.output.years_total})`);
  ok(r.output.evidence_lines.length === 3 && !r.output.evidence_lines.some((l) => /Computer Science/.test(l)), "resume: evidence lines from Experience (role line and bullets), not Education");
  const m = await AGENTS.matching_intelligence.run(ctx, { job, resume, job_profile: j.output, resume_profile: r.output });
  ok(m.output.score === core.atsBreakdown(job, resume.text).score, `match: score is the deterministic score (${m.output.score})`);
  ok(m.output.semantic.some((s) => /integration/i.test(s.requirement) && /ETL/.test(s.evidence)), "match: 'data integration' found as ETL pipelines");
  ok(m.output.missing_must_haves.includes("Kafka") || m.output.missing_must_haves.includes("kafka"), "match: Kafka still a missing must-have");
  ok(!m.output.semantic.some((s) => /kafka|sql server/i.test(s.requirement)), "match: named tools are never matched by meaning");
  ok(tools.is_named_tool("SQL Server") && tools.is_named_tool("Kafka") && !tools.is_named_tool("Database Migration"), "match: tool names told apart from concepts");
  const f = AGENTS.matching_intelligence.fallback(ctx, { job, resume });
  ok(f.output.semantic.length === 0 && f.output.score === m.output.score, "match: fallback keeps the score, no semantic claims");
  // Resume Optimization: only safe edits survive; scores computed by code.
  const tailorCtx = { ...ctx, tools: { ...tools, ats_breakdown: core.atsBreakdown } };
  const t = await AGENTS.resume_optimization.run(tailorCtx, { job, resume, job_profile: j.output, match: m.output });
  const reasons = t.output.dropped.map((d) => d.reason).join(" | ");
  ok(t.output.edits.length === 1 && /analytics teams/.test(t.output.edits[0].text), `tailor: one safe edit kept (${t.output.edits.length})`);
  ok(/doesn't show/.test(reasons) && /number/.test(reasons) && /protected/.test(reasons), "tailor: invented tool, inflated number and date-line edit dropped: " + reasons);
  ok(t.output.dropped.some((d) => /job skill/.test(d.reason) && d.terms.some((x) => /kafka/i.test(x))), "tailor: newly claiming a missing job skill (Kafka) is dropped");
  const { enforceEdits } = await imp("functions/_lib/ai/validate.js");
  const sq = enforceEdits(["SKILLS", "Languages: Python, SQL, HiveQL"], [{ line: 2, op: "replace", text: "Languages: Python, SQL, HiveQL, SQL Server" }], { job: { description: "SQL Server required" }, missingSkills: ["sql server"] });
  ok(sq.kept.length === 0 && /job skill/.test(sq.dropped[0]?.reason), "tailor: 'SQL Server' not added when the resume only shows SQL (live regression)");
  ok(typeof t.output.before_score === "number" && typeof t.output.after_score === "number" && /analytics teams/.test(t.output.tailored_text), "tailor: before/after scores and tailored text from code");
  // Application Intelligence: sensitive questions never sent; unsupported answers dropped.
  const form = { questions: [{ name: "q1", label: "Why are you interested in this role?", type: "textarea", options: [] }, { name: "q2", label: "Are you authorized to work in the US?", type: "select", options: [{ value: "1", label: "Yes" }] }, { name: "q3", label: "Do you have a security clearance?", type: "text", options: [] }, { name: "q4", label: "Gender", type: "select", options: [] }] };
  const a = await AGENTS.application_intelligence.run({ ...ctx }, { job, resume, form });
  const need = a.output.needs_user.map((n) => n.name).sort().join(",");
  ok(a.output.answers.length === 1 && a.output.answers[0].name === "q1", "application: one supported answer drafted");
  ok(need === "q2,q3,q4", `application: authorization, gender and unsupported questions left to the person (${need})`);
  // Career Advisor: priorities only from counted gaps.
  const jobs = [job, { ...job, title: "Data Engineer II", description: job.description + " Terraform and Kafka required." }, { ...job, title: "Analytics Engineer", description: "Analytics engineer. Requirements: dbt, Kafka, Looker and SQL. Build models for finance teams and partner with stakeholders across the company to deliver reliable dashboards every week." }];
  const c = await AGENTS.career_advisor.run(ctx, { resume, jobs, question: "" });
  ok(c.output.priorities.length >= 1 && !c.output.priorities.some((p) => /basket/i.test(p.skill)), "career: invented skill dropped from priorities");
  ok(c.output.gaps.some((g) => /kafka/i.test(g.skill) && g.jobs >= 2), "career: gaps counted by code across saved jobs");
  // A model returning garbage falls back cleanly.
  const broken = { ...ctx, env: { AI: { run: async () => ({ response: "not json" }) } } };
  let threw = false;
  try {
    await AGENTS.resume_intelligence.run(broken, { resume: { ...resume, text: resume.text + " " } });
  } catch {
    threw = true;
  }
  ok(threw, "resume: unusable model output throws (orchestrator then uses the fallback)");
  return bad;
}
