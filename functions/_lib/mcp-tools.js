// The Looney Bin's MCP tools: what a connected app (Claude, Meta Muse, …) can do for the signed-in
// person. Every tool works only on that person's own data. Tools that change anything need the
// "write" access the person allowed on the consent screen; none deletes anything or applies to a job.
import { now } from "./core.js";
import { atsBreakdown, atsCleanTitle } from "./match-core.generated.js";
import { readJobLink, htmlToText } from "../api/job-from-link.js";
import { diceSearch } from "../api/dice-search.js";
import { searchBoards } from "../api/boards.js";

const STATUSES = ["Saved", "Applied", "Interview", "Offer", "Rejected", "Archived"];
const MAX_ITEM_BYTES = 700_000;
const MAX_ITEMS = 6000;

// ---------------------------------------------------------------------------
// The person's saved data: one row per item (core, job, resume), the same rows the app syncs.
// ---------------------------------------------------------------------------
async function docs(db, userId, kind) {
  const { results } = await db.prepare("SELECT id, json FROM docs WHERE user_id = ? AND kind = ? LIMIT ?").bind(userId, kind, MAX_ITEMS).all();
  return results.map((r) => {
    try {
      return JSON.parse(r.json);
    } catch {
      return null;
    }
  }).filter(Boolean);
}
async function doc(db, userId, kind, id) {
  const row = await db.prepare("SELECT json FROM docs WHERE user_id = ? AND kind = ? AND id = ?").bind(userId, kind, String(id || "").slice(0, 160)).first();
  try {
    return row ? JSON.parse(row.json) : null;
  } catch {
    return null;
  }
}
// Saves items and moves the account's revision on, so the person's open app offers "Load latest".
async function save(db, userId, items) {
  const t = now(),
    statements = [];
  for (const { kind, v } of items) {
    const text = JSON.stringify(v);
    if (text.length > MAX_ITEM_BYTES) throw new ToolError("That item is too large to save (over 700 KB).");
    statements.push(db.prepare("INSERT INTO docs (user_id, kind, id, json, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, kind, id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at").bind(userId, kind, String(v.id), text, t));
  }
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM docs WHERE user_id = ?").bind(userId).first();
  if (n + items.length > MAX_ITEMS) throw new ToolError("The account is full (6,000 items). Delete old jobs or resume versions in the app first.");
  statements.push(db.prepare("UPDATE users SET rev = rev + 1 WHERE id = ?").bind(userId));
  await db.batch(statements);
}
class ToolError extends Error {}

const words = (s) => (String(s || "").match(/[A-Za-z][A-Za-z'+#.-]*/g) || []).length;
const resumeName = (r) => String(r?.name || "Resume").replace(/\.(docx|pdf|doc|odt|rtf|txt)$/i, "");
const isTailored = (r) => !!(r.jobId || r.baseResumeId);
const resumeText = (r) => String(r?.text || "");
const ago = (ms) => {
  if (!ms) return "";
  const h = (Date.now() - ms) / 3600000;
  return h < 1 ? "under an hour ago" : h < 48 ? `${Math.round(h)} hours ago` : `${Math.round(h / 24)} days ago`;
};
const postedMs = (j) => {
  const v = j.published || j.posted || j.postedDate;
  if (!v) return null;
  const t = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
async function defaultResume(db, userId) {
  const core = (await doc(db, userId, "core", "core")) || {},
    all = await docs(db, userId, "resume");
  return all.find((r) => r.id === core.activeResumeId && !isTailored(r)) || all.find((r) => !isTailored(r)) || null;
}
async function pickResume(db, userId, id) {
  if (!id) return defaultResume(db, userId);
  const r = await doc(db, userId, "resume", id);
  if (!r) throw new ToolError(`No resume with id "${id}". Call list_resumes to see the ids.`);
  return r;
}

// Earlier applications to the same company (same loose name match as js/applied-before.js).
const SUFFIX = /\b(the|inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|technologies|technology|tech|group|holdings|plc|gmbh|ag|sa|pvt|private|usa|us)\b/g;
function companyKey(name) {
  const raw = String(name || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " "),
    key = raw.replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
  return key || raw.replace(/\s+/g, " ").trim();
}
const APPLIED = new Set(["Applied", "Interview", "Offer", "Rejected"]);
function priorApplications(jobs, company, except = {}) {
  const key = companyKey(company),
    clean = (u) => String(u || "").replace(/[?#].*$/, "");
  if (!key || key === "company not listed") return [];
  return jobs
    .filter((j) => (j.appliedAt || APPLIED.has(j.status)) && companyKey(j.company) === key && j.id !== except.id && !(except.url && clean(j.url) === clean(except.url)))
    .sort((a, b) => (b.appliedAt || 0) - (a.appliedAt || 0))
    .map((j) => ({ job_id: j.id, title: j.title, applied_on: j.appliedAt ? new Date(j.appliedAt).toISOString().slice(0, 10) : undefined, resume: j.appliedResumeName || undefined, status: j.status }));
}

// ---------------------------------------------------------------------------
// Match explanations (same scoring as the app's ATS match score)
// ---------------------------------------------------------------------------
const pct = (x) => (x === null || x === undefined ? null : Math.round(x * 100));
function explain(job, resume) {
  const b = atsBreakdown(job, resumeText(resume));
  if (!b) return null;
  const p = b.parts,
    label = (w) => p.keywords.labels?.[w] || w;
  return {
    resume_id: resume.id,
    resume: resumeName(resume),
    score: b.score,
    parts: {
      skills: { weight: Math.round(b.weights.skills), percent: pct(p.skills.pct), matched: p.skills.matched, only_outside_experience: (p.skills.weak || []).map((w) => `${w.term} (${w.where})`), missing: p.skills.missing, must_haves_missing: p.skills.missingRequired, penalty_points: b.penalty || 0 },
      keywords: { weight: Math.round(b.weights.keywords), percent: pct(p.keywords.pct), matched: p.keywords.matched.map(label), missing: p.keywords.missing.slice(0, 15).map(label) },
      title: { weight: Math.round(b.weights.title), percent: pct(p.title.pct), job_title: atsCleanTitle(job.title || "") },
      experience: { weight: Math.round(b.weights.experience), percent: pct(p.experience.pct), years_required: p.experience.need || null, years_implied_by_title: !!p.experience.implied, years_on_resume: Math.round((p.experience.have || 0) * 10) / 10 },
      education: { weight: Math.round(b.weights.education), percent: pct(p.education.pct), degree_required: ["none", "bachelor’s", "master’s", "doctorate"][p.education.need || 0], degree_on_resume: ["none found", "bachelor’s", "master’s", "doctorate"][p.education.have || 0] },
      format: { weight: Math.round(b.weights.format), percent: pct(p.format.pct), issues: p.format.missing },
    },
  };
}
function explainText(e) {
  const P = e.parts,
    list = (a, n = 12) => (a.length ? a.slice(0, n).join(", ") + (a.length > n ? `, +${a.length - n} more` : "") : "none");
  return [
    `${e.resume}: ${e.score}% match`,
    `• Skills (${P.skills.weight} pts): ${P.skills.percent ?? "n/a"}% — has ${list(P.skills.matched)}; missing ${list(P.skills.missing)}`,
    `• Keywords (${P.keywords.weight} pts): ${P.keywords.percent ?? "n/a"}% — missing ${list(P.keywords.missing, 10)}`,
    `• Title (${P.title.weight} pts): ${P.title.percent}% for “${P.title.job_title}”`,
    `• Experience (${P.experience.weight} pts): ${P.experience.percent}% — ${P.experience.years_required ? `needs ${P.experience.years_required}+ years, resume shows about ${P.experience.years_on_resume}` : `no years stated; resume shows about ${P.experience.years_on_resume}`}`,
    `• Education (${P.education.weight} pts): ${P.education.percent}% — needs ${P.education.degree_required}, resume has ${P.education.degree_on_resume}`,
    `• Format (${P.format.weight} pts): ${P.format.percent}%${P.format.issues.length ? " — add " + P.format.issues.join(", ") : ""}`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Job search: the same public sources the app uses, read from the server.
// ---------------------------------------------------------------------------
const US_HINT = /\b(us|u\.s\.|usa|united states|america|americas|north america|anywhere|worldwide|global)\b/i;
const NON_US = /\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|austria|switzerland|uk|united kingdom|london|england|ireland|france|paris|spain|portugal|netherlands|amsterdam|poland|india|bangalore|bengaluru|hyderabad|pune|canada only|toronto|vancouver|australia|singapore|philippines|brazil|mexico|latam|europe|emea|apac|asia)\b/i;
const job = (source, j) => ({
  id: `${source}:${j.id || j.url}`,
  source,
  title: String(j.title || "Untitled role").slice(0, 200),
  company: String(j.company || "Company not listed").slice(0, 120),
  location: String(j.location || "Not specified").slice(0, 160),
  url: String(j.url || ""),
  description: htmlToText(j.description || "").slice(0, 9000),
  tags: (Array.isArray(j.tags) ? j.tags : [j.tags]).filter(Boolean).map(String).slice(0, 12),
  published: j.published || "",
  salary: j.salary ? String(j.salary).slice(0, 80) : "",
});
async function getJson(url, ms = 9000) {
  const r = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; TheLooneyBin/1.0; +https://the-looney-bin.pages.dev)" }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const SOURCES = {
  async Remotive(roles) {
    const out = [];
    for (const q of roles.slice(0, 3)) {
      const d = await getJson("https://remotive.com/api/remote-jobs?limit=60&search=" + encodeURIComponent(q));
      out.push(...(d.jobs || []).map((j) => job("Remotive", { id: j.id, title: j.title, company: j.company_name, location: `${j.candidate_required_location || ""} · Remote`, url: j.url, description: j.description, tags: [j.category, j.job_type, ...(j.tags || [])], published: j.publication_date, salary: j.salary })));
    }
    return out;
  },
  async Jobicy(roles) {
    const d = await getJson("https://jobicy.com/api/v2/remote-jobs?count=100&geo=usa&tag=" + encodeURIComponent(roles[0]));
    return (d.jobs || []).map((j) => job("Jobicy", { id: j.id, title: j.jobTitle, company: j.companyName, location: `${j.jobGeo || ""} · Remote`, url: j.url, description: j.jobDescription || j.jobExcerpt, tags: [...(j.jobIndustry || []), ...(j.jobType || []), j.jobLevel], published: j.pubDate }));
  },
  async "Remote OK"() {
    const d = await getJson("https://remoteok.com/api");
    return (Array.isArray(d) ? d : []).filter((j) => j && j.id && j.position).map((j) => job("Remote OK", { id: j.id, title: j.position, company: j.company, location: j.location || "Remote", url: j.url || j.apply_url, description: j.description, tags: j.tags, published: j.date, salary: [j.salary_min, j.salary_max].filter(Boolean).join("–") }));
  },
  async Arbeitnow() {
    const d = await getJson("https://www.arbeitnow.com/api/job-board-api?page=1");
    return (d.data || []).map((j) => job("Arbeitnow", { id: j.slug, title: j.title, company: j.company_name, location: `${j.location || ""}${j.remote ? " · Remote" : ""}`, url: j.url, description: j.description, tags: j.tags || j.job_types, published: j.created_at ? j.created_at * 1000 : "" }));
  },
  async Dice(roles, location, hours, remote) {
    const where = location || (remote === "remote" ? "Remote US" : remote === "hybrid" ? "Hybrid US" : "United States");
    const d = await diceSearch({ roleQueries: roles.slice(0, 3), location: where, postedHours: hours });
    return (d.jobs || []).map((j, i) =>
      job("Dice", { id: j.guid || j.id || i, title: j.title, company: j.companyName || j.company?.name, location: j.jobLocation?.displayName || j.location || (j.isRemote ? "Remote" : ""), url: j.detailsPageUrl || j.url, description: j.summary || j.description, tags: [...(j.workplaceTypes || []), j.employmentType, j.isRemote ? "Remote" : ""], published: j.postedDate || j.publicationDate, salary: j.salary }),
    );
  },
  async "More boards"(roles, location, _h, remote, env) {
    const d = await searchBoards(env, { query: roles.join(", "), location: remote === "remote" ? "" : location });
    return (d.jobs || []).map((j) => job(j.source || "Board", j));
  },
};
const STOP = new Set(["and", "or", "the", "of", "for", "in", "a", "an", "to", "with", "sr", "jr", "senior", "junior", "lead", "staff", "principal", "ii", "iii", "i"]);
const roleWords = (r) => r.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w && !STOP.has(w));
function relation(j, roles) {
  const title = ` ${j.title.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ")} `,
    desc = j.description.toLowerCase();
  let best = 4;
  for (const r of roles) {
    const phrase = r.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim(),
      w = roleWords(r);
    if (!w.length) continue;
    if (title.includes(` ${phrase} `)) best = Math.min(best, 0);
    else if (w.every((x) => title.includes(` ${x} `))) best = Math.min(best, 1);
    else if (w.filter((x) => title.includes(` ${x} `)).length >= Math.max(1, w.length - 1)) best = Math.min(best, 2);
    else if (desc.includes(phrase)) best = Math.min(best, 3);
  }
  return best;
}
const RELATION = ["direct match", "same role, different wording", "related role", "broader role (mentioned in description)"];

async function searchJobs(env, a, resume, tracked = []) {
  const roles = String(a.roles || "").split(",").map((r) => r.trim()).filter(Boolean).slice(0, 5);
  if (!roles.length) throw new ToolError("Give at least one role, e.g. roles: \"Data Engineer, Analytics Engineer\".");
  const hours = Math.min(720, Math.max(10, Number(a.posted_within_hours) || 168)),
    location = String(a.location || "").trim().slice(0, 100),
    remote = ["remote", "hybrid", "onsite"].includes(a.work_type) ? a.work_type : "any",
    limit = Math.min(30, Math.max(1, Number(a.limit) || 15)),
    names = Object.keys(SOURCES).filter((n) => !(remote === "onsite" && ["Remotive", "Jobicy", "Remote OK"].includes(n))),
    settled = await Promise.allSettled(names.map((n) => SOURCES[n](roles, location, hours, remote, env))),
    counts = {},
    failed = {};
  let all = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") (counts[names[i]] = r.value.length), all.push(...r.value);
    else failed[names[i]] = String(r.reason?.message || r.reason).slice(0, 100);
  });
  const seen = new Set(),
    cutoff = Date.now() - hours * 3600000,
    loc = location.toLowerCase(),
    locParts = loc.split(/,\s*/).filter((p) => p.length > 1);
  all = all.filter((j) => {
    const key = (j.url || "").replace(/[?#].*$/, "").toLowerCase() || `${j.title}|${j.company}`.toLowerCase();
    if (!j.url || seen.has(key)) return false;
    seen.add(key);
    const t = postedMs(j);
    if (t ? t < cutoff : hours <= 72) return false; // undated postings only for searches over 3 days
    const place = `${j.location} ${j.tags.join(" ")}`,
      isRemote = /remote/i.test(place),
      isHybrid = /hybrid/i.test(place);
    if (NON_US.test(j.location) && !US_HINT.test(j.location)) return false;
    if (remote === "remote" && !isRemote) return false;
    if (remote === "hybrid" && !isHybrid) return false;
    if (remote === "onsite" && (isRemote || isHybrid)) return false;
    if (locParts.length && !/^(remote|us|usa|united states)$/.test(loc) && !locParts.some((p) => place.toLowerCase().includes(p)) && !(remote !== "onsite" && isRemote && US_HINT.test(place))) return false;
    j.relation = relation(j, roles);
    return j.relation < 4;
  });
  for (const j of all) j.match = resume ? atsBreakdown(j, resumeText(resume))?.score ?? null : null;
  all.sort((a, b) => a.relation - b.relation || (b.match ?? 0) - (a.match ?? 0) || (postedMs(b) || 0) - (postedMs(a) || 0));
  const top = all.slice(0, limit).map((j) => {
    const e = resume ? explain(j, resume) : null;
    return {
      title: j.title,
      company: j.company,
      location: j.location,
      posted: postedMs(j) ? new Date(postedMs(j)).toISOString().slice(0, 10) + ` (${ago(postedMs(j))})` : "date not given",
      source: j.source,
      url: j.url,
      relation: RELATION[j.relation],
      match_percent: j.match,
      why: e ? { has: e.parts.skills.matched.slice(0, 8), missing: e.parts.skills.missing.slice(0, 6), years_required: e.parts.experience.years_required } : undefined,
      salary: j.salary || undefined,
      applied_to_company_before: (() => {
        const p = priorApplications(tracked, j.company, { url: j.url });
        return p.length ? p.slice(0, 3) : undefined;
      })(),
      summary: j.description.replace(/\s+/g, " ").slice(0, 320),
    };
  });
  return { roles, location: location || "anywhere in the U.S.", work_type: remote, posted_within_hours: hours, resume: resume ? resumeName(resume) : null, total_found: all.length, jobs: top, sources: counts, unavailable_sources: failed };
}

// ---------------------------------------------------------------------------
// Tailoring guard: a tailored resume may reword and reorder, but not add skills, numbers or
// employers the original doesn't have, unless the person confirmed they're true.
// ---------------------------------------------------------------------------
function inventedTerms(base, tailored, job, confirmed) {
  const ok = new Set((confirmed || []).map((c) => String(c).toLowerCase().trim())),
    b = atsBreakdown(job, base),
    t = atsBreakdown(job, tailored),
    skills = t ? t.parts.skills.matched.filter((s) => !b.parts.skills.matched.includes(s)) : [],
    nums = (s) => new Set((String(s).match(/\$?\d[\d,.]*\s*(?:%|\+|k|m|x)?/gi) || []).map((n) => n.replace(/\s+/g, "").toLowerCase().replace(/[.,]$/, ""))),
    have = nums(base),
    numbers = [...nums(tailored)].filter((n) => !have.has(n) && !/^(19|20)\d\d$/.test(n));
  return [...skills, ...numbers].filter((x) => !ok.has(String(x).toLowerCase()));
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------
const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export const TOOLS = [
  {
    name: "get_profile",
    title: "Get job-search profile",
    description: "The person's job-search profile: name, target roles, preferred location, salary target and notes. Use it to fill in defaults for search_jobs.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ,
    async run({ db, user }) {
      const core = (await doc(db, user.id, "core", "core")) || {},
        p = core.profile || {};
      return { name: p.name || user.name, target_roles: p.role || "", location: p.location || "", salary_target: p.salary || "", notes: p.details || "", default_resume_id: core.activeResumeId || null };
    },
  },
  {
    name: "list_resumes",
    title: "List resumes",
    description: "The person's resumes: original uploads and (optionally) versions tailored for specific jobs, with ids for the other tools.",
    inputSchema: { type: "object", properties: { include_tailored: { type: "boolean", description: "Also list job-specific tailored versions. Default false." } }, additionalProperties: false },
    annotations: READ,
    async run({ db, user }, a) {
      const core = (await doc(db, user.id, "core", "core")) || {},
        all = await docs(db, user.id, "resume");
      return {
        resumes: all
          .filter((r) => a.include_tailored || !isTailored(r))
          .map((r) => ({ id: r.id, name: resumeName(r), kind: isTailored(r) ? "tailored" : "original", for_job_id: r.jobId || undefined, based_on: r.baseResumeId || undefined, file_type: r.originalType || undefined, words: words(r.text), default: r.id === core.activeResumeId || undefined, updated: r.updatedAt || r.createdAt ? new Date(r.updatedAt || r.createdAt).toISOString().slice(0, 10) : undefined })),
      };
    },
  },
  {
    name: "get_resume",
    title: "Read a resume",
    description: "The full text of one resume. Contains personal details: use it only for the person's own job search.",
    inputSchema: { type: "object", properties: { resume_id: str("Resume id from list_resumes.") }, required: ["resume_id"], additionalProperties: false },
    annotations: READ,
    async run({ db, user }, a) {
      const r = await pickResume(db, user.id, a.resume_id);
      return { id: r.id, name: resumeName(r), kind: isTailored(r) ? "tailored" : "original", text: resumeText(r).slice(0, 60_000) };
    },
  },
  {
    name: "search_jobs",
    title: "Search jobs",
    description:
      "Searches current U.S. job postings (Dice, Remotive, Jobicy, Remote OK, Himalayas, Working Nomads and any job boards the site has keys for) for one or more roles. Results are ranked: direct title matches first, then related and broader roles, then by match % against a resume. LinkedIn, Indeed and ZipRecruiter aren't searched (they don't allow it). To track a result, pass its url and details to save_job.",
    inputSchema: {
      type: "object",
      properties: {
        roles: str("Comma-separated roles, e.g. \"Data Engineer, Analytics Engineer\" (up to 5)."),
        location: str("U.S. city or state, e.g. \"Cleveland, OH\" or \"Ohio\". Leave empty for anywhere in the U.S."),
        work_type: { type: "string", enum: ["any", "remote", "hybrid", "onsite"], description: "Default any." },
        posted_within_hours: { type: "integer", minimum: 10, maximum: 720, description: "Only postings from the last N hours: 10 to 720 (30 days). Default 168 (7 days)." },
        resume_id: str("Resume to score matches against. Default: the person's default resume."),
        limit: { type: "integer", minimum: 1, maximum: 30, description: "How many results to return. Default 15." },
      },
      required: ["roles"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    async run({ db, user, env }, a) {
      return searchJobs(env, a, await pickResume(db, user.id, a.resume_id), await docs(db, user.id, "job"));
    },
  },
  {
    name: "match_job",
    title: "Explain a match",
    description:
      "Match % between a job and the person's resumes, explained: skills found and missing, keywords, job title, years of experience, education and resume format, each with its weight. Give a saved job_id, or a job url, or title + description. Without resume_id, every original resume is scored separately.",
    inputSchema: {
      type: "object",
      properties: { job_id: str("Saved job id from list_jobs."), url: str("Job posting link (read from the posting)."), title: str("Job title, with description."), description: str("Job description text."), resume_id: str("Score only this resume.") },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    async run({ db, user }, a) {
      let j;
      if (a.job_id) {
        j = await doc(db, user.id, "job", a.job_id);
        if (!j) throw new ToolError(`No saved job with id "${a.job_id}".`);
      } else if (a.description) j = { title: a.title || "", description: String(a.description).slice(0, 40_000) };
      else if (a.url) j = await jobFromUrl(a.url);
      else throw new ToolError("Give job_id, url, or title and description.");
      if (!j.description || words(j.description) < 30) throw new ToolError("This job has too little description to compare. Pass the description text.");
      const list = a.resume_id ? [await pickResume(db, user.id, a.resume_id)] : (await docs(db, user.id, "resume")).filter((r) => !isTailored(r));
      if (!list.length) throw new ToolError("No resumes yet. Add one in the app (My profile › Resume library).");
      const results = list.map((r) => explain(j, r)).filter(Boolean).sort((x, y) => y.score - x.score);
      return { job: { title: j.title, company: j.company }, results, explanation: results.map(explainText).join("\n\n") };
    },
  },
  {
    name: "analyze_match",
    title: "Deep match analysis (AI)",
    description:
      "AI reads the job posting and the person's resume (every claim checked against the text), then finds requirements the resume covers in other words and must-haves still missing. The match % is the same deterministic score as match_job. Uses 2-3 of the person's daily AI calls; available when AI v2 is switched on for them. Give a saved job_id, or title + description.",
    inputSchema: {
      type: "object",
      properties: { job_id: str("Saved job id from list_jobs."), title: str("Job title, with description."), description: str("Job description text."), company: str("Company name."), resume_id: str("Resume to use (default: their main resume).") },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    async run({ user, env }, a) {
      const { startTask, TaskError } = await import("./ai/tasks-service.js");
      if (!a.job_id && !a.description) throw new ToolError("Give job_id, or title and description.");
      try {
        const { run } = await startTask({ env, user, type: "match_analysis", input: { job_id: a.job_id, job: a.description ? { title: a.title || "", company: a.company || "", description: String(a.description).slice(0, 20_000) } : undefined, resume_id: a.resume_id } });
        const out = await run;
        if (out.status !== "done") throw new ToolError(out.error === "daily_ai_limit" ? "The person has used today's AI allowance." : "The analysis didn't finish. Use match_job instead.");
        const r = out.result;
        return { score: r.score, explanation: r.explanation, covered_in_other_words: r.semantic.map((m) => ({ requirement: m.requirement, must_have: m.must_have, resume_evidence: m.evidence, similarity: m.similarity })), missing_must_haves: r.missing_must_haves, posting_requires: r.requirements.must_have.map((m) => m.skill), nice_to_have: r.requirements.nice_to_have.map((m) => m.skill), resume: r.resume?.name };
      } catch (e) {
        if (e instanceof TaskError) throw new ToolError(e.code === "ai_v2_not_available" || e.code === "ai_v2_disabled" ? "Deep match analysis isn't switched on for this account. Use match_job." : e.code === "not_found" ? "Couldn't find that job or resume." : `Couldn't start the analysis (${e.code}).`);
        throw e;
      }
    },
  },
  {
    name: "list_jobs",
    title: "List tracked jobs",
    description: "Jobs in the person's tracker with status, match %, resume used, follow-up date and link. Filter by status or text.",
    inputSchema: {
      type: "object",
      properties: { status: { type: "string", enum: STATUSES }, search: str("Text in the title or company."), limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 25." } },
      additionalProperties: false,
    },
    annotations: READ,
    async run({ db, user }, a) {
      const all = await docs(db, user.id, "job"),
        resumes = new Map((await docs(db, user.id, "resume")).map((r) => [r.id, r])),
        def = await defaultResume(db, user.id),
        q = String(a.search || "").toLowerCase();
      const rows = all
        .filter((j) => (!a.status || j.status === a.status) && (!q || `${j.title} ${j.company}`.toLowerCase().includes(q)))
        .sort((x, y) => (y.added || 0) - (x.added || 0))
        .slice(0, Math.min(100, Number(a.limit) || 25))
        .map((j) => {
          const r = resumes.get(j.appliedResumeId || j.tailoredResumeId || j.resumeId) || def;
          return { id: j.id, title: j.title, company: j.company, location: j.location, status: j.status || "Saved", match_percent: r && j.description ? atsBreakdown(j, resumeText(r))?.score ?? null : null, scored_with: r ? resumeName(r) : null, applied_with: j.appliedResumeName || undefined, applied_on: j.appliedAt ? new Date(j.appliedAt).toISOString().slice(0, 10) : undefined, follow_up: j.follow || undefined, added: j.added ? new Date(j.added).toISOString().slice(0, 10) : undefined, url: j.url || undefined };
        });
      return { total: all.length, jobs: rows };
    },
  },
  {
    name: "get_job",
    title: "Get a tracked job",
    description: "One tracked job in full: description, status, link, the resume used to apply, and its tailored resume versions.",
    inputSchema: { type: "object", properties: { job_id: str("Job id from list_jobs.") }, required: ["job_id"], additionalProperties: false },
    annotations: READ,
    async run({ db, user }, a) {
      const j = await doc(db, user.id, "job", a.job_id);
      if (!j) throw new ToolError(`No saved job with id "${a.job_id}".`);
      return {
        id: j.id,
        title: j.title,
        company: j.company,
        location: j.location,
        url: j.url,
        salary: j.salary || undefined,
        status: j.status || "Saved",
        follow_up: j.follow || undefined,
        applied: j.appliedAt ? { on: new Date(j.appliedAt).toISOString(), resume_id: j.appliedResumeId, resume: j.appliedResumeName } : null,
        tailored_resume_id: j.tailoredResumeId || null,
        other_applications_to_this_company: priorApplications(await docs(db, user.id, "job"), j.company, j),
        tailored_versions: (j.resumeHistory || []).map((h) => ({ saved: new Date(h.savedAt).toISOString().slice(0, 10), resume_id: h.updatedResumeId, name: h.updatedResumeName, changes: h.changes ? { added_lines: h.changes.added, removed_lines: h.changes.removed } : undefined })),
        description: String(j.description || "").slice(0, 15_000),
      };
    },
  },
  {
    name: "list_alert_matches",
    title: "Job alert matches",
    description: "Jobs the person's job alerts found and sent them recently, with match % and links.",
    inputSchema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 45, description: "How many days back. Default 7." } }, additionalProperties: false },
    annotations: READ,
    async run({ db, user }, a) {
      const since = now() - Math.min(45, Number(a.days) || 7) * 86400,
        { results } = await db
          .prepare("SELECT s.title, s.company, s.location, s.url, s.score, s.at, a.roles FROM alert_seen s JOIN job_alerts a ON a.id = s.alert_id WHERE a.user_id = ? AND s.notified = 1 AND s.at > ? ORDER BY s.at DESC LIMIT 100")
          .bind(user.id, since)
          .all();
      return { matches: results.map((r) => ({ title: r.title, company: r.company, location: r.location || undefined, match_percent: r.score, alert_roles: r.roles, sent: new Date(r.at * 1000).toISOString(), url: r.url })) };
    },
  },
  // ---- changes (need "Make changes" access) ----
  {
    name: "save_job",
    title: "Save a job to the tracker",
    description:
      "Adds a job to the person's tracker (status Saved unless given). Give the posting url; title, company, location and description are read from the posting when not given (pass them from search_jobs results when you have them). If the url is already tracked, the existing job is returned.",
    inputSchema: {
      type: "object",
      properties: { url: str("Link to the job posting."), title: str("Job title."), company: str("Company."), location: str("Location."), description: str("Full job description."), salary: str("Salary, if listed."), status: { type: "string", enum: STATUSES }, resume_id: str("Resume to associate with this job.") },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { ...WRITE, idempotentHint: true, openWorldHint: true },
    write: true,
    async run({ db, user, app }, a) {
      const url = String(a.url).trim();
      if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 1000) throw new ToolError("Give the full link to the job posting (https://…).");
      const all = await docs(db, user.id, "job"),
        key = (u) => String(u || "").replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase(),
        existing = all.find((j) => key(j.url) === key(url));
      if (existing) return { saved: false, already_tracked: true, job_id: existing.id, title: existing.title, status: existing.status, applied: existing.appliedAt ? { on: new Date(existing.appliedAt).toISOString().slice(0, 10), resume: existing.appliedResumeName } : undefined };
      let found = {};
      if (!a.description || words(a.description) < 80) found = await jobFromUrl(url).catch(() => ({}));
      const resume = a.resume_id ? await pickResume(db, user.id, a.resume_id) : await defaultResume(db, user.id),
        j = {
          id: crypto.randomUUID(),
          source: found.source || "Added by " + app,
          title: String(a.title || found.title || "Untitled role").slice(0, 200),
          company: String(a.company || found.company || "Company not listed").slice(0, 120),
          location: String(a.location || found.location || "Not specified").slice(0, 160),
          url,
          description: String((a.description && words(a.description) >= words(found.description)) ? a.description : found.description || a.description || "").slice(0, 40_000),
          tags: [],
          published: found.posted || "",
          salary: String(a.salary || found.salary || "").slice(0, 80),
          status: STATUSES.includes(a.status) ? a.status : "Saved",
          added: Date.now(),
          resumeId: resume?.id,
          addedBy: app,
        };
      await save(db, user.id, [{ kind: "job", v: j }]);
      const before = priorApplications(all, j.company, j);
      return { saved: true, job_id: j.id, title: j.title, company: j.company, status: j.status, ...(before.length ? { applied_to_company_before: before, warning: `The person already applied to ${j.company}: tell them before they apply again.` } : {}), match_percent: resume && j.description ? atsBreakdown(j, resumeText(resume))?.score ?? null : null, note: "It appears in the app's tracker after the page is reloaded (or Load latest)." };
    },
  },
  {
    name: "update_job",
    title: "Update a tracked job",
    description: "Changes a tracked job's status or follow-up date. To record an application with the resume used, call mark_applied instead.",
    inputSchema: {
      type: "object",
      properties: { job_id: str("Job id from list_jobs."), status: { type: "string", enum: STATUSES }, follow_up_date: str("YYYY-MM-DD, or empty to clear.") },
      required: ["job_id"],
      additionalProperties: false,
    },
    annotations: { ...WRITE, idempotentHint: true },
    write: true,
    async run({ db, user }, a) {
      const j = await doc(db, user.id, "job", a.job_id);
      if (!j) throw new ToolError(`No saved job with id "${a.job_id}".`);
      if (a.status !== undefined) {
        if (!STATUSES.includes(a.status)) throw new ToolError("Status must be one of " + STATUSES.join(", "));
        j.status = a.status;
      }
      if (a.follow_up_date !== undefined) {
        if (a.follow_up_date && !/^\d{4}-\d{2}-\d{2}$/.test(a.follow_up_date)) throw new ToolError("follow_up_date must be YYYY-MM-DD.");
        if (a.follow_up_date) j.follow = a.follow_up_date;
        else delete j.follow;
      }
      await save(db, user.id, [{ kind: "job", v: j }]);
      return { updated: true, job_id: j.id, status: j.status, follow_up: j.follow || null };
    },
  },
  {
    name: "mark_applied",
    title: "Record an application",
    description: "Marks a tracked job as Applied and records exactly which resume (original or tailored) was sent, with a snapshot of its text. Only call this after the person confirms they submitted the application.",
    inputSchema: { type: "object", properties: { job_id: str("Job id from list_jobs or save_job."), resume_id: str("Resume that was sent (from list_resumes with include_tailored).") }, required: ["job_id", "resume_id"], additionalProperties: false },
    annotations: WRITE,
    write: true,
    async run({ db, user }, a) {
      const j = await doc(db, user.id, "job", a.job_id);
      if (!j) throw new ToolError(`No saved job with id "${a.job_id}".`);
      const r = await pickResume(db, user.id, a.resume_id),
        base = (r.baseResumeId && (await doc(db, user.id, "resume", r.baseResumeId))) || r,
        prev = await doc(db, user.id, "resume", j.tailoredResumeId || j.resumeId || ""),
        snap = (x) => (x ? { id: x.id, name: resumeName(x), fileName: x.originalFileName || resumeName(x), fileType: x.originalType === "pdf" ? "pdf" : "docx", text: x.text || "", createdAt: x.createdAt || null } : null),
        t = Date.now();
      Object.assign(j, { status: "Applied", appliedAt: t, appliedResumeId: r.id, appliedResumeName: resumeName(r), originalResumeId: base.id, appliedResumeSnapshot: r.text || "", originalResumeSnapshot: base.text || "" });
      j.applicationHistory = [...(j.applicationHistory || []), { appliedAt: t, appliedResume: snap(r), originalResume: snap(base), previousResume: snap(prev), jobTitle: j.title, company: j.company }];
      await save(db, user.id, [{ kind: "job", v: j }]);
      return { recorded: true, job_id: j.id, status: "Applied", resume: resumeName(r) };
    },
  },
  {
    name: "save_tailored_resume",
    title: "Save a tailored resume for a job",
    description:
      "Saves a version of an original resume tailored to one tracked job, kept with that job (an earlier tailored version for the same job and resume is updated, and kept in the job's history). The person reviews and edits it side by side with the original in the app's Tailor studio, and downloads it there as Word (keeping the original file's formatting) or PDF.\n\nRULES: Start from get_resume's text and keep its sections, order and line structure. Only reword, reorder, emphasize, or remove content. Never add skills, tools, employers, titles, dates, degrees, certifications or numbers the original doesn't contain. The tool refuses new skills or numbers unless the person confirmed each one is true; ask them first, then list those terms in user_confirmed_additions.",
    inputSchema: {
      type: "object",
      properties: {
        job_id: str("Tracked job id (save_job first if needed)."),
        base_resume_id: str("The original resume this version is based on."),
        tailored_text: str("The complete tailored resume text."),
        user_confirmed_additions: { type: "array", items: { type: "string" }, maxItems: 30, description: "Skills or numbers not in the original that the person confirmed are true." },
      },
      required: ["job_id", "base_resume_id", "tailored_text"],
      additionalProperties: false,
    },
    annotations: WRITE,
    write: true,
    async run({ db, user, app }, a) {
      const j = await doc(db, user.id, "job", a.job_id);
      if (!j) throw new ToolError(`No saved job with id "${a.job_id}".`);
      const base = await pickResume(db, user.id, a.base_resume_id);
      if (isTailored(base)) throw new ToolError("base_resume_id must be an original resume, not a tailored version.");
      const text = String(a.tailored_text || "").replace(/\r\n?/g, "\n").trim();
      if (text.length < 200 || text.length > 60_000) throw new ToolError("tailored_text must be the complete resume (200–60,000 characters).");
      const invented = inventedTerms(resumeText(base), text, j, a.user_confirmed_additions);
      if (invented.length)
        throw new ToolError(`Not saved: the tailored text adds things the original resume doesn't have: ${invented.join(", ")}. Remove them, or ask the person whether each is true and pass the confirmed ones in user_confirmed_additions.`);
      const all = await docs(db, user.id, "resume"),
        existing = all.find((r) => r.jobId === j.id && r.id === j.tailoredResumeId && (r.baseResumeId || null) === base.id),
        before = atsBreakdown(j, resumeText(base))?.score ?? null,
        after = atsBreakdown(j, text)?.score ?? null,
        previousText = existing?.text || resumeText(base),
        t = Date.now(),
        r = {
          ...(existing || {}),
          id: existing?.id || crypto.randomUUID(),
          name: existing?.name || `${j.title || "Target role"} — tailored`,
          text,
          targetRoles: j.title || "",
          createdAt: existing?.createdAt || t,
          updatedAt: t,
          basedOn: base.id,
          baseResumeId: base.id,
          tailoredSummary: "",
          tailoredBody: text,
          jobId: j.id,
          tailoredBy: app,
        },
        diff = lineDiff(previousText, text);
      j.resumeHistory = [...(j.resumeHistory || []), { savedAt: t, updatedResumeId: r.id, updatedResumeName: r.name, previousResumeName: existing ? existing.name : resumeName(base), previousResumeSnapshot: previousText, updatedResumeSnapshot: text, originalResumeSnapshot: resumeText(base), changes: diff, savedBy: app }];
      Object.assign(j, { resumeId: r.id, tailoredResumeId: r.id, tailoredResumeName: r.name, targetRoles: j.title || "" });
      await save(db, user.id, [{ kind: "resume", v: r }, { kind: "job", v: j }]);
      return { saved: true, resume_id: r.id, name: r.name, updated_existing: !!existing, match_before: before, match_after: after, lines_added: diff.added, lines_removed: diff.removed, next: "Open the job in the app and choose Tailor resume to review it side by side with the original, edit, and download." };
    },
  },
];

function lineDiff(a, b) {
  const count = (s) => {
      const m = new Map();
      for (const l of String(s).split("\n").map((x) => x.trim()).filter(Boolean)) m.set(l, (m.get(l) || 0) + 1);
      return m;
    },
    A = count(a),
    B = count(b);
  let added = 0,
    removed = 0;
  for (const [l, n] of B) added += Math.max(0, n - (A.get(l) || 0));
  for (const [l, n] of A) removed += Math.max(0, n - (B.get(l) || 0));
  return { added, removed, unchanged: Math.max(0, String(b).split("\n").filter((x) => x.trim()).length - added) };
}
async function jobFromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new ToolError("That isn't a valid link.");
  }
  const r = await readJobLink(u.href).catch((e) => ({ error: e.message }));
  if (!r || r.error) throw new ToolError("Couldn’t read that posting" + (r?.error ? ` (${String(r.error).slice(0, 80)})` : "") + ". Pass its title and description instead.");
  return { ...r, description: r.description || "" };
}

export const INSTRUCTIONS = `The Looney Bin is the person's job-search tracker. Use these tools to search jobs, explain how well each of their resumes matches a job, keep their application tracker up to date, and draft tailored resumes.
- Match % uses the same scoring as the app: skills, keywords, job title, years of experience, education and resume format. Explain matches with match_job.
- To tailor: get_resume and get_job (or match_job), rewrite using only what the resume already says, then save_tailored_resume. Never invent experience, skills, numbers or qualifications. The person reviews and downloads it in the app.
- Never submit applications. Call mark_applied only after the person says they applied, with the resume they actually sent.
- Before suggesting a job, check applied_to_company_before / other_applications_to_this_company and tell the person when they already applied to that company: which job, when, and with which resume.
- Resumes contain personal details: don't share them outside this conversation unless the person asks.`;

export { ToolError };
// Shared with the AI v2 agents (functions/_lib/ai/tools.js): ownership-scoped readers and writer.
export { doc, docs, save, pickResume, resumeName, resumeText, isTailored };
