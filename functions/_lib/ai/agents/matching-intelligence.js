// Agent 3 — Matching Intelligence. The match % comes only from code (atsBreakdown, the same score
// shown everywhere in the app). Embeddings then look for requirements the score counted as missing
// but the resume describes in other words ("data integration" ↔ "built ETL pipelines"). Those are
// shown beside the score as possible matches with the resume line as evidence; the score itself
// doesn't change. No completion model is used.
import { cosine } from "../runtime.js";

// Cosine similarity needed to call a requirement and a resume line related (bge-base-en-v1.5 with its
// query instruction). Calibrated on live pairs: real concept matches scored 0.64-0.68 ("database
// conversion" ↔ "converting legacy SAS scripts and Hive queries"). Tune with AI_SEMANTIC_MIN using
// the near misses shown to admins.
const MIN = 0.64;
// bge models expect this instruction before a short search query (not before the passages).
const QUERY = "Represent this sentence for searching relevant passages: ";

export default {
  id: "matching_intelligence",
  version: "1.0.0",
  tier: "embed",
  tools: ["ats_breakdown", "embed", "is_named_tool"],
  prompt: null,
  async run(ctx, { job, resume, job_profile, resume_profile }) {
    const b = ctx.tools.ats_breakdown(job, resume.text),
      min = Number(ctx.env.AI_SEMANTIC_MIN) || MIN,
      matched = new Set(b.parts.skills.matched.map((s) => s.toLowerCase())),
      wanted = [...(job_profile?.must_have || []).map((m) => ({ ...m, must: true })), ...(job_profile?.nice_to_have || []).map((m) => ({ ...m, must: false }))],
      seen = new Set(),
      reqs = [];
    // Only concepts the AI read from the posting are matched by meaning. Named tools and products
    // from the skills dictionary (SQL Server, Kafka) need the word itself, as the score requires:
    // "PostgreSQL" is close in meaning to "SQL Server" but isn't it.
    for (const r of wanted.filter((w) => w.source === "ai")) {
      const k = r.skill.toLowerCase();
      if (matched.has(k) || seen.has(k) || ctx.tools.is_named_tool?.(r.skill)) continue;
      seen.add(k);
      reqs.push(r);
    }
    const lines = resume_profile?.evidence_lines || [];
    let semantic = [],
      near = [],
      cached = 0;
    if (reqs.length && lines.length) {
      const rq = reqs.slice(0, 25),
        a = await ctx.tools.embed(rq.map((r) => QUERY + r.skill), "public"),
        e = await ctx.tools.embed(lines, "user");
      cached = a.cached + e.cached;
      const scored = rq
        .map((r, i) => {
          let best = -1,
            at = -1;
          e.vectors.forEach((v, j) => {
            const s = cosine(a.vectors[i], v);
            if (s > best) (best = s), (at = j);
          });
          return { requirement: r.skill, must_have: r.must, posting_quote: r.quote || null, evidence: lines[at], similarity: Math.round(best * 100) / 100 };
        })
        .sort((x, y) => y.similarity - x.similarity);
      semantic = scored.filter((m) => m.similarity >= min);
      // The closest pairs below the bar: for tuning AI_SEMANTIC_MIN (shown to admins only).
      near = scored.filter((m) => m.similarity < min).slice(0, 5);
    }
    const related = new Set(semantic.map((m) => m.requirement.toLowerCase()));
    const missingMust = [...new Set([...(job_profile?.must_have || []).map((m) => m.skill), ...b.parts.skills.missingRequired])].filter((s) => !matched.has(s.toLowerCase()) && !related.has(s.toLowerCase()));
    const explanation = [
      `Match score ${b.score}% (the same score shown on the job card).`,
      semantic.length ? `${semantic.length} requirement${semantic.length === 1 ? "" : "s"} the score counts as missing may be covered in other words: ${semantic.slice(0, 3).map((m) => m.requirement).join(", ")}. Check the evidence lines; if they're right, use the posting's wording in your resume.` : "No extra requirements found in other words.",
      missingMust.length ? `Must-haves with no evidence: ${missingMust.slice(0, 6).join(", ")}.` : "Every must-have has some evidence.",
    ].join(" ");
    return {
      output: { score: b.score, parts: Object.fromEntries(Object.entries(b.parts).map(([k, v]) => [k, { pct: v.pct ?? null }])), weights: b.weights, penalty: b.penalty, matched_skills: b.parts.skills.matched, semantic, near_misses: near, missing_must_haves: missingMust, explanation, threshold: min },
      checks: { claims: semantic.length, dropped: 0, reasons: [], embeddings_cached: cached },
    };
  },
  fallback(ctx, { job, resume }) {
    const b = ctx.tools.ats_breakdown(job, resume.text);
    return { output: { score: b.score, parts: Object.fromEntries(Object.entries(b.parts).map(([k, v]) => [k, { pct: v.pct ?? null }])), weights: b.weights, penalty: b.penalty, matched_skills: b.parts.skills.matched, semantic: [], missing_must_haves: b.parts.skills.missingRequired, explanation: `Match score ${b.score}%. Meaning-based matching wasn't available this time.`, threshold: null }, checks: { claims: 0, dropped: 0 } };
  },
};
