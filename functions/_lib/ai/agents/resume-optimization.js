// Agent 4 — Resume Optimization: tailoring edits for one job, as a proposal the person approves.
// Uses the same prompt as /api/tailor (prompts-tailor.js). Every edit is checked on the server
// (enforceEdits): unsupported tools or skills, protected lines and new numbers are dropped. The
// before and after match % are computed by code. Nothing is saved until the person approves.
import { runJson } from "../runtime.js";
import { tailorPrompt } from "../prompts-tailor.js";
import { enforceEdits, applyEdits } from "../validate.js";

const BULLET = /^\s*(?:[•●▪*–-]|\d+[.)])\s+/;
function splitRanges(lines) {
  if (lines.filter((l) => String(l).trim()).length < 45) return [];
  const mid = Math.floor(lines.length / 2),
    isRole = (i) => !BULLET.test(String(lines[i]).trim()) && /\b(19|20)\d{2}\b|\bpresent\b/i.test(lines[i]) && String(lines[i]).trim().length < 140;
  let split = -1;
  for (let d = 0; d < lines.length / 4 && split < 0; d++) {
    if (mid - d > 5 && isRole(mid - d)) split = mid - d;
    else if (mid + d < lines.length - 5 && isRole(mid + d)) split = mid + d;
  }
  if (split < 0) split = mid;
  return [
    { from: 1, to: split },
    { from: split + 1, to: lines.length },
  ];
}

export default {
  id: "resume_optimization",
  version: "1.0.0",
  // Used by the API and MCP (the app's own button opens the Tailor resume screen, which rewrites
  // every bullet from the browser). Live tests: one server request waiting on long full rewrites
  // is cut off by Cloudflare, so this proposal is focused (summary, skills and the most relevant
  // bullets), in two halves for long resumes, with the same providers as the Tailor screen.
  tier: "quality",
  timeoutMs: 90_000,
  tools: ["ats_breakdown"],
  prompt: "tailor@legacy",
  async run(ctx, { job, resume, job_profile, match, intensity = "light" }) {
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
      payload = (range) =>
        JSON.stringify({
          job: { title: job.title, company: job.company, location: job.location, description: job.description, targetRole: "" },
          resumeLines: lines.map((l, i) => `L${i + 1}: ${l}`).join("\n"),
          sectionsToTailor: ["summary", "skills", "experience", "projects"],
          confirmedKeywords: [],
          skillsNotInResume: missing,
          ats: { targetScore: 90, jobCoreTitle: job_profile?.title_core || "", skillsAlreadyInResume: (match?.matched_skills || []).slice(0, 40), keywordsMissingFromResume: [] },
          candidateFacts: "",
          tailoringDirection: "",
          roleChange: false,
          editRange: range || undefined,
        });
    // Long resumes: two halves at once, split at a role line (as js/ai-tailoring.js tailorRanges does).
    const ranges = splitRanges(lines),
      calls = (ranges.length ? ranges : [null]).map((range) =>
        runJson(ctx.env, tailorPrompt(intensity, "docx", false, range), payload(range), 4000, (p) => Array.isArray(p?.edits), { usage: ctx.usage }).then((r) => ({ ...r, edits: (r.parsed.edits || []).filter((e) => !range || (Number(e?.line) >= range.from && Number(e?.line) <= range.to)) })),
      );
    const parts = await Promise.allSettled(calls),
      ok = parts.filter((p) => p.status === "fulfilled").map((p) => p.value);
    if (!ok.length) throw parts[0].reason;
    const parsed = { overview: ok[0].parsed.overview, edits: ok.flatMap((r) => r.edits) },
      model = ok[0].model,
      provider = ok[0].provider;
    const missingSkills = [...new Set([...(ctx.tools.ats_breakdown(job, resume.text)?.parts.skills.missing || []), ...missing])];
    const { kept, dropped } = enforceEdits(lines, parsed.edits, { job, sectionOf: sectionAt, missingSkills });
    const text = applyEdits(lines, kept).join("\n"),
      before = ctx.tools.ats_breakdown(job, resume.text)?.score ?? null,
      after = ctx.tools.ats_breakdown(job, text)?.score ?? null;
    return {
      output: { overview: String(parsed.overview || "").slice(0, 1200), edits: kept.map((e) => ({ ...e, original: lines[e.line - 1] })), dropped, before_score: before, after_score: after, tailored_text: text, base_resume_id: resume.id },
      checks: { claims: (parsed.edits || []).length, dropped: dropped.length, reasons: [...new Set(dropped.map((d) => d.reason))], parts: parts.length, parts_failed: parts.length - ok.length },
      model,
      provider,
    };
  },
  // No safe deterministic rewrite exists: report failure (today's tailoring screen still works).
  fallback() {
    return { output: { overview: "", edits: [], dropped: [], before_score: null, after_score: null, tailored_text: null, failed: true }, checks: { claims: 0, dropped: 0 } };
  },
};
