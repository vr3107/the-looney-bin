// Agent 1 — Job Intelligence: what a posting really requires, each requirement with a quote.
// Rules first (atsJobProfile, no model); the model adds must-have vs nice-to-have, seniority and
// responsibilities. Every item the model gives must quote the posting, or it is dropped.
import { complete } from "../runtime.js";
import { PROMPTS } from "../prompts.js";
import { quoteIn, str, num, list } from "../validate.js";
import { sha256Hex } from "../../core.js";

const SENIORITY = new Set(["intern", "junior", "mid", "senior", "lead", "principal", "manager", "unknown"]),
  WORKPLACE = new Set(["remote", "hybrid", "onsite", "unknown"]);

function fromRules(tools, job) {
  const p = tools.job_rules(job);
  return {
    title: job.title,
    title_core: p.titleCore.join(" "),
    seniority: p.entry ? "junior" : p.impliedYears >= 7 ? "principal" : p.impliedYears >= 5 ? "senior" : "unknown",
    years_required: p.years || null,
    degree: p.degree || 0,
    workplace: /\bremote\b/i.test(`${job.location} ${job.description}`) ? "remote" : /\bhybrid\b/i.test(`${job.location} ${job.description}`) ? "hybrid" : "unknown",
    must_have: p.skills.filter((s) => s.weight >= 2).map((s) => ({ skill: s.term, quote: null, source: "rules" })),
    nice_to_have: p.skills.filter((s) => s.weight < 2).map((s) => ({ skill: s.term, quote: null, source: "rules" })),
    responsibilities: [],
  };
}

export default {
  id: "job_intelligence",
  version: "1.0.0",
  tier: "fast",
  tools: ["job_rules", "cache_get", "cache_set"],
  prompt: PROMPTS.job.version,
  async run(ctx, { job }) {
    const base = fromRules(ctx.tools, job),
      key = await sha256Hex(`${PROMPTS.job.version}|${job.title}|${job.description}`),
      cached = await ctx.tools.cache_get("job_profile", key, "public");
    if (cached) return { output: { ...cached, cached: true }, checks: cached.checks || { claims: 0, dropped: 0 } };
    const { parsed, model, provider } = await complete(ctx.env, { tier: "fast", system: PROMPTS.job.system, user: PROMPTS.job.user(job), maxTokens: 1400, usage: ctx.usage, isUsable: (p) => p && typeof p === "object" });
    let claims = 0,
      dropped = 0;
    const keep = (items, max) =>
      list(items, max)
        .map((x) => {
          claims++;
          const skill = str(x?.skill, 60),
            quote = str(x?.quote, 200);
          if (!skill || !quote || !quoteIn(job.description, quote)) return dropped++, null;
          return { skill, quote, source: "ai" };
        })
        .filter(Boolean);
    const must = keep(parsed.must_have, 15),
      nice = keep(parsed.nice_to_have, 10),
      resp = list(parsed.responsibilities, 6)
        .map((r) => (claims++, str(r?.text, 160) && quoteIn(job.description, r?.quote) ? { text: str(r.text, 160), quote: str(r.quote, 200) } : (dropped++, null)))
        .filter(Boolean);
    // Years: trust the model only when that number appears next to "year" in the posting.
    const yrs = num(parsed.years_required, 0, 30),
      yrsOk = yrs !== null && new RegExp(`\\b${yrs}\\s*\\+?\\s*(?:years?|yrs?)`, "i").test(job.description);
    const seen = new Set(must.map((m) => m.skill.toLowerCase())),
      mustAll = [...must, ...base.must_have.filter((m) => !seen.has(m.skill.toLowerCase()))].slice(0, 20),
      inMust = new Set(mustAll.map((m) => m.skill.toLowerCase()));
    const output = {
      ...base,
      seniority: SENIORITY.has(parsed.seniority) && parsed.seniority !== "unknown" ? parsed.seniority : base.seniority,
      years_required: yrsOk ? yrs : base.years_required,
      workplace: WORKPLACE.has(parsed.workplace) && parsed.workplace !== "unknown" ? parsed.workplace : base.workplace,
      // Model must-haves first, then rule-found ones it missed.
      must_have: mustAll,
      // A skill is listed once: as a must-have if it is one.
      nice_to_have: (nice.length ? nice : base.nice_to_have).filter((m) => !inMust.has(m.skill.toLowerCase())),
      responsibilities: resp,
    };
    const checks = { claims, dropped, reasons: dropped ? ["quote not found in the posting"] : [] };
    await ctx.tools.cache_set("job_profile", key, "public", { ...output, checks });
    return { output, checks, model, provider };
  },
  fallback(ctx, { job }) {
    return { output: fromRules(ctx.tools, job), checks: { claims: 0, dropped: 0 } };
  },
};
