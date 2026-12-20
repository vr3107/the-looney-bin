// Checks on model output. Nothing a model says reaches a person unless it passes here.
//   quoteIn(source, quote)    – the quote appears in the source text (spacing, case and punctuation ignored)
//   unsupportedTerms(...)     – server copy of the browser check in js/ai-tailoring.js: named terms
//                               (tools, products, acronyms) in new text must come from the resume, the
//                               candidate's facts or confirmed keywords
//   reportClaims(...)         – counts unsupported terms in /api/tailor edits (report only, logged)
//   str / num / list          – small schema helpers that coerce or drop bad fields

const norm = (s) => String(s || "").toLowerCase().replace(/[‐-―−]/g, "-").replace(/[^a-z0-9+#.%/-]+/g, " ").trim();
export function quoteIn(source, quote) {
  const q = norm(quote);
  return q.length >= 2 && ` ${norm(source)} `.includes(` ${q} `);
}
export const str = (v, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
export const num = (v, lo, hi) => (Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
export const list = (v, max = 40) => (Array.isArray(v) ? v.slice(0, max) : []);

export function unsupportedTerms(text, allowedLower, jobLower = "") {
  let words = String(text)
      .replace(/[‐-―−]/g, "-")
      .replace(/^\s*(?:[•●▪*-]|\d+[.)])\s+/, "")
      .replace(/\//g, " / ")
      .split(/\s+/),
    bad = [];
  let isNamed = (w) => /[A-Z].*[A-Z0-9+#]|[a-z][A-Z]|^[A-Z][a-z]+$/.test(w) && !/^(I|A|An|The|And|For|With|In|On|At|To|Of)$/.test(w);
  words.forEach((w, i) => {
    let clean = w.replace(/^[("'[]+|[)"'\].,;:!?]+$/g, "");
    if (!clean || clean === "/" || i === 0 || /[.!?;]$/.test(words[i - 1] || "")) return;
    if (/^\d[\d.,%+]*$/.test(clean)) return;
    if (!isNamed(clean) || allowedLower.includes(clean.toLowerCase())) return;
    if (/^[A-Z][a-z]{3,}(?:ed|ing|es|s)?$/.test(clean) && /(?:ed|ing)$/.test(clean) && !/^(Spring|Ping|Sling|Swing)$/.test(clean)) return;
    let plainWord = /^[A-Z][a-z]+(?:-[A-Za-z][a-z]+)*$/.test(clean);
    if (plainWord && jobLower.includes(clean.toLowerCase())) return;
    if (clean.includes("-")) {
      bad.push(...clean.split("-").filter((p) => p && isNamed(p) && !allowedLower.includes(p.toLowerCase()) && !(/^[A-Z][a-z]+$/.test(p) && jobLower.includes(p.toLowerCase()))));
      return;
    }
    bad.push(clean);
  });
  return [...new Set(bad)];
}
// /api/tailor (report only): how many edits would the server-side check flag? The browser check
// still decides what the person sees; this measures the server copy before it is relied on.
export function reportClaims({ lines = [], notes = "", keywords = [], job = {}, edits = [] }) {
  const allowed = `${lines.join(" ")} ${notes} ${keywords.join(" ")}`.toLowerCase(),
    jobLower = `${job.title || ""} ${job.description || ""}`.toLowerCase();
  let flagged = 0;
  const terms = new Set();
  for (const e of edits) {
    if (!e || typeof e.text !== "string") continue;
    const bad = unsupportedTerms(e.text, allowed, jobLower);
    if (bad.length) (flagged++, bad.slice(0, 3).forEach((t) => terms.add(t)));
  }
  return { edits: edits.length, flagged, terms: [...terms].slice(0, 12) };
}

// Resume edits from a model ({ line, op, text }): keep only those that are safe to propose.
// Dropped: bad line numbers or ops; protected lines (contact details, date lines, education and
// certifications); named terms the resume, facts and confirmed keywords don't support; numbers that
// appear nowhere in the resume or facts (no inflated metrics).
const CONTACT = /@|https?:|www\.|linkedin\.com|github\.com|\(\d{3}\)|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/i,
  DATE_LINE = /\b(19|20)\d{2}\b|\bpresent\b/i,
  BULLET = /^\s*(?:[•●▪*–-]|\d+[.)])\s+/;
export function enforceEdits(lines, edits, { notes = "", keywords = [], job = {}, sectionOf = () => "", missingSkills = [] } = {}) {
  const resume = lines.join("\n"),
    allowed = `${resume} ${notes} ${keywords.join(" ")}`.toLowerCase(),
    jobLower = `${job.title || ""} ${job.description || ""}`.toLowerCase(),
    numbers = new Set((`${resume} ${notes}`.match(/\d[\d,.]*/g) || []).map((n) => n.replace(/[,.]+$/, ""))),
    kept = [],
    dropped = [];
  for (const e of Array.isArray(edits) ? edits.slice(0, 80) : []) {
    const line = Number(e?.line),
      op = e?.op,
      text = typeof e?.text === "string" ? e.text.trim().slice(0, 600) : "";
    const drop = (reason, extra = {}) => dropped.push({ line, op, reason, ...extra });
    if (!Number.isInteger(line) || line < 1 || line > lines.length) {
      drop("line out of range");
      continue;
    }
    if (!["replace", "insert_after", "delete"].includes(op)) {
      drop("unknown operation");
      continue;
    }
    if (op !== "delete" && !text) {
      drop("empty text");
      continue;
    }
    const orig = lines[line - 1],
      section = sectionOf(line - 1);
    if (op !== "insert_after" && (CONTACT.test(orig) || section === "education" || section === "certifications" || (DATE_LINE.test(orig) && !BULLET.test(orig)))) {
      drop("protected line");
      continue;
    }
    if (op === "delete") {
      kept.push({ line, op, section: e.section || section, reason: String(e.reason || "").slice(0, 160) });
      continue;
    }
    // Job skills the resume doesn't show ("SQL Server"): an edit may not newly claim one, even when
    // each word alone looks supported ("SQL" in the resume, "Server" in the posting).
    const has = (s, t) => new RegExp(`(^|[^a-z0-9+#])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9+#])`, "i").test(s);
    const claimed = missingSkills.filter((k) => k && has(text, k) && !has(orig, k) && !has(`${resume} ${notes} ${keywords.join(" ")}`, k));
    if (claimed.length) {
      drop("claims a job skill the resume doesn't show", { terms: claimed });
      continue;
    }
    const terms = unsupportedTerms(text, allowed, jobLower);
    if (terms.length) {
      drop("adds something the resume doesn't show", { terms });
      continue;
    }
    const newNums = (text.match(/\d[\d,.]*/g) || []).map((n) => n.replace(/[,.]+$/, "")).filter((n) => !numbers.has(n));
    if (newNums.length) {
      drop("adds a number that isn't in the resume", { terms: newNums });
      continue;
    }
    kept.push({ line, op, text, section: e.section || section, reason: String(e.reason || "").slice(0, 160), keywords: Array.isArray(e.keywords) ? e.keywords.slice(0, 3).map((k) => String(k).slice(0, 60)) : [] });
  }
  return { kept, dropped };
}
// Applies edits to resume lines (1-based line numbers), bottom to top so numbers stay valid.
export function applyEdits(lines, edits) {
  const out = [...lines];
  for (const e of [...edits].sort((a, b) => b.line - a.line || (a.op === "insert_after" ? -1 : 1))) {
    if (e.op === "replace") out[e.line - 1] = keepBullet(out[e.line - 1], e.text);
    else if (e.op === "insert_after") out.splice(e.line, 0, keepBullet(out[e.line - 1], e.text));
    else if (e.op === "delete") out.splice(e.line - 1, 1);
  }
  return out;
}
// Keep the original line's bullet symbol when the model left it out.
function keepBullet(orig, text) {
  const m = String(orig || "").match(BULLET);
  return !m || BULLET.test(text) ? text : m[0] + text;
}
