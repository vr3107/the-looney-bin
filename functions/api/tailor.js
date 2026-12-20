// AI resume tailoring and cover letters for The Looney Bin.
// POST /api/tailor  { mode: "tailor" | "cover_letter", consent: true, ... }
//
// Providers are tried in order; one without a key is skipped, and the next is
// used if one fails or is out of quota:
//   1. Groq            secret GROQ_API_KEY  (optional: GROQ_MODEL)
//   2. Cloudflare Workers AI  binding AI (wrangler.toml)
// Keys are Cloudflare Pages secrets (Settings → Variables and Secrets), never in this repo.
// Provider code lives in functions/_lib/ai/ (shared with the help assistant and AI v2 agents).
import { runJson } from "../_lib/ai/runtime.js";
import { tailorPrompt, coverLetterPrompt } from "../_lib/ai/prompts-tailor.js";
import { reportClaims } from "../_lib/ai/validate.js";
import { logUsage } from "../_lib/ai/usage.js";
export { aiProviders, getModelText } from "../_lib/ai/providers.js"; // kept for older imports
const MAX_RESUME_CHARS = 30000;
const MAX_JOB_CHARS = 20000;
const MAX_CONTEXT_CHARS = 4000;
const MAX_LINES = 400;
const SECTIONS = new Set(["summary", "skills", "experience", "projects", "education", "certifications", "additional"]);
const requestsByIp = new Map();

function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function allowedOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}
function withinRateLimit(ip) {
  const now = Date.now();
  const current = requestsByIp.get(ip);
  if (current && now - current.startedAt < 60_000) {
    if (current.count >= 10) return false;
    current.count += 1;
  } else requestsByIp.set(ip, { startedAt: now, count: 1 });
  if (requestsByIp.size > 5000)
    for (const [key, value] of requestsByIp) if (now - value.startedAt >= 60_000) requestsByIp.delete(key);
  return true;
}
function cleanJob(job) {
  return {
    title: String(job?.title || "").slice(0, 240),
    company: String(job?.company || "").slice(0, 240),
    location: String(job?.location || "").slice(0, 240),
    description: typeof job?.description === "string" ? job.description : "",
    targetRole: String(job?.targetRole || "").slice(0, 200),
  };
}

async function handleTailor(body, env, usage) {
  const lines = Array.isArray(body.lines) ? body.lines.map((l) => String(l ?? "")).slice(0, MAX_LINES) : [];
  const resume = lines.join("\n");
  const job = cleanJob(body.job);
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const direction = typeof body.direction === "string" ? body.direction.trim() : "";
  const sections = Array.isArray(body.sections) ? [...new Set(body.sections.filter((s) => SECTIONS.has(s)))] : [...SECTIONS];
  const keywords = Array.isArray(body.confirmedKeywords)
    ? body.confirmedKeywords.filter((k) => typeof k === "string" && k.trim() && k.length <= 80).map((k) => k.trim()).slice(0, 30)
    : [];
  const intensity = ["light", "balanced", "full"].includes(body.intensity) ? body.intensity : "balanced";
  const format = body.format === "pdf" ? "pdf" : "docx";
  const roleChange = body.roleChange === true;
  if (!resume.trim() || !job.description.trim()) return json({ error: "resume_and_job_required" }, 400);
  if (resume.length > MAX_RESUME_CHARS || job.description.length > MAX_JOB_CHARS || notes.length > MAX_CONTEXT_CHARS || direction.length > 1200)
    return json({ error: "input_too_long" }, 413);
  const strList = (v, n) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").map((x) => x.slice(0, 80)).slice(0, n) : []);
  const ats = {
    targetScore: Math.min(100, Math.max(90, Number(body.ats?.targetScore) || 90)),
    jobCoreTitle: String(body.ats?.jobCoreTitle || "").slice(0, 120),
    skillsAlreadyInResume: strList(body.ats?.skillsAlreadyInResume, 40),
    keywordsMissingFromResume: strList(body.ats?.keywordsMissingFromResume, 30),
  };
  // Long resumes are tailored in parts run side by side: each request edits only its line range.
  const from = Number(body.editRange?.from),
    to = Number(body.editRange?.to);
  const range = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to >= from && to <= lines.length ? { from, to } : null;
  const numbered = lines.map((line, i) => `L${i + 1}: ${line}`).join("\n");
  const user = JSON.stringify({
    job,
    resumeLines: numbered,
    sectionsToTailor: sections,
    confirmedKeywords: keywords,
    skillsNotInResume: strList(body.skillsNotInResume, 30),
    ats,
    candidateFacts: notes,
    tailoringDirection: direction,
    roleChange,
    editRange: range || undefined,
  });
  const { parsed, model, attempts } = await runJson(env, tailorPrompt(intensity, format, roleChange, range), user, 8000, (p) => Array.isArray(p?.edits), { usage: { ...usage, feature: "tailor" } });
  let edits = Array.isArray(parsed?.edits) ? parsed.edits : [];
  if (range) edits = edits.filter((e) => Number(e?.line) >= range.from && Number(e?.line) <= range.to);
  edits = edits.slice(0, 60);
  // Server-side claim check, report only (the browser check still decides what is shown).
  try {
    logUsage({ ...usage, feature: "tailor_check" }, { provider: "validator", model: "unsupportedTerms", ok: true, ms: 0, note: JSON.stringify(reportClaims({ lines, notes, keywords, job, edits })) });
  } catch {}
  return json({ overview: String(parsed?.overview || "").slice(0, 1200), edits, model, attempts });
}

async function handleCoverLetter(body, env, usage) {
  const resume = typeof body.resume === "string" ? body.resume : "";
  const job = cleanJob(body.job);
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const tone = String(body.tone || "professional");
  const length = String(body.length || "standard");
  const name = String(body.candidateName || "").slice(0, 120);
  const manager = String(body.hiringManager || "").slice(0, 120);
  if (!resume.trim() || !job.description.trim()) return json({ error: "resume_and_job_required" }, 400);
  if (resume.length > MAX_RESUME_CHARS || job.description.length > MAX_JOB_CHARS || notes.length > MAX_CONTEXT_CHARS)
    return json({ error: "input_too_long" }, 413);
  const user = JSON.stringify({ job, resume, candidateName: name, hiringManager: manager, candidateFacts: notes });
  const { parsed, model, attempts } = await runJson(env, coverLetterPrompt(tone, length, body.roleChange === true), user, 2500, (p) => typeof p?.letter === "string" && p.letter.trim().length > 40, { usage: { ...usage, feature: "cover_letter" } });
  const letter = String(parsed?.letter || "").trim();
  if (!letter) return json({ error: "ai_generation_failed" }, 502);
  return json({ letter: letter.slice(0, 6000), highlights: Array.isArray(parsed?.highlights) ? parsed.highlights.slice(0, 8).map(String) : [], model, attempts });
}

export async function onRequestPost({ request, env, data, waitUntil }) {
  if (!allowedOrigin(request)) return json({ error: "same_origin_required" }, 403);
  if (!env.AI?.run && !env.GROQ_API_KEY) return json({ error: "ai_not_configured" }, 503);
  if (Number(request.headers.get("Content-Length") || 0) > 90_000) return json({ error: "request_too_large" }, 413);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!withinRateLimit(ip)) return json({ error: "rate_limited" }, 429);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (body?.consent !== true) return json({ error: "consent_required" }, 400);
  try {
    const usage = { db: env.DB, userId: data?.user?.id, waitUntil };
    return body.mode === "cover_letter" ? await handleCoverLetter(body, env, usage) : await handleTailor(body, env, usage);
  } catch (error) {
    // Say why, so the page can explain it (e.g. the daily Workers AI allowance is used up).
    const detail = String(error?.message || error || "").replace(/\s+/g, " ").slice(0, 200);
    const attempts = error?.attempts || [];
    if (error?.busy) return json({ error: "ai_busy", detail, attempts }, 429);
    if (error?.quota || /4006|daily free allocation|neurons|quota|exceeded/i.test(detail)) return json({ error: "ai_quota_exceeded", detail, attempts }, 429);
    return json({ error: "ai_generation_failed", detail, attempts }, 502);
  }
}
