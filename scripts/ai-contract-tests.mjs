// AI contract tests (run in CI by .github/workflows/checks.yml):
//   node scripts/ai-contract-tests.mjs            compare with scripts/fixtures/ai-golden.json
//   node scripts/ai-contract-tests.mjs --record   rewrite the fixture (only when a change is intended)
// A fake Workers AI binding records every model call, so the tests prove that /api/tailor and
// /api/assistant keep the same responses, the same model order and the same model inputs, and that
// the AI v2 agents validate what models return.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = path.join(ROOT, "scripts/fixtures/ai-golden.json");
const RECORD = process.argv.includes("--record");
const hash = (v) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

function fakeAI(script) {
  const calls = [];
  return {
    calls,
    run: async (model, input) => {
      calls.push({ model, input: hash(input), keys: Object.keys(input).sort() });
      const next = script(model, input, calls.length);
      if (next instanceof Error) throw next;
      return next;
    },
  };
}
// Enough of D1 for rate limits and usage rows.
function fakeDB() {
  const rows = [];
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => (/RETURNING count/.test(sql) ? { count: 1 } : null),
    run: async () => (rows.push({ sql: sql.split("(")[0].trim(), args }), { meta: { changes: 1 } }),
    all: async () => ({ results: [] }),
  });
  return { rows, prepare: (sql) => stmt(sql), batch: async (s) => Promise.all(s.map((x) => x.run())) };
}
const req = (url, body) => new Request(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://x.test", "CF-Connecting-IP": "1.2.3.4" }, body: JSON.stringify(body) });

const tailorBody = {
  mode: "tailor",
  consent: true,
  lines: ["Jordan Lee", "SUMMARY", "Data engineer with 6 years of experience.", "EXPERIENCE", "- Built Spark pipelines on AWS with Python and SQL."],
  job: { title: "Senior Data Engineer", company: "Acme", description: "Python, SQL, Spark, Airflow, AWS. 5+ years." },
  confirmedKeywords: ["Airflow"],
  ats: { targetScore: 92, jobCoreTitle: "data engineer", skillsAlreadyInResume: ["python"], keywordsMissingFromResume: ["airflow"] },
};
const editsJSON = { response: JSON.stringify({ overview: "Positioned for data engineering.", edits: [{ line: 3, op: "replace", section: "summary", text: "Data engineer with 6 years building Spark and Airflow pipelines.", reason: "lead with title", keywords: ["airflow"] }] }) };
const letterJSON = { response: JSON.stringify({ letter: "Dear Hiring Team,\n\nI am applying for the Senior Data Engineer role at Acme because my six years building Spark pipelines fit.\n\nSincerely,\nJordan Lee", highlights: ["Spark pipelines"] }) };
const quota = () => Object.assign(new Error("4006: you have used up your daily free allocation of 10,000 neurons"), {});

const CASES = {
  async tailor_first_model() {
    const { onRequestPost } = await import(path.join(ROOT, "functions/api/tailor.js"));
    const AI = fakeAI(() => editsJSON);
    const r = await onRequestPost({ request: req("https://x.test/api/tailor", tailorBody), env: { AI, DB: fakeDB() }, data: { user: { id: "u1" } } });
    return { status: r.status, body: await r.json(), calls: AI.calls };
  },
  async tailor_fallback() {
    const { onRequestPost } = await import(path.join(ROOT, "functions/api/tailor.js"));
    const AI = fakeAI((m, i, n) => (n === 1 ? new Error("500: model overloaded") : n === 2 ? { response: "not json" } : editsJSON));
    const r = await onRequestPost({ request: req("https://x.test/api/tailor", tailorBody), env: { AI, DB: fakeDB() }, data: { user: { id: "u1" } } });
    return { status: r.status, body: await r.json(), calls: AI.calls };
  },
  async tailor_quota() {
    const { onRequestPost } = await import(path.join(ROOT, "functions/api/tailor.js"));
    const AI = fakeAI(() => quota());
    const r = await onRequestPost({ request: req("https://x.test/api/tailor", tailorBody), env: { AI, DB: fakeDB() }, data: { user: { id: "u1" } } });
    const body = await r.json();
    return { status: r.status, error: body.error, attempts: body.attempts?.length, calls: AI.calls };
  },
  async cover_letter() {
    const { onRequestPost } = await import(path.join(ROOT, "functions/api/tailor.js"));
    const AI = fakeAI(() => letterJSON);
    const r = await onRequestPost({ request: req("https://x.test/api/tailor", { mode: "cover_letter", consent: true, resume: tailorBody.lines.join("\n"), job: tailorBody.job, tone: "warm", candidateName: "Jordan Lee" }), env: { AI, DB: fakeDB() }, data: { user: { id: "u1" } } });
    return { status: r.status, body: await r.json(), calls: AI.calls };
  },
  async assistant() {
    const { onRequestPost } = await import(path.join(ROOT, "functions/api/assistant.js"));
    const AI = fakeAI((m, i, n) => (n === 1 ? new Error("503") : { response: "1. Open **Find roles**.\n[FEEDBACK]" }));
    const r = await onRequestPost({ request: req("https://x.test/api/assistant", { messages: [{ role: "user", content: "how do I search jobs?" }], page: "discover" }), env: { AI, DB: fakeDB() }, data: { user: { id: "u1", account_type: "seeker" } } });
    return { status: r.status, body: await r.json(), calls: AI.calls };
  },
};

const out = {};
for (const [name, fn] of Object.entries(CASES)) out[name] = await fn();
// v2 agent checks (added with the agents; skipped while they don't exist).
const extra = fs.existsSync(path.join(ROOT, "functions/_lib/ai/agents/index.js")) ? (await import(path.join(ROOT, "scripts/ai-agent-tests.mjs"))).default : null;
if (RECORD) {
  fs.writeFileSync(FIXTURE, JSON.stringify(out, null, 2) + "\n");
  console.log("recorded", Object.keys(out).join(", "));
} else {
  const want = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  let bad = 0;
  for (const k of Object.keys(want)) {
    const same = JSON.stringify(want[k]) === JSON.stringify(out[k]);
    console.log((same ? "PASS " : "FAIL ") + k);
    if (!same) (bad++, console.log("  want", JSON.stringify(want[k]).slice(0, 600), "\n  got ", JSON.stringify(out[k]).slice(0, 600)));
  }
  if (extra) bad += await extra();
  if (bad) process.exit(1);
}
