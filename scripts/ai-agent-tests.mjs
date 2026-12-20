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
