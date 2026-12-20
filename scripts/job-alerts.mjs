// Scheduled job-alerts check, run by .github/workflows/job-alerts.yml about every 15 minutes.
//
// 1. Proves to the site that it is this repository's workflow (GitHub's signed OIDC token, no secret).
// 2. Gets the active alerts (resume text, job titles, location, match threshold, devices, jobs already
//    sent) and any queued emails, such as invites from the admin page, which it sends first.
//    Sending hours are 6 AM–6 PM in each person's time zone: night matches wait for one 6 AM email,
//    and after 6 PM a recap email lists everything sent that day.
// 3. Searches the same sources as "Find roles" and scores each new posting with the same code
//    the site uses (the site's own js/ files, run in Node).
// 4. Sends the new jobs at or above each alert's match % by notification (web push) and email
//    (Gmail or Resend): one per job when a check finds up to 10, one combined email when it finds
//    more. Then reports back what was sent.
//
// Jobs that were checked but didn't qualify are remembered in .alerts-state/seen.json, which the
// workflow keeps in its GitHub Actions cache, so they aren't scored again. Nothing personal is
// written to the log.
//
// Env: SITE_URL (default https://the-looney-bin.pages.dev); email, optional: GMAIL_USER + GMAIL_APP_PASSWORD,
// or RESEND_API_KEY + RESEND_FROM;
// ACTIONS_ID_TOKEN_REQUEST_URL/_TOKEN (set by GitHub). DRY_RUN=1 scores without sending or reporting.

import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import webpush from "web-push";
import nodemailer from "nodemailer";
import { postingStatus } from "../functions/api/job-from-link.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = (process.env.SITE_URL || "https://the-looney-bin.pages.dev").replace(/\/$/, "");
const STATE_FILE = path.join(ROOT, ".alerts-state", "seen.json");
const AUDIENCE = "the-looney-bin-job-alerts";
const DRY = process.env.DRY_RUN === "1";
const MAX_PER_ALERT = 25; // most jobs one alert sends in one check (the rest come next check)
const SEPARATE_LIMIT = 10; // up to this many new jobs per person per check: one email and one notification per job
const PUSH_TOP = 3; // above the limit: these as their own notifications, plus one "+N more"
const SEND_FROM = 6; // emails and notifications go out from 6 AM…
const SEND_UNTIL = 18; // …until 6 PM in the person's time zone; matches found at night wait for the 6 AM email
const MAX_MORNING = 150; // most jobs per alert in one combined email
const RECAP_HOUR = 18; // the day's recap email: everything sent from SEND_FROM to SEND_UNTIL, after SEND_UNTIL
function localParts(tz, date = new Date()) {
  const f = (zone) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", hourCycle: "h23" }).formatToParts(date).map((p) => [p.type, p.value]));
  let p;
  try {
    p = f(tz);
  } catch {
    p = f("America/New_York");
  }
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
// Posting status per URL for this check (two alerts can match the same job).
const openCache = new Map();
function openCheck(url) {
  if (!openCache.has(url)) openCache.set(url, postingStatus(url).catch(() => ({ open: null })));
  return openCache.get(url);
}
function localHour(tz) {
  try {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  } catch {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  }
}
const FIRST_RUN_HOURS = 24; // a new alert only sends jobs posted this recently
// Only newly posted jobs are sent: posted within this many hours (job boards often give only the day,
// e.g. Workday's "Posted Yesterday", hence two days). Jobs with no posting date are not sent, since
// they may be old postings the checker just hadn't read before.
const FRESH_HOURS = 48;
const SEEN_DAYS = 60;
const day = () => Math.floor(Date.now() / 86400000);
const log = (...a) => console.log("[alerts]", ...a);

// ---------- talking to the site ----------
async function oidcToken() {
  if (process.env.ALERTS_TOKEN) return process.env.ALERTS_TOKEN; // local testing only
  const url = process.env.ACTIONS_ID_TOKEN_REQUEST_URL,
    bearer = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) throw new Error("No GitHub OIDC token: run this from the job-alerts workflow (permissions: id-token: write).");
  const r = await fetch(`${url}&audience=${encodeURIComponent(AUDIENCE)}`, { headers: { Authorization: `Bearer ${bearer}` } });
  if (!r.ok) throw new Error(`OIDC token request failed: ${r.status}`);
  return (await r.json()).value;
}
let TOKEN = "";
async function siteApi(method, p, body) {
  const r = await fetch(SITE + p, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, Origin: SITE, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${p} → ${r.status} ${j.error || ""}`);
  return j;
}

// ---------- the site's own search and scoring code, run in Node ----------
function decode(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)));
}
function siteContext() {
  const stub = () =>
    new Proxy(function () {}, {
      get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === "length" ? 0 : stub()),
      apply: () => stub(),
      construct: () => stub(),
    });
  const memory = new Map();
  const storage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
  // Site-relative URLs go to the live site; /api calls carry the workflow's proof of identity.
  const siteFetch = (url, opts = {}) => {
    let u = String(url instanceof URL ? url.href : url);
    if (u.startsWith("/") || !/^https?:/.test(u)) u = new URL(u, SITE + "/").href;
    if (u.startsWith(SITE + "/api/")) opts = { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${TOKEN}`, Origin: SITE } };
    return fetch(u, { signal: AbortSignal.timeout(30000), ...opts });
  };
  const ctx = {
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    fetch: siteFetch,
    URL,
    URLSearchParams,
    AbortSignal,
    AbortController,
    TextEncoder,
    TextDecoder,
    Intl,
    structuredClone,
    crypto: globalThis.crypto,
    Blob,
    document: stub(),
    localStorage: storage,
    sessionStorage: storage,
    navigator: { userAgent: "LooneyBinJobAlerts", onLine: true },
    location: { href: SITE + "/", origin: SITE, hostname: new URL(SITE).hostname, pathname: "/", search: "", hash: "" },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    indexedDB: stub(),
    requestAnimationFrame: () => 0,
    history: stub(),
    CustomEvent: class {},
    Event: class {},
    HTMLElement: class {},
    DOMParser: class {
      parseFromString(s) {
        const text = decode(String(s).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "));
        return { body: { textContent: text }, querySelectorAll: () => [], querySelector: () => null };
      }
    },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["app-core.js", "location-matching.js", "geo-search.js", "search-relevance.js", "job-search.js", "company-jobs.js", "job-index.js", "job-cards.js", "resume-analysis.js", "tailoring-controls.js", "ats-score.js"])
    vm.runInContext(fs.readFileSync(path.join(ROOT, "js", f), "utf8"), ctx, { filename: f });
  return ctx;
}

// All postings for one search (job titles + place), from the same sources as Find roles.
async function gather(ctx, roles, location) {
  const run = (code) => vm.runInContext(code, ctx);
  ctx.__roles = roles;
  ctx.__loc = String(location || "").trim().toLowerCase();
  return run(`(async () => {
    const parsed = parseJobSearch(__roles), terms = parsed.terms, plain = terms.map((t) => t.raw).join(", ") || __roles;
    const quiet = () => {};
    const groups = await Promise.all([
      loadJobicy(quiet).catch(() => []), loadArbeitnow(quiet).catch(() => []), loadRemoteOK(quiet).catch(() => []), loadRemotive(quiet).catch(() => []),
      loadDiceJobs(plain, __loc, null).catch(() => []),
      window.loadExtraJobSources(terms, plain, __loc, quiet, null).catch(() => []),
    ]);
    const all = uniqueJobs(groups.flat());
    return { parsed, jobs: all.filter((j) => !jobExcluded(j, parsed.exclude) && jobMatchesLocation(__loc, j.location, j.tags, j.source) && (!terms.length || terms.some((r) => roleRelevance(j, r) > 0))) };
  })()`);
}

// ---------- state ----------
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { alerts: {} };
  }
}
function saveState(state) {
  const cutoff = day() - SEEN_DAYS;
  for (const [id, seen] of Object.entries(state.alerts)) for (const [k, d] of Object.entries(seen)) if (d < cutoff) delete seen[k];
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state));
}

// ---------- sending ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function emailHtml(a, j) {
  const site = `${SITE}/#alerts`;
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · JOB ALERT</div>
    <div style="background:#fff;border-radius:14px;padding:22px;margin-top:10px;border:1px solid #e9ece7">
      <div style="display:inline-block;background:#d7f46a;color:#202720;font-weight:800;border-radius:20px;padding:4px 12px;font-size:14px">${j.score}% match</div>
      <h1 style="font-size:21px;margin:12px 0 4px">${esc(j.title)}</h1>
      <div style="font-size:15px;color:#4a524a">${esc(j.company)}${j.location ? " · " + esc(j.location) : ""}</div>
      ${j.salary ? `<div style="font-size:14px;color:#4a524a;margin-top:4px">${esc(j.salary)}</div>` : ""}
      <p style="font-size:14px;color:#4a524a;margin:14px 0">Matched against your resume <b>${esc(a.resume.name)}</b>${j.matched.length ? ` · skills: ${esc(j.matched.slice(0, 6).join(", "))}` : ""}.</p>
      ${j.snippet ? `<p style="font-size:13.5px;line-height:1.5;color:#4a524a;border-left:3px solid #e9ece7;padding-left:10px">${esc(j.snippet)}…</p>` : ""}
      <a href="${esc(j.url)}" style="display:inline-block;background:#315e48;color:#fff;text-decoration:none;border-radius:10px;padding:11px 18px;font-weight:700;margin-top:8px">View the job</a>
      <a href="${esc(site)}" style="display:inline-block;color:#315e48;text-decoration:none;padding:11px 12px;font-weight:600">Open The Looney Bin</a>
    </div>
    <p style="font-size:12px;color:#80877f;margin-top:14px">You get this because of your job alert for "${esc(a.roles)}" at ${a.threshold}%+. Change or pause it under Job alerts: ${esc(site)}</p>
  </div></body></html>`;
}
// More than SEPARATE_LIMIT new jobs in one check: one email listing them all, best match first.
function jobCard(j) {
  return `<div style="border-top:1px solid #e9ece7;padding:14px 0">
      <span style="display:inline-block;background:#d7f46a;color:#202720;font-weight:800;border-radius:20px;padding:2px 10px;font-size:13px">${j.score}% match</span>
      <div style="font-size:17px;font-weight:700;margin:8px 0 2px"><a href="${esc(j.url)}" style="color:#202720;text-decoration:none">${esc(j.title)}</a></div>
      <div style="font-size:14px;color:#4a524a">${esc(j.company)}${j.location ? " · " + esc(j.location) : ""}${j.salary ? " · " + esc(j.salary) : ""}</div>
      ${j.matched.length ? `<div style="font-size:13px;color:#80877f;margin-top:4px">Skills you match: ${esc(j.matched.slice(0, 6).join(", "))}</div>` : ""}
      <a href="${esc(j.url)}" style="display:inline-block;background:#315e48;color:#fff;text-decoration:none;border-radius:9px;padding:8px 14px;font-weight:700;font-size:13.5px;margin-top:9px">View the job</a>
    </div>`;
}
function digestHtml(groups, total, note = "") {
  const site = `${SITE}/#alerts`;
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · JOB ALERTS</div>
    <h1 style="font-size:22px;margin:8px 0 4px">${total} new job match${total === 1 ? "" : "es"}${note ? " " + esc(note) : ""}</h1>
    ${groups
      .map(
        ({ a, jobs }) => `<div style="background:#fff;border-radius:14px;padding:6px 20px 8px;margin-top:14px;border:1px solid #e9ece7">
      <div style="font-size:13px;color:#80877f;padding:12px 0 2px">Alert: <b style="color:#202720">${esc(a.roles)}</b> · ${esc(a.location || "Anywhere")} · ${a.threshold}%+ · resume <b style="color:#202720">${esc(a.resume.name)}</b></div>
      ${jobs.map(jobCard).join("")}
    </div>`,
      )
      .join("")}
    <p style="font-size:13px;margin-top:16px"><a href="${esc(site)}" style="color:#315e48;font-weight:700">Open The Looney Bin</a></p>
    <p style="font-size:12px;color:#80877f">You get this because of your job alerts. Change, pause or delete them under Job alerts: ${esc(site)}</p>
  </div></body></html>`;
}
const digestText = (groups, total) =>
  `${total} new job matches\n\n` +
  groups.map(({ a, jobs }) => `Alert: ${a.roles} · ${a.location || "Anywhere"} · ${a.threshold}%+ · resume ${a.resume.name}\n\n` + jobs.map((j) => `${j.score}% · ${j.title}\n${j.company}${j.location ? " · " + j.location : ""}\n${j.url}\n`).join("\n")).join("\n\n") +
  `\nManage alerts: ${SITE}/#alerts`;
// Invite emails queued by the admin page (outbox).
function inviteHtml(m) {
  const until = m.expires ? new Date(m.expires * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN</div>
    <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
      <h1 style="font-size:22px;margin:0 0 10px">You're invited to The Looney Bin</h1>
      <p style="font-size:15px;line-height:1.55;color:#4a524a">${
        m.recruiter
          ? `${esc(m.from)} invited you to connect your company to The Looney Bin Easy Apply, so job seekers can apply to your open jobs in one step, straight into your Greenhouse or Lever account.`
          : `${esc(m.from)} invited you to The Looney Bin: search jobs across hundreds of company career sites, see how well each one matches your resume, tailor your resume for a job, track your applications, and get alerts when a new matching job is posted.`
      }</p>
      <a href="${esc(m.link)}" style="display:inline-block;background:#315e48;color:#fff;text-decoration:none;border-radius:10px;padding:12px 20px;font-weight:700;margin:8px 0">Create your account</a>
      <p style="font-size:13px;color:#80877f;margin-top:14px">Or go to ${esc(SITE)}/signup and enter this invite code: <b style="color:#202720">${esc(m.code)}</b>${until ? `<br>The invite expires on ${esc(until)}.` : ""}</p>
    </div>
    <p style="font-size:12px;color:#80877f;margin-top:14px">If you weren't expecting this, you can ignore this email.</p>
  </div></body></html>`;
}
// Recruiters confirm their work email with this one-time link.
function verifyHtml(m) {
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#2b3f5c;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · RECRUITERS</div>
    <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
      <h1 style="font-size:22px;margin:0 0 10px">Confirm your work email</h1>
      <p style="font-size:15px;line-height:1.55;color:#4a524a">Hi ${esc(m.name || "there")}, confirm that this is your work email${m.company ? ` at ${esc(m.company)}` : ""} to finish setting up your recruiter account. You can then connect your company's jobs to Easy Apply.</p>
      <a href="${esc(m.link)}" style="display:inline-block;background:#2b3f5c;color:#fff;text-decoration:none;border-radius:10px;padding:12px 20px;font-weight:700;margin:8px 0">Confirm my email</a>
      ${m.code ? `<p style="font-size:15px;color:#4a524a;margin:14px 0 4px">Or enter this code in your recruiter workspace:</p><div style="font:700 28px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:6px;color:#202720;background:#f2f4f7;border-radius:10px;padding:12px 16px;display:inline-block">${esc(m.code)}</div>` : ""}
      <p style="font-size:13px;color:#80877f;margin-top:14px">The link and code work once and expire in ${esc(String(m.hours || 48))} hours.</p>
    </div>
    <p style="font-size:12px;color:#80877f;margin-top:14px">If you didn't create a recruiter account on The Looney Bin, ignore this email and nothing will happen.</p>
  </div></body></html>`;
}
// Forgot password: a one-time link and code, then a notice once the password is changed.
function resetHtml(m) {
  const color = m.recruiter ? "#2b3f5c" : "#315e48";
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:${color};font-weight:700;letter-spacing:.04em">THE LOONEY BIN${m.recruiter ? " · RECRUITERS" : ""}</div>
    <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
      <h1 style="font-size:22px;margin:0 0 10px">Reset your password</h1>
      <p style="font-size:15px;line-height:1.55;color:#4a524a">Hi ${esc(m.name || "there")}, someone asked to reset the password for your account. If it was you, choose a new one:</p>
      <a href="${esc(m.link)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;border-radius:10px;padding:12px 20px;font-weight:700;margin:8px 0">Choose a new password</a>
      <p style="font-size:15px;color:#4a524a;margin:14px 0 4px">Or enter this code on the reset page:</p>
      <div style="font:700 28px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:6px;color:#202720;background:#f2f4f7;border-radius:10px;padding:12px 16px;display:inline-block">${esc(m.code)}</div>
      <p style="font-size:13px;color:#80877f;margin-top:14px">The link and code work once and expire in ${esc(String(m.minutes || 60))} minutes. Never share this code; The Looney Bin will never ask you for it.</p>
    </div>
    <p style="font-size:12px;color:#80877f;margin-top:14px">If you didn't ask for this, ignore this email. Your password stays the same.</p>
  </div></body></html>`;
}
function resetDoneHtml(m) {
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN</div>
    <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
      <h1 style="font-size:21px;margin:0 0 10px">Your password was changed</h1>
      <p style="font-size:15px;line-height:1.55;color:#4a524a">Hi ${esc(m.name || "there")}, the password for your account was just reset. Every device was signed out and connected apps were disconnected.</p>
      <p style="font-size:15px;line-height:1.55;color:#4a524a">If this wasn't you, reset your password again right away at <a href="${esc(SITE)}/reset" style="color:#315e48">${esc(SITE)}/reset</a> and tell the site admin.</p>
    </div>
  </div></body></html>`;
}
// To the admin team: a crash (server or browser error).
function crashHtml(m) {
  const where = m.source === "browser" ? "In someone's browser" : "On the server (API)";
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720"><div style="max-width:600px;margin:0 auto;padding:24px">
  <div style="font-size:13px;color:#9a2f27;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · CRASH REPORT</div>
  <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
    <h1 style="font-size:19px;margin:0 0 8px">${esc(m.message)}</h1>
    <div style="font-size:13px;color:#80877f;margin-bottom:12px">${esc(where)}${m.path ? ` · ${esc(m.path)}` : ""} · seen ${esc(String(m.count))} time${m.count === 1 ? "" : "s"}${m.repeat ? " (still happening)" : " (new)"}</div>
    ${m.detail ? `<pre style="font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;background:#f6f7f4;border-radius:8px;padding:10px;white-space:pre-wrap;overflow:auto;max-height:260px">${esc(m.detail)}</pre>` : ""}
    <a href="${esc(m.site || SITE)}" style="display:inline-block;background:#315e48;color:#fff;text-decoration:none;border-radius:10px;padding:11px 18px;font-weight:700;margin-top:10px">Open Admin › Site health</a>
    <p style="font-size:12px;color:#80877f;margin-top:12px">You'll hear about this error again at most every 6 hours while it continues.</p>
  </div></div></body></html>`;
}
// To the site owner: new feedback from a user.
function feedbackHtml(m) {
  const kind = { bug: "🐞 Bug", idea: "💡 Idea", question: "❓ Question", praise: "🎉 Praise", other: "💬 Feedback" }[m.feedbackKind] || "💬 Feedback";
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · FEEDBACK</div>
    <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
      <h1 style="font-size:20px;margin:0 0 6px">${esc(kind)}${m.rating ? ` · ${"★".repeat(m.rating)}${"☆".repeat(5 - m.rating)}` : ""}</h1>
      <div style="font-size:13px;color:#80877f;margin-bottom:12px">From ${esc(m.from)} (${m.accountType === "recruiter" ? "recruiter" : "job seeker"})${m.page ? ` · on ${esc(m.page)}` : ""}</div>
      <p style="font-size:15px;line-height:1.55;white-space:pre-wrap;margin:0 0 14px">${esc(m.message)}</p>
      <a href="${esc(m.site || SITE)}" style="display:inline-block;background:#315e48;color:#fff;text-decoration:none;border-radius:10px;padding:11px 18px;font-weight:700">Open Admin › Feedback</a>
    </div>
  </div></body></html>`;
}
// To the site owner: a new company connection to review (and a reminder after 24 hours).
const CHECK_TEXT = {
  matched: "✓ Their company website links to this job board.",
  not_found: "⚠ This job board wasn't found on their company website. Check it before approving.",
  no_domain: "⚠ The recruiter's account has no company website on record.",
  owner_verified: "✓ Checked by you.",
};
function reviewHtml(m) {
  const rows = [
    ["Company", m.company],
    ["Job board", `${m.provider} · ${m.board}`],
    ["Recruiter", `${m.recruiter}${m.recruiterCompany ? " (" + m.recruiterCompany + ")" : ""}`],
    ["Company website", m.domain || "not given"],
  ];
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · ADMIN</div>
    <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7">
      <h1 style="font-size:21px;margin:0 0 10px">${m.reminder ? "Still waiting: " : "New company to review: "}${esc(m.company)}</h1>
      <p style="font-size:15px;color:#4a524a">${m.reminder ? "This company has waited over 24 hours. Recruiters are told reviews take 24–48 hours." : "A recruiter connected a company to Easy Apply. Please review it within 24–48 hours."}</p>
      <table style="font-size:14px;border-collapse:collapse;margin:8px 0">${rows.map(([k, v]) => `<tr><td style="color:#80877f;padding:3px 14px 3px 0">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
      <p style="font-size:14px;margin:10px 0">${esc(CHECK_TEXT[m.check] || "")}</p>
      <a href="${esc(m.site || SITE)}" style="display:inline-block;background:#315e48;color:#fff;text-decoration:none;border-radius:10px;padding:11px 18px;font-weight:700">Review in Admin › People and invites</a>
    </div>
  </div></body></html>`;
}
const reviewText = (m) => `${m.reminder ? "Still waiting (over 24 hours): " : "New company to review: "}${m.company}\n\nJob board: ${m.provider} · ${m.board}\nRecruiter: ${m.recruiter}${m.recruiterCompany ? " (" + m.recruiterCompany + ")" : ""}\nCompany website: ${m.domain || "not given"}\n${CHECK_TEXT[m.check] || ""}\n\nReview it in Admin › People and invites: ${m.site || SITE}`;
async function sendOutbox(items) {
  const sent = [],
    failed = [];
  for (const m of items || []) {
    let ok;
    if (m.kind === "invite") {
      const what = m.recruiter ? "connect your company to The Looney Bin Easy Apply" : "join The Looney Bin";
      ok = await deliver(m.to, `${m.from} invited you to The Looney Bin`, inviteHtml(m), `${m.from} invited you to ${what}.\n\nCreate your account: ${m.link}\n\nOr go to ${SITE}/signup and enter this invite code: ${m.code}`);
    } else if (m.kind === "verify") ok = await deliver(m.to, `${m.code ? m.code + " is your" : "Confirm your"} work email code for The Looney Bin`, verifyHtml(m), `Confirm your work email${m.company ? " at " + m.company : ""} for your recruiter account on The Looney Bin:\n\n${m.link}\n\n${m.code ? "Or enter this code in your recruiter workspace: " + m.code + "\n\n" : ""}The link and code work once and expire in ${m.hours || 48} hours. If you didn't sign up, ignore this email.`);
    else if (m.kind === "reset") ok = await deliver(m.to, `${m.code} is your password reset code for The Looney Bin`, resetHtml(m), `Someone asked to reset the password for your The Looney Bin account. If it was you, choose a new password:\n\n${m.link}\n\nOr enter this code on the reset page: ${m.code}\n\nThe link and code work once and expire in ${m.minutes || 60} minutes. Never share this code. If you didn't ask for this, ignore this email; your password stays the same.`);
    else if (m.kind === "reset_done") ok = await deliver(m.to, "Your The Looney Bin password was changed", resetDoneHtml(m), `The password for your The Looney Bin account was just reset. Every device was signed out and connected apps were disconnected.\n\nIf this wasn't you, reset it again right away at ${SITE}/reset and tell the site admin.`);
    else if (m.kind === "crash") ok = await deliver(m.to, `⚠ ${m.repeat ? "Still crashing" : "Crash"}: ${String(m.message).slice(0, 80)}`, crashHtml(m), `${m.source === "browser" ? "Browser" : "Server"} error${m.path ? " · " + m.path : ""} · seen ${m.count} time(s):\n\n${m.message}\n\n${m.detail || ""}\n\nAdmin › Site health: ${m.site || SITE}`);
    else if (m.kind === "feedback") ok = await deliver(m.to, `New feedback (${m.feedbackKind || "other"}): ${String(m.message).replace(/\s+/g, " ").slice(0, 60)}`, feedbackHtml(m), `${m.from} (${m.accountType === "recruiter" ? "recruiter" : "job seeker"}) sent feedback (${m.feedbackKind || "other"})${m.rating ? ` · ${m.rating}/5` : ""}${m.page ? ` · on ${m.page}` : ""}:\n\n${m.message}\n\nSee all feedback in Admin › Feedback: ${m.site || SITE}`);
    else if (m.kind === "review") ok = await deliver(m.to, `${m.reminder ? "Reminder: " : ""}${m.company} is waiting for Easy Apply approval`, reviewHtml(m), reviewText(m));
    else continue;
    (ok ? sent : failed).push(m.id);
  }
  if (sent.length || failed.length) log(`site emails: ${sent.length} sent, ${failed.length} failed`);
  return { outboxSent: sent, outboxFailed: failed };
}
// The 6 PM recap: every job sent today, best match first, in one email.
function recapHtml(jobs, dayLabel) {
  const site = `${SITE}/#alerts`;
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    <div style="font-size:13px;color:#315e48;font-weight:700;letter-spacing:.04em">THE LOONEY BIN · TODAY'S JOB MATCHES</div>
    <h1 style="font-size:22px;margin:8px 0 4px">${jobs.length} job match${jobs.length === 1 ? "" : "es"} today</h1>
    <div style="font-size:14px;color:#80877f">${esc(dayLabel)}, 6 AM – 6 PM: everything your alerts sent today, in one place.</div>
    <div style="background:#fff;border-radius:14px;padding:6px 20px 8px;margin-top:14px;border:1px solid #e9ece7">
      ${jobs.map((j) => jobCard({ matched: [], salary: "", ...j })).join("")}
    </div>
    <p style="font-size:13px;margin-top:16px"><a href="${esc(site)}" style="color:#315e48;font-weight:700">See them day by day in The Looney Bin</a></p>
    <p style="font-size:12px;color:#80877f">Matches found after 6 PM come together in tomorrow's 6 AM email. Manage alerts: ${esc(site)}</p>
  </div></body></html>`;
}
// Email goes through Gmail (free, no domain needed: GMAIL_USER + GMAIL_APP_PASSWORD) or Resend
// (RESEND_API_KEY, for a verified domain). Gmail is used when both are set.
const GMAIL = process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD;
const emailReady = () => !!(GMAIL || process.env.RESEND_API_KEY);
let gmail = null;
async function sendEmail(a, j) {
  if (!a.email) return false;
  return deliver(a.email, `${j.score}% match: ${j.title} at ${j.company}`, emailHtml(a, j), `${j.score}% match with your resume "${a.resume.name}"\n\n${j.title}\n${j.company}${j.location ? " · " + j.location : ""}\n\nView the job: ${j.url}\n\nManage alerts: ${SITE}/#alerts`);
}
async function sendDigest(to, groups, note = "") {
  const all = groups.flatMap((g) => g.jobs),
    top = all.reduce((x, y) => (y.score > x.score ? y : x));
  return deliver(to, `${all.length} new job match${all.length === 1 ? "" : "es"}${note ? " " + note : ""} · top: ${top.score}% ${top.title} at ${top.company}`, digestHtml(groups, all.length, note), digestText(groups, all.length));
}
async function deliver(to, subject, html, text) {
  if (!to || !emailReady()) return false;
  if (GMAIL) {
    // GMAIL_USER may be a +address ("you+alerts@gmail.com"): Gmail signs in with the plain
    // address, and the emails show the +address as the sender.
    const sender = process.env.GMAIL_USER.trim(),
      login = sender.replace(/\+[^@]*@/, "@");
    gmail ||= nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: login, pass: process.env.GMAIL_APP_PASSWORD.replace(/\s+/g, "") } });
    try {
      await gmail.sendMail({ from: `"The Looney Bin" <${process.env.GMAIL_USER.trim()}>`, to, subject, html, text });
      return true;
    } catch (e) {
      log("email failed", e.responseCode || e.code || "");
      return false;
    }
  }
  const key = process.env.RESEND_API_KEY;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM || "The Looney Bin <onboarding@resend.dev>",
      to: [to],
      subject,
      html,
      text,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) log("email failed", r.status);
  return r.ok;
}
const jobPush = (a, j) => ({
  title: `${j.score}% match · ${j.title}`.slice(0, 120),
  body: `${j.company}${j.location ? " · " + j.location : ""}\nResume: ${a.resume.name}`.slice(0, 240),
  url: j.url,
  siteUrl: `${SITE}/#alerts`,
  tag: j.key.slice(0, 64),
});
async function sendPush(subs, message, gone) {
  let sent = 0;
  const payload = JSON.stringify(message);
  for (const s of subs) {
    try {
      await webpush.sendNotification(s, payload, { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) gone.add(s.endpoint);
      else log("push failed", e.statusCode || e.message);
    }
  }
  return sent > 0;
}

// ---------- outage check ----------
// Every run first checks that the site's pages and API (with its database) answer. When they don't
// (twice, 30 seconds apart), the admin team is emailed straight from here, using the list saved from
// the last good run plus the ALERT_EMAILS secret, then reminded every 3 hours, and told when it's back.
const UPTIME_FILE = path.join(ROOT, ".alerts-state", "uptime.json");
function loadUptime() {
  try {
    return JSON.parse(fs.readFileSync(UPTIME_FILE, "utf8"));
  } catch {
    return { down: false, admins: [] };
  }
}
function saveUptime(u) {
  if (DRY) return;
  fs.mkdirSync(path.dirname(UPTIME_FILE), { recursive: true });
  fs.writeFileSync(UPTIME_FILE, JSON.stringify(u));
}
async function probe() {
  try {
    const opt = { signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "the-looney-bin-uptime" } },
      [home, api] = await Promise.all([fetch(SITE + "/signin", opt), fetch(SITE + "/api/health", opt)]),
      page = await home.text(),
      health = await api.json().catch(() => ({}));
    const problems = [];
    if (!home.ok || !/Looney Bin/.test(page)) problems.push(`pages returned ${home.status}${home.ok ? " with an unexpected page" : ""}`);
    if (!api.ok || health.ok !== true) problems.push(`API/database returned ${api.status}`);
    return problems.join("; ");
  } catch (e) {
    return `not reachable (${String(e?.message || e).slice(0, 120)})`;
  }
}
const alertList = (u) => [...new Set([...(u.admins || []), ...String(process.env.ALERT_EMAILS || "").split(/[,\s]+/).filter((x) => /@/.test(x)), ...(u.admins?.length || process.env.ALERT_EMAILS ? [] : [process.env.GMAIL_USER || ""].filter(Boolean))])];
const mins = (a, b) => Math.max(1, Math.round((b - a) / 60));
function outageHtml(title, lines, color) {
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#202720"><div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="font-size:13px;color:${color};font-weight:700;letter-spacing:.04em">THE LOONEY BIN · SITE HEALTH</div>
  <div style="background:#fff;border-radius:14px;padding:24px;margin-top:10px;border:1px solid #e9ece7"><h1 style="font-size:21px;margin:0 0 10px;color:${color}">${esc(title)}</h1>
  ${lines.map((l) => `<p style="font-size:15px;line-height:1.5;color:#4a524a;margin:6px 0">${esc(l)}</p>`).join("")}
  <p style="margin-top:14px"><a href="${esc(SITE)}" style="color:#315e48;font-weight:700">${esc(SITE)}</a> · <a href="https://www.cloudflarestatus.com" style="color:#315e48">Cloudflare status</a></p></div></div></body></html>`;
}
// Returns false when the site is down (the rest of the run is skipped).
async function checkUptime() {
  const u = loadUptime(),
    t = Math.floor(Date.now() / 1000);
  let problem = await probe();
  if (problem) {
    await new Promise((r) => setTimeout(r, 30_000));
    problem = await probe();
  }
  if (problem) {
    const first = !u.down,
      remind = !first && t - (u.notifiedAt || 0) >= 3 * 3600;
    log(`SITE DOWN: ${problem}`);
    if ((first || remind) && !DRY) {
      const since = first ? t : u.since,
        title = first ? "The Looney Bin is down" : `Still down after ${mins(since, t)} minutes`,
        lines = [`What failed: ${problem}.`, `Down since ${new Date(since * 1000).toUTCString()}. Checked from GitHub Actions.`, "You'll get another email when it's back (and a reminder every 3 hours until then)."];
      for (const to of alertList(u)) await deliver(to, `🔴 ${title}`, outageHtml(title, lines, "#9a2f27"), lines.join("\n"));
      u.notifiedAt = t;
    }
    if (first) u.since = t;
    u.down = true;
    u.problem = problem;
    saveUptime(u);
    return false;
  }
  if (u.down) {
    const lines = [`The site and its API answer again, after about ${mins(u.since, t)} minutes.`, `What had failed: ${u.problem}.`, "The outage is listed in Admin › Site health."];
    if (!DRY) for (const to of alertList(u)) await deliver(to, "🟢 The Looney Bin is back up", outageHtml("The Looney Bin is back up", lines, "#1f5e33"), lines.join("\n"));
    u.recovered = { from: u.since, to: t, problem: u.problem };
    u.down = false;
  }
  saveUptime(u);
  return true;
}

// ---------- main ----------
async function main() {
  if (!(await checkUptime())) return log("skipping this run: the site is down");
  TOKEN = await oidcToken();
  const work = await siteApi("GET", "/api/runner/worklist");
  // Keep the admin team's addresses for outage emails, and report an outage that just ended.
  const up = loadUptime();
  if (Array.isArray(work.admins) && work.admins.length) up.admins = work.admins;
  const uptimeReport = up.recovered ? { uptime: up.recovered } : {};
  if (up.recovered && !DRY) {
    await siteApi("POST", "/api/runner/report", { alerts: [], ...uptimeReport }).catch((e) => log("uptime report failed", e.message));
    delete up.recovered;
  }
  saveUptime(up);
  const mail = DRY ? {} : await sendOutbox(work.outbox);
  if (!work.alerts.length) {
    if (!DRY) {
      saveState(loadState()); // keep the cached list for when alerts are turned back on
      if (mail.outboxSent?.length || mail.outboxFailed?.length) await siteApi("POST", "/api/runner/report", { alerts: [], ...mail });
    }
    return log("no active alerts");
  }
  // The push services need a contact for the sender: the site address.
  if (work.vapid) webpush.setVapidDetails(SITE.startsWith("https:") ? SITE : "https://the-looney-bin.pages.dev", work.vapid.publicKey, work.vapid.privateKey);
  const ctx = siteContext(),
    state = loadState(),
    gone = new Set(),
    report = [],
    results = [],
    searches = new Map();
  log(`${work.alerts.length} alert(s)`);
  for (const a of work.alerts) {
    const searchKey = `${a.roles.toLowerCase()}|${a.location.toLowerCase()}`;
    if (!searches.has(searchKey)) searches.set(searchKey, gather(ctx, a.roles, a.location));
    let found;
    try {
      found = await searches.get(searchKey);
    } catch (e) {
      log("search failed", e.message);
      continue;
    }
    const seen = (state.alerts[a.id] ||= {}),
      sent = new Set(a.seen),
      firstRun = a.firstRun || !Object.keys(seen).length,
      now = Date.now(),
      candidates = [];
    for (const j of found.jobs) {
      const key = vm.runInContext("postingKey", ctx)(j.url) || `${j.title}|${j.company}`.toLowerCase();
      if (seen[key] || sent.has(key)) continue;
      seen[key] = day();
      if (a.remoteOnly && !/remote/i.test(`${j.location} ${(j.tags || []).join(" ")} ${j.workplace || ""}`)) continue;
      const posted = Date.parse(j.published || "");
      const ageH = Number.isFinite(posted) ? (now - posted) / 3600000 : null;
      if (ageH === null || ageH > FRESH_HOURS) continue;
      if (firstRun && (ageH === null || ageH > FIRST_RUN_HOURS)) continue;
      const b = ctx.jobScoreBreakdown(j, a.resume.text);
      if (!b || b.score === null || b.score < a.threshold) continue;
      const desc = String(j.description || "").replace(/\s+/g, " ").trim();
      candidates.push({ key, score: b.score, matched: b.matched || [], title: j.title, company: j.company || "", location: j.location || "", salary: j.salary || "", url: j.url, snippet: desc.slice(0, 220) });
    }
    candidates.sort((x, y) => y.score - x.score);
    // Last check before sending: is each job still open at its source, and was it really posted
    // recently (some boards show an old job as new when it's reposted)? Closed or old jobs are
    // dropped and stay marked as seen. If the source can't be reached, the job is kept.
    const checked = [];
    for (const j of candidates.slice(0, MAX_PER_ALERT)) {
      const st = await openCheck(j.url);
      const posted = Date.parse(st.posted || "");
      if (st.open === false) log(`skipped a closed posting`);
      else if (Number.isFinite(posted) && (Date.now() - posted) / 3600000 > FRESH_HOURS) log(`skipped an older posting (posted ${Math.round((Date.now() - posted) / 86400000)} days ago)`);
      else checked.push(j);
    }
    candidates.splice(0, Math.min(candidates.length, MAX_PER_ALERT), ...checked);
    // More matches than one check sends: the rest go out in the next check.
    for (const j of candidates.slice(MAX_PER_ALERT)) delete seen[j.key];
    if (candidates.length) results.push({ a, jobs: candidates.slice(0, MAX_PER_ALERT) });
    else report.push({ id: a.id, jobs: [] });
    log(`alert ${a.id.slice(0, 8)}: ${found.jobs.length} jobs for this search, ${candidates.length} new at ${a.threshold}%+${firstRun ? " (first check)" : ""}`);
  }
  // Send per person, only between SEND_FROM and SEND_UNTIL in their time zone.
  //   Daytime: up to SEPARATE_LIMIT new jobs → one email and one notification per job; more → one
  //   combined email, the best PUSH_TOP as notifications and one "+N more".
  //   Night: matches are held (stored as notified = -1). The first check from SEND_FROM sends
  //   everything held, with any new matches, in one combined email and one round of notifications.
  // Alerts with only held jobs still need a turn in the morning.
  for (const a of work.alerts) if (a.held?.length && !results.some((r) => r.a.id === a.id)) results.push({ a, jobs: [] });
  const byUser = new Map();
  for (const r of results) (byUser.get(r.a.userId) || byUser.set(r.a.userId, []).get(r.a.userId)).push(r);
  for (const [userId, groupsIn] of byUser) {
    const tz = groupsIn[0].a.tz || "America/New_York",
      hour = localHour(tz),
      daytime = hour >= SEND_FROM && hour < SEND_UNTIL;
    if (!daytime) {
      for (const g of groupsIn) {
        if (!g.jobs.length) continue;
        report.push({ id: g.a.id, jobs: g.jobs.map((j) => ({ key: j.key, score: j.score, title: j.title, company: j.company, url: j.url, location: j.location, notified: -1 })) });
        log(`alert ${g.a.id.slice(0, 8)}: held ${g.jobs.length} until ${SEND_FROM} AM (${tz} ${hour}:00)`);
      }
      continue;
    }
    // Morning (or any daytime check with held jobs): add the held jobs to what goes out now.
    // Held jobs may have closed overnight: check them again before the morning email.
    for (const g of groupsIn)
      if (g.a.held?.length) {
        const open = [];
        for (const j of g.a.held) if ((await openCheck(j.url)).open !== false) open.push(j);
        const closed = g.a.held.filter((j) => !open.includes(j));
        // Closed overnight: no longer waiting (stored as not sent).
        if (closed.length) report.push({ id: g.a.id, jobs: closed.map((j) => ({ ...j, notified: 0 })) });
        g.a.held = open;
      }
    const heldCount = groupsIn.reduce((n, g) => n + (g.a.held?.length || 0), 0),
      groups = groupsIn
        .map((g) => {
          const have = new Set(g.jobs.map((j) => j.key));
          const held = (g.a.held || []).filter((j) => !have.has(j.key)).map((j) => ({ matched: [], salary: "", snippet: "", ...j }));
          return { a: g.a, jobs: [...held, ...g.jobs].sort((x, y) => y.score - x.score).slice(0, MAX_MORNING) };
        })
        .filter((g) => g.jobs.length);
    if (!groups.length) continue;
    const subs = work.subs[userId] || [],
      ranked = groups.flatMap((g) => g.jobs.map((j) => ({ a: g.a, j }))).sort((x, y) => y.j.score - x.j.score),
      many = heldCount > 0 || ranked.length > SEPARATE_LIMIT,
      pushed = new Set(),
      emailed = new Set();
    if (!DRY) {
      const pushList = ranked.filter(({ a }) => a.push),
        emailList = ranked.filter(({ a }) => a.email);
      if (subs.length && pushList.length) {
        for (const { a, j } of many ? pushList.slice(0, PUSH_TOP) : pushList) if (await sendPush(subs, jobPush(a, j), gone)) pushed.add(j.key);
        const rest = many ? pushList.slice(PUSH_TOP) : [];
        if (rest.length && (await sendPush(subs, { title: `+${rest.length} more job matches${heldCount ? " since last evening" : ""}`, body: rest.slice(0, 3).map(({ j }) => `${j.score}% ${j.title} · ${j.company}`).join("\n"), url: `${SITE}/#alerts`, siteUrl: `${SITE}/#alerts`, tag: "more-matches" }, gone)))
          rest.forEach(({ j }) => pushed.add(j.key));
      }
      if (emailList.length) {
        if (many) {
          const g = groups.filter((x) => x.a.email);
          if (await sendDigest(emailList[0].a.email, g, heldCount ? "since last evening" : "")) emailList.forEach(({ j }) => emailed.add(j.key));
        } else for (const { a, j } of emailList) if (await sendEmail(a, j)) emailed.add(j.key);
      }
    }
    for (const g of groups) {
      const jobs = g.jobs.map((j) => ({ key: j.key, score: j.score, title: j.title, company: j.company, url: j.url, location: j.location, notified: DRY || pushed.has(j.key) || emailed.has(j.key) }));
      // Not delivered (e.g. email down, no device): try again next check.
      if (!DRY) for (const j of jobs) if (!j.notified && state.alerts[g.a.id]) delete state.alerts[g.a.id][j.key];
      report.push({ id: g.a.id, jobs: jobs.filter((j) => j.notified) });
      log(`alert ${g.a.id.slice(0, 8)}: sent ${jobs.filter((x) => x.notified).length} of ${jobs.length}${many ? " (one combined email)" : ""}${heldCount ? `, incl. ${heldCount} held overnight` : ""}`);
    }
  }
  // 6 PM recap, once per day per person: all jobs sent between 6 AM and 6 PM their time.
  const recapSent = [];
  for (const [userId, info] of Object.entries(work.recaps || {})) {
    const mine = work.alerts.filter((a) => a.userId === userId),
      to = mine.find((a) => a.email)?.email,
      tz = mine[0]?.tz || "America/New_York",
      nowL = localParts(tz);
    if (!to || nowL.hour < RECAP_HOUR || info.day === nowL.day) continue;
    const jobs = info.jobs.filter((j) => {
      const at = localParts(tz, new Date(j.at * 1000));
      return at.day === nowL.day && at.hour >= SEND_FROM && at.hour < SEND_UNTIL;
    });
    const seenUrl = new Set(),
      unique = jobs.filter((j) => !seenUrl.has(j.url) && seenUrl.add(j.url));
    if (!unique.length) {
      recapSent.push({ userId, day: nowL.day }); // nothing today: don't check again until tomorrow
      continue;
    }
    const label = new Date().toLocaleDateString("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" });
    if (DRY || (await deliver(to, `Today's job matches: ${unique.length} job${unique.length === 1 ? "" : "s"} · ${label}`, recapHtml(unique, label), `${unique.length} job matches today (${label}):\n\n` + unique.map((j) => `${j.score}% · ${j.title}\n${j.company}${j.location ? " · " + j.location : ""}\n${j.url}\n`).join("\n") + `\nManage alerts: ${SITE}/#alerts`))) {
      recapSent.push({ userId, day: nowL.day });
      log(`recap: ${unique.length} jobs`);
    }
  }
  if (!DRY) await siteApi("POST", "/api/runner/report", { alerts: report, goneEndpoints: [...gone], emailReady: emailReady(), recapSent, ...mail });
  if (!DRY) saveState(state);
}

main().catch((e) => {
  console.error("[alerts] failed:", e.message);
  process.exit(1);
});
