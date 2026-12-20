// Employer connections for Easy Apply: a company connects its hiring system (Greenhouse or Lever)
// by giving The Looney Bin an apply-only key. Candidates can then apply to that company's jobs from
// The Looney Bin, and the application goes straight into the company's hiring system.
//
// Keys are encrypted (AES-256-GCM) with the EMPLOYER_KEY_SECRET Cloudflare secret before they're
// stored, are never sent back to any browser, and are used only on this server. A new connection
// waits for the site owner's approval before its jobs show, so no one can collect applicants'
// resumes through a made-up company.
import { now } from "./core.js";
import { detectAts } from "../api/detect-careers.js";

export const PROVIDERS = {
  greenhouse: { name: "Greenhouse", boardLabel: "Job board token", boardHelp: "The part after boards.greenhouse.io/ in your careers page address" },
  lever: { name: "Lever", boardLabel: "Lever site name", boardHelp: "The part after jobs.lever.co/ in your careers page address" },
};
export const okBoard = (s) => /^[a-z0-9][a-z0-9_-]{1,79}$/i.test(String(s || ""));

// ---- encryption ----
async function aesKey(env) {
  const secret = env.EMPLOYER_KEY_SECRET;
  if (!secret || secret.length < 24) return null;
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("looney-bin employer keys v1|" + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export const encryptionReady = async (env) => !!(await aesKey(env));
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function sealKey(env, plain, aad) {
  const key = await aesKey(env);
  if (!key) throw new Error("encryption_not_configured");
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, key, new TextEncoder().encode(plain));
  return b64(iv) + "." + b64(new Uint8Array(ct));
}
// aad ties the key to its connection: a sealed key copied onto another row won't decrypt.
export async function openKey(env, sealed, aad) {
  const key = await aesKey(env);
  if (!key) throw new Error("encryption_not_configured");
  const [iv, ct] = String(sealed).split(".");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: new TextEncoder().encode(aad) }, key, unb64(ct));
  return new TextDecoder().decode(pt);
}

// ---- reading jobs (public, no key needed) ----
const UA = { "User-Agent": "Mozilla/5.0 (compatible; TheLooneyBin/1.0; +https://the-looney-bin.pages.dev)", Accept: "application/json" };
async function getJson(url, ms = 9000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (r.status === 404) throw new Error("not_found");
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
const text = (html) =>
  String(html || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|h\d|li|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 12000);

// Company check: does the company's own website (its domain from the recruiter's sign-up) link to
// this job board? Looks at the home page and the usual careers addresses, plus the address the
// recruiter pasted when it's on that domain.
export async function boardOnDomain(domain, provider, board, pasted = "") {
  if (!domain) return false;
  const pages = [pasted, `https://${domain}`, `https://${domain}/careers`, `https://careers.${domain}`, `https://${domain}/jobs`, `https://jobs.${domain}`, `https://www.${domain}/careers`];
  for (const p of pages) {
    let u;
    try {
      u = new URL(p);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== domain && !host.endsWith("." + domain)) continue;
    try {
      const found = await detectAts(u);
      if (found?.ats === provider && String(found.slug).toLowerCase() === board.toLowerCase()) return true;
    } catch {}
  }
  return false;
}
// Shown to job seekers as "Verified employer": approved by the site owner, the recruiter's work
// email confirmed, and the board found on the company's own website (or checked by the owner).
export const linkVerified = (l) => l.status === "approved" && (l.domain_check === "owner_verified" || (l.domain_check === "matched" && !!l.owner_verified));

// The company name and open jobs on a board, for the connect form.
export async function boardInfo(provider, board) {
  const jobs = await boardJobs({ id: "check", provider, board, company: "" });
  let company = "";
  if (provider === "greenhouse") company = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}`).catch(() => ({}))).name || "";
  if (!company) company = board.replace(/[-_.]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return { company: String(company).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80), openJobs: jobs.length };
}

// Jobs on a connected board, in the app's job shape.
export async function boardJobs(link) {
  if (link.provider === "greenhouse") {
    const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(link.board)}/jobs?content=true`);
    return (d.jobs || []).map((j) => ({
      id: `easyapply:${link.id}:${j.id}`,
      source: "Easy Apply",
      sourceId: String(j.id),
      title: j.title,
      company: link.company,
      location: j.location?.name || "Not specified",
      url: j.absolute_url,
      description: text(j.content),
      tags: [],
      published: j.first_published || j.updated_at || "",
      easyApply: { link: link.id, job: String(j.id), provider: "greenhouse" },
    }));
  }
  if (link.provider === "lever") {
    const d = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(link.board)}?mode=json`);
    return (Array.isArray(d) ? d : []).map((j) => ({
      id: `easyapply:${link.id}:${j.id}`,
      source: "Easy Apply",
      sourceId: String(j.id),
      title: j.text,
      company: link.company,
      location: [j.categories?.location, j.workplaceType === "remote" ? "Remote" : ""].filter(Boolean).join(" · ") || "Not specified",
      url: j.hostedUrl,
      description: [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text}\n${text(l.content)}`), j.additionalPlain].filter(Boolean).join("\n\n").slice(0, 12000),
      tags: [j.categories?.commitment, j.categories?.team].filter(Boolean),
      published: j.createdAt ? new Date(j.createdAt).toISOString() : "",
      easyApply: { link: link.id, job: String(j.id), provider: "lever" },
    }));
  }
  return [];
}

// The application form for one job. Standard fields (name, email, phone, resume, cover letter) are
// handled by The Looney Bin's own form; this returns the company's other questions.
const STANDARD = new Set(["first_name", "last_name", "email", "phone", "resume", "resume_text", "cover_letter", "cover_letter_text"]);
export async function applicationForm(link, jobId) {
  if (link.provider === "greenhouse") {
    const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(link.board)}/jobs/${encodeURIComponent(jobId)}?questions=true`);
    const questions = [];
    for (const q of j.questions || []) {
      const fields = (q.fields || []).filter((f) => !STANDARD.has(f.name) && f.type !== "input_hidden");
      if (!fields.length) continue;
      // A question with several inputs (e.g. upload or type) is shown as its first supported input.
      const f = fields.find((x) => x.type !== "input_file") || fields[0];
      questions.push({
        name: f.name,
        label: String(q.label || f.name).slice(0, 300),
        required: !!q.required,
        type: { input_text: "text", textarea: "textarea", multi_value_single_select: "select", multi_value_multi_select: "multiselect", input_file: "file" }[f.type] || "text",
        options: (f.values || []).map((v) => ({ value: String(v.value), label: String(v.label).slice(0, 200) })).slice(0, 300),
      });
    }
    const gdpr = (j.data_compliance || []).some((d) => d.requires_consent || d.requires_processing_consent || d.requires_retention_consent);
    return { provider: "greenhouse", title: j.title, company: link.company, url: j.absolute_url, needsLastName: true, questions, consentRequired: gdpr, note: "" };
  }
  if (link.provider === "lever") {
    const j = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(link.board)}/${encodeURIComponent(jobId)}?mode=json`);
    return {
      provider: "lever",
      title: j.text,
      company: link.company,
      url: j.hostedUrl,
      questions: [
        { name: "org", label: "Current company", required: false, type: "text", options: [] },
        { name: "urls[LinkedIn]", label: "LinkedIn profile", required: false, type: "text", options: [] },
        { name: "urls[GitHub]", label: "GitHub", required: false, type: "text", options: [] },
        { name: "urls[Portfolio]", label: "Portfolio or website", required: false, type: "text", options: [] },
      ],
      consentRequired: false,
      note: "Lever doesn’t share a company’s extra application questions with other sites, so they may contact you for any details they still need.",
    };
  }
  throw new Error("unknown_provider");
}

// Sends the application to the company's hiring system with its key.
// form: { first_name, last_name, email, phone, cover_letter_text, answers: {name: value|[values]}, consent }
export async function submitApplication(link, key, jobId, form, resume, ip) {
  const fd = new FormData();
  const put = (k, v) => v !== undefined && v !== null && v !== "" && fd.append(k, String(v).slice(0, 10_000));
  if (link.provider === "greenhouse") {
    put("first_name", form.first_name);
    put("last_name", form.last_name);
    put("email", form.email);
    put("phone", form.phone);
    put("cover_letter_text", form.cover_letter_text);
    if (resume) fd.append("resume", resume, resume.name);
    for (const [k, v] of Object.entries(form.answers || {})) {
      if (!/^question_\d+(\[\])?$/.test(k) && !/^[a-z_]{2,40}$/.test(k)) continue;
      if (Array.isArray(v)) for (const x of v.slice(0, 50)) put(k.replace(/\[\]$/, "") + "[]", x);
      else if (v instanceof File) fd.append(k, v, v.name);
      else put(k, v);
    }
    if (form.consent) {
      put("data_compliance[gdpr_processing_consent_given]", "true");
      put("data_compliance[gdpr_retention_consent_given]", "true");
    }
    put("applicant_ip", ip);
    const r = await fetch(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(link.board)}/jobs/${encodeURIComponent(jobId)}`, {
      method: "POST",
      headers: { Authorization: "Basic " + btoa(key + ":"), "User-Agent": UA["User-Agent"] },
      body: fd,
      signal: AbortSignal.timeout(20000),
    });
    const body = await r.text().catch(() => "");
    return { ok: r.ok, status: r.status, detail: body.slice(0, 300) };
  }
  if (link.provider === "lever") {
    put("name", `${form.first_name || ""} ${form.last_name || ""}`.trim());
    put("email", form.email);
    put("phone", form.phone);
    put("comments", form.cover_letter_text);
    put("source", "The Looney Bin");
    put("ip", ip);
    if (resume) fd.append("resume", resume, resume.name);
    for (const [k, v] of Object.entries(form.answers || {})) if (/^(org|urls\[(LinkedIn|GitHub|Portfolio)\])$/.test(k) && typeof v === "string") put(k, v);
    const r = await fetch(`https://api.lever.co/v0/postings/${encodeURIComponent(link.board)}/${encodeURIComponent(jobId)}?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "User-Agent": UA["User-Agent"] },
      body: fd,
      signal: AbortSignal.timeout(20000),
    });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok && body.ok !== false, status: r.status, detail: String(body.error || body.applicationId || "").slice(0, 300) };
  }
  throw new Error("unknown_provider");
}

export const linkPublic = (l, { admin = false, mine = false } = {}) => ({
  domainCheck: mine || admin ? l.domain_check || "" : undefined,
  verified: linkVerified(l),
  id: l.id,
  provider: l.provider,
  providerName: PROVIDERS[l.provider]?.name || l.provider,
  board: l.board,
  company: l.company,
  status: l.status,
  createdAt: l.created_at,
  approvedAt: l.approved_at || null,
  applications: l.apps_sent || 0,
  lastError: mine || admin ? l.last_error || "" : undefined,
  ownerEmail: admin ? l.owner_email : undefined,
  ownerCompany: admin ? l.owner_company || "" : undefined,
  ownerVerified: admin ? !!l.owner_verified : undefined,
  ownerDomain: mine || admin ? l.owner_domain || "" : undefined,
  contact: mine || admin ? l.contact || "" : undefined,
});
export const stamp = now;
