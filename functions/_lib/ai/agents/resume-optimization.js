// Agent 4 — Resume Optimization: tailoring edits for one job, as a proposal the person approves.
// Uses the same prompt as /api/tailor (prompts-tailor.js). Every edit is checked on the server
// (enforceEdits): unsupported tools or skills, protected lines and new numbers are dropped. The
// before and after match % are computed by code. Nothing is saved until the person approves.
import { complete } from "../runtime.js";
import { tailorPrompt } from "../prompts-tailor.js";
import { enforceEdits, applyEdits } from "../validate.js";

export default {
  id: "resume_optimization",
  version: "1.0.0",
  tier: "quality",
  // A full rewrite with the quality model takes 30-90 seconds.
  timeoutMs: 110_000,
  tools: ["ats_breakdown"],
  prompt: "tailor@legacy",
  async run(ctx, { job, resume, job_profile, match, intensity = "balanced" }) {
    const lines = resume.text.split("\n").slice(0, 400),
      // Which section each line is in (for protected lines).
      sectionAt = (() => {
        const map = [];
        let cur = "summary";
        for (const l of lines) {
          const t = String(l).trim().toLowerCase();
          if (/^(education|academic)/.test(t)) cur = "education";
          else if (/^(certifications?|licenses)/.test(t)) cur = "certifications";
          else if (/^(experience|work experience|professional experience|employment|projects?)\b/.test(t)) cur = "experience";
          else if (/^(skills|technical skills|core skills)/.test(t)) cur = "skills";
          map.push(cur);
        }
        return (i) => map[i] || "";
      })();
    const missing = (match?.missing_must_haves || []).slice(0, 30),
      user = JSON.stringify({
        job: { title: job.title, company: job.company, location: job.location, description: job.description, targetRole: "" },
        resumeLines: lines.map((l, i) => `L${i + 1}: ${l}`).join("\n"),
        sectionsToTailor: ["summary", "skills", "experience", "projects"],
        confirmedKeywords: [],
        skillsNotInResume: missing,
        ats: { targetScore: 90, jobCoreTitle: job_profile?.title_core || "", skillsAlreadyInResume: (match?.matched_skills || []).slice(0, 40), keywordsMissingFromResume: [] },
        candidateFacts: "",
        tailoringDirection: "",
        roleChange: false,
      });
    const { parsed, model, provider } = await complete(ctx.env, { tier: "quality", system: tailorPrompt(intensity, "docx", false, null), user, maxTokens: 8000, usage: ctx.usage, isUsable: (p) => Array.isArray(p?.edits) });
    const { kept, dropped } = enforceEdits(lines, parsed.edits, { job, sectionOf: sectionAt });
    const text = applyEdits(lines, kept).join("\n"),
      before = ctx.tools.ats_breakdown(job, resume.text)?.score ?? null,
      after = ctx.tools.ats_breakdown(job, text)?.score ?? null;
    return {
      output: { overview: String(parsed.overview || "").slice(0, 1200), edits: kept.map((e) => ({ ...e, original: lines[e.line - 1] })), dropped, before_score: before, after_score: after, tailored_text: text, base_resume_id: resume.id },
      checks: { claims: (parsed.edits || []).length, dropped: dropped.length, reasons: [...new Set(dropped.map((d) => d.reason))] },
      model,
      provider,
    };
  },
  // No safe deterministic rewrite exists: report failure (today's tailoring screen still works).
  fallback() {
    return { output: { overview: "", edits: [], dropped: [], before_score: null, after_score: null, tailored_text: null, failed: true }, checks: { claims: 0, dropped: 0 } };
  },
};
