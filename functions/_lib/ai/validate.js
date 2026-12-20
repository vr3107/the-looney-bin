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
