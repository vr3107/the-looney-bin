// Easy Apply for jobs at companies that connected their hiring system (see /api/employers).
// GET  /api/easy-apply/jobs            → open jobs at approved companies
// GET  /api/easy-apply/form?link=&job= → that job's application questions
// POST /api/easy-apply/submit          → multipart: link, job, form (JSON), resume (file)
//
// The application is sent only when the person presses Submit in the app; nothing applies on its
// own. Up to 25 applications a day per person, and one per job.
import { json, fail, rateOk, now, clientIp, normEmail, validEmail } from "../../_lib/core.js";
import { boardJobs, applicationForm, submitApplication, openKey, linkVerified } from "../../_lib/employers.js";

const DAILY = 25;
const MAX_RESUME = 5 * 1024 * 1024;
const RESUME_TYPES = /\.(pdf|docx|doc|rtf|txt)$/i;
const cache = new Map(); // link id → { at, jobs }

async function approved(db, id) {
  return db.prepare("SELECT * FROM employer_links WHERE id = ? AND status = 'approved'").bind(String(id || "")).first();
}

export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url);
  if (params.action === "jobs") {
    const { results } = await env.DB.prepare("SELECT l.id, l.provider, l.board, l.company, l.status, l.domain_check, u.email_verified AS owner_verified FROM employer_links l LEFT JOIN users u ON u.id = l.owner_id WHERE l.status = 'approved' ORDER BY l.approved_at LIMIT 25").all();
    const lists = await Promise.allSettled(
      results.map(async (l) => {
        const hit = cache.get(l.id);
        if (hit && Date.now() - hit.at < 10 * 60_000) return hit.jobs;
        const jobs = await boardJobs(l);
        cache.set(l.id, { at: Date.now(), jobs });
        return jobs;
      }),
    );
    const verified = new Set(results.filter(linkVerified).map((l) => l.id));
    return json({
      jobs: lists.flatMap((r) => (r.status === "fulfilled" ? r.value : [])).map((j) => (verified.has(j.easyApply.link) ? { ...j, verifiedEmployer: true, easyApply: { ...j.easyApply, verified: true } } : j)),
      companies: results.map((l) => l.company),
    });
  }
  if (params.action === "form") {
    const link = await approved(env.DB, url.searchParams.get("link"));
    if (!link) return fail("not_available", 404);
    try {
      return json(await applicationForm(link, url.searchParams.get("job") || ""));
    } catch (e) {
      return fail(e.message === "not_found" ? "job_closed" : "form_unavailable", 502);
    }
  }
  return fail("not_found", 404);
}

export async function onRequestPost({ request, env, data, params }) {
  if (params.action !== "submit") return fail("not_found", 404);
  if (Number(request.headers.get("Content-Length") || 0) > MAX_RESUME + 200_000) return fail("request_too_large", 413);
  if (!/^multipart\/form-data/i.test(request.headers.get("Content-Type") || "")) return fail("multipart_required", 415);
  let fd;
  try {
    fd = await request.formData();
  } catch {
    return fail("invalid_form");
  }
  const db = env.DB,
    me = data.user,
    link = await approved(db, fd.get("link")),
    jobId = String(fd.get("job") || "").slice(0, 80);
  if (!link) return fail("not_available", 404);
  if (!/^[A-Za-z0-9-]{1,80}$/.test(jobId)) return fail("invalid_job");
  let form;
  try {
    form = JSON.parse(String(fd.get("form") || "{}"));
  } catch {
    return fail("invalid_form");
  }
  const clean = (s, n) => String(s || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, n);
  const f = {
    first_name: clean(form.first_name, 100),
    last_name: clean(form.last_name, 100),
    email: normEmail(form.email),
    phone: clean(form.phone, 40),
    cover_letter_text: clean(form.cover_letter_text, 8000),
    consent: form.consent === true,
    answers: {},
  };
  if (!f.first_name || (link.provider === "greenhouse" && !f.last_name)) return fail("name_required");
  if (!validEmail(f.email)) return fail("email_required");
  for (const [k, v] of Object.entries(form.answers || {}).slice(0, 200)) {
    if (typeof k !== "string" || k.length > 60) continue;
    f.answers[k] = Array.isArray(v) ? v.slice(0, 50).map((x) => clean(x, 200)) : clean(v, 5000);
  }
  const resume = fd.get("resume");
  if (!(resume instanceof File) || !resume.size || resume.size > MAX_RESUME || !RESUME_TYPES.test(resume.name || "")) return fail("resume_required");
  // One application per job, and a daily limit.
  if (await db.prepare("SELECT 1 FROM easy_apply_log WHERE user_id = ? AND link_id = ? AND job_id = ? AND ok = 1").bind(me.id, link.id, jobId).first()) return fail("already_applied", 409);
  if (!(await rateOk(db, "easy-apply:" + me.id, DAILY, 86400))) return fail("daily_limit", 429, { limit: DAILY });
  let key;
  try {
    key = await openKey(env, link.key_sealed, link.id);
  } catch {
    return fail("company_unavailable", 503);
  }
  let r;
  try {
    r = await submitApplication(link, key, jobId, f, resume, clientIp(request));
  } catch (e) {
    r = { ok: false, status: 0, detail: String(e?.message || e).slice(0, 200) };
  }
  await db.prepare("INSERT INTO easy_apply_log (user_id, link_id, job_id, ok, status, at) VALUES (?, ?, ?, ?, ?, ?)").bind(me.id, link.id, jobId, r.ok ? 1 : 0, r.status || 0, now()).run();
  if (r.ok) {
    await db.prepare("UPDATE employer_links SET apps_sent = apps_sent + 1, last_error = '' WHERE id = ?").bind(link.id).run();
    return json({ ok: true, company: link.company });
  }
  // The company's key was refused: pause the connection until they give a new one.
  if (r.status === 401 || r.status === 403) {
    await db.prepare("UPDATE employer_links SET status = 'paused', last_error = ? WHERE id = ?").bind(`Key refused by ${link.provider === "greenhouse" ? "Greenhouse" : "Lever"} (${r.status}). Add a new key.`, link.id).run();
    return fail("company_unavailable", 502);
  }
  if (r.status === 404) return fail("job_closed", 410);
  if (r.status === 429) return fail("company_busy", 503);
  console.error("easy apply failed", link.provider, r.status, r.detail);
  return fail("send_failed", 502, { status: r.status, detail: r.status === 400 || r.status === 422 ? String(r.detail).slice(0, 200) : undefined });
}
