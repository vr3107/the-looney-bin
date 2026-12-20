// Local testing only: a stand-in for Workers AI, used when the variable AI_MOCK=1 is set (it is set
// only in .dev.vars for wrangler dev; production never sets it). Gives predictable answers so the
// orchestrator, agents, validation and UI can be tested end to end without the real binding.
const CONCEPTS = { etl: "dataflow", pipeline: "dataflow", pipelines: "dataflow", integration: "dataflow", ingestion: "dataflow", streaming: "stream", kafka: "stream", kinesis: "stream", dashboards: "viz", tableau: "viz", visualization: "viz", "power": "viz" };
const word = (w) => CONCEPTS[w] || w;
function vec(text) {
  const v = new Array(256).fill(0);
  for (const w of String(text).replace(/^Represent this sentence for searching relevant passages: /, "").toLowerCase().match(/[a-z0-9+#]+/g) || []) {
    let h = 0;
    for (const c of word(w)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    // Concept words carry the meaning; other words add a little noise, like a real model.
    v[h % 256] += CONCEPTS[w] ? 1 : 0.05;
  }
  return v;
}
function fenced(text, label) {
  const m = String(text).match(new RegExp(`<<<${label}\\n([\\s\\S]*?)\\n>>>`));
  return m ? m[1] : "";
}
const TECH = /\b(Python|SQL|Spark|Airflow|AWS|Kafka|dbt|Snowflake|Docker|Kubernetes|Terraform|Tableau|Java|Scala|ETL|GCP|Azure|PostgreSQL|data integration|data pipelines)\b/g;
function quoteAround(text, i, len) {
  const words = text.slice(Math.max(0, i - 40), i + len + 40).split(/\s+/).slice(1, -1);
  return words.join(" ");
}
export function mockAI() {
  return {
    async run(model, input) {
      if (input?.text) return { shape: [input.text.length, 256], data: input.text.map(vec) };
      const sys = String(input?.messages?.[0]?.content || input?.input?.[0]?.content || ""),
        user = String(input?.messages?.[1]?.content || input?.input?.[1]?.content || "");
      if (/requirements of one job posting/.test(sys)) {
        const post = fenced(user, "POSTING"),
          must = [];
        for (const m of post.matchAll(TECH)) if (!must.some((x) => x.skill === m[0])) must.push({ skill: m[0], quote: quoteAround(post, m.index, m[0].length) });
        must.push({ skill: "Rust", quote: "deep Rust expertise required" }); // invented: validation must drop it
        const yrs = post.match(/(\d+)\+?\s*years/);
        return { response: JSON.stringify({ seniority: /senior/i.test(user) ? "senior" : "mid", years_required: yrs ? Number(yrs[1]) : null, workplace: /remote/i.test(post) ? "remote" : "unknown", must_have: must.slice(0, 8), nice_to_have: [], responsibilities: [{ text: "Build pipelines", quote: quoteAround(post, 0, 20) }] }), usage: { prompt_tokens: 900, completion_tokens: 200 } };
      }
      if (/read one resume/.test(sys)) {
        const r = fenced(user, "RESUME"),
          roles = [],
          skills = [];
        for (const line of r.split("\n")) {
          const m = line.match(/^(.*?(Engineer|Analyst|Developer|Scientist)[^,|]*)[,|]\s*([^,|]+)/);
          if (m) roles.push({ title: m[1].trim(), company: m[3].trim(), start: (line.match(/(19|20)\d{2}/) || [""])[0], end: /present/i.test(line) ? "present" : "", quote: line.trim() });
        }
        for (const m of r.matchAll(TECH)) if (!skills.some((x) => x.skill === m[0])) skills.push({ skill: m[0], quote: quoteAround(r, m.index, m[0].length) });
        skills.push({ skill: "COBOL", quote: "wrote COBOL for 20 years" }); // invented: must be dropped
        return { response: JSON.stringify({ roles, skills, ambiguities: [] }) };
      }
      if (/expert technical resume writer/.test(sys)) {
        // Tailoring: one good edit, one that invents a tool, one that inflates a number, one on a date line.
        const lines = (JSON.parse(user).resumeLines || "").split("\n"),
          find = (re) => lines.findIndex((l) => re.test(l)) + 1,
          bullet = find(/^L\d+: \s*[-•]/),
          dated = find(/(19|20)\d{2}/);
        const edits = [];
        if (bullet) edits.push({ line: bullet, op: "replace", section: "experience", text: lines[bullet - 1].replace(/^L\d+: /, "") + " for analytics teams", reason: "job wording" });
        if (bullet) edits.push({ line: bullet, op: "insert_after", section: "experience", text: "- Built streaming jobs with Flink and Kubernetes", reason: "invented" });
        if (bullet) edits.push({ line: bullet, op: "insert_after", section: "experience", text: "- Cut costs by 87% across 400 pipelines", reason: "inflated" });
        if (bullet) edits.push({ line: bullet, op: "insert_after", section: "experience", text: "- Tuned Kafka topics for the analytics teams", reason: "claims a missing job skill" });
        if (dated) edits.push({ line: dated, op: "replace", section: "experience", text: "Lead Data Engineer, 2015 - Present", reason: "protected" });
        return { response: JSON.stringify({ overview: "Positioned for the role.", edits }) };
      }
      if (/draft answers to a job application form/.test(sys)) {
        const qs = [...user.matchAll(/- name: (.+)\n  question: (.+)/g)].map((m) => ({ name: m[1], label: m[2] }));
        const r = fenced(user, "RESUME"),
          line = r.split("\n").find((l) => /Python|SQL|pipelines/i.test(l)) || r.split("\n")[0];
        return { response: JSON.stringify({ answers: qs.map((q) => (/why|interest|experience/i.test(q.label) ? { name: q.name, value: "I build data pipelines in Python and SQL.", quote: line.replace(/^[-•\s]+/, "").split(" ").slice(0, 8).join(" ") } : { name: q.name, value: "Yes", quote: "made-up quote that is not in the resume" })) }) };
      }
      if (/practical career coach/.test(sys)) {
        const gaps = JSON.parse(fenced(user, "GAPS") || "[]");
        return { response: JSON.stringify({ summary: "Focus on the skills most of your saved jobs ask for.", priorities: [...gaps.slice(0, 2).map((g) => ({ skill: g.skill, why: `In ${g.jobs} jobs.`, how: "Build a small project." })), { skill: "Underwater basket weaving", why: "x", how: "y" }], interview_questions: [{ question: "Walk me through a pipeline you built.", why: "Depth" }] }) };
      }
      return { response: "{}" };
    },
  };
}
export const withMock = (env) => (env.AI_MOCK === "1" ? { ...env, AI: mockAI() } : env);
