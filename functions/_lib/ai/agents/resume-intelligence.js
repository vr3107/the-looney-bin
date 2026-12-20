// Agent 2 — Resume Intelligence: roles, dates and skills the resume shows, each with a quote.
// Years of experience and the evidence lines always come from code (atsResumeYears and the
// Experience section); the model only adds structure, and every item must quote the resume.
import { complete } from "../runtime.js";
import { PROMPTS } from "../prompts.js";
import { quoteIn, str, list } from "../validate.js";
import { sha256Hex } from "../../core.js";

function evidenceLines(tools, text) {
  const sec = tools.resume_sections(text),
    src = sec.hasExperience ? `${sec.raw.experience}\n${sec.raw.summary}` : text;
  return [...new Set(String(src).split("\n").map((l) => l.replace(/^\s*(?:[•●▪*–-]|\d+[.)])\s*/, "").trim()).filter((l) => l.length >= 25 && l.length <= 400))].slice(0, 80);
}
function fromRules(tools, resume) {
  return { name: resume.name, years_total: Math.round(tools.resume_years(resume.text) * 10) / 10, roles: [], skills: [], ambiguities: [], evidence_lines: evidenceLines(tools, resume.text) };
}
const DATE = /^(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2]))?$|^present$/i;

export default {
  id: "resume_intelligence",
  version: "1.0.0",
  tier: "fast",
  tools: ["resume_sections", "resume_years", "cache_get", "cache_set"],
  prompt: PROMPTS.resume.version,
  async run(ctx, { resume }) {
    const base = fromRules(ctx.tools, resume),
      key = await sha256Hex(`${PROMPTS.resume.version}|${resume.text}`),
      cached = await ctx.tools.cache_get("resume_profile", key, "user");
    if (cached) return { output: { ...cached, ...base, roles: cached.roles, skills: cached.skills, ambiguities: cached.ambiguities, cached: true }, checks: cached.checks || { claims: 0, dropped: 0 } };
    const { parsed, model, provider } = await complete(ctx.env, { tier: "fast", system: PROMPTS.resume.system, user: PROMPTS.resume.user(resume), maxTokens: 2000, usage: ctx.usage, isUsable: (p) => p && typeof p === "object" });
    let claims = 0,
      dropped = 0;
    const roles = list(parsed.roles, 12)
      .map((r) => {
        claims++;
        const title = str(r?.title, 120),
          quote = str(r?.quote, 240);
        if (!title || !quote || !quoteIn(resume.text, quote) || !quoteIn(quote, title)) return dropped++, null;
        return { title, company: str(r.company, 120), start: DATE.test(String(r.start || "")) ? String(r.start) : null, end: DATE.test(String(r.end || "")) ? String(r.end).toLowerCase() : null, quote };
      })
      .filter(Boolean);
    const skills = list(parsed.skills, 40)
      .map((s) => {
        claims++;
        const skill = str(s?.skill, 60),
          quote = str(s?.quote, 240);
        if (!skill || !quote || !quoteIn(resume.text, quote)) return dropped++, null;
        return { skill, quote };
      })
      .filter(Boolean);
    const output = { ...base, roles, skills, ambiguities: list(parsed.ambiguities, 5).map((a) => str(a, 160)).filter(Boolean) };
    const checks = { claims, dropped, reasons: dropped ? ["quote not found in the resume"] : [] };
    await ctx.tools.cache_set("resume_profile", key, "user", { roles, skills, ambiguities: output.ambiguities, checks });
    return { output, checks, model, provider };
  },
  fallback(ctx, { resume }) {
    return { output: fromRules(ctx.tools, resume), checks: { claims: 0, dropped: 0 } };
  },
};
