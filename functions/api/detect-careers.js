import { isPublicUrl, fetchChecked, readCapped } from "../_lib/net.js";
export { isPublicUrl };
// Find which hiring system a company's own careers page uses (e.g. careers.company.com
// embeds Greenhouse). POST /api/detect-careers { url } → { found: { ats, slug } | null }
const PATTERNS = [
  ["greenhouse", /greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([A-Za-z0-9_-]+)/],
  ["greenhouse", /boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)/],
  ["greenhouse", /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/([A-Za-z0-9_-]+)/],
  ["lever", /api\.lever\.co\/v0\/postings\/([A-Za-z0-9_.-]+)/],
  ["lever", /jobs\.(?:eu\.)?lever\.co\/([A-Za-z0-9_.-]+)/],
  ["ashby", /api\.ashbyhq\.com\/posting-api\/job-board\/([A-Za-z0-9_.-]+)/],
  ["ashby", /jobs\.ashbyhq\.com\/([A-Za-z0-9_.%-]+)/],
  ["smartrecruiters", /(?:careers|jobs)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)/],
  ["workable", /apply\.workable\.com\/([A-Za-z0-9_-]+)/],
  ["recruitee", /([a-z0-9-]+)\.recruitee\.com/],
];
const IGNORE = new Set(["embed", "api", "v1", "js", "static", "assets", "careers", "jobs", "widget", "favicon.ico"]);
function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
export async function onRequestPost({ request }) {
  try {
    if (new URL(request.headers.get("Origin") || "").host !== new URL(request.url).host) return json({ error: "same_origin_required" }, 403);
  } catch {
    return json({ error: "same_origin_required" }, 403);
  }
  const { url } = (await request.json().catch(() => null)) || {};
  if (typeof url !== "string" || url.length > 500) return json({ found: null, error: "bad_url" });
  let target;
  try {
    target = new URL(/^https?:/i.test(url) ? url : `https://${url}`);
  } catch {
    return json({ found: null, error: "bad_url" });
  }
  if (!isPublicUrl(target)) return json({ found: null, error: "bad_url" });
  try {
    return json({ found: await detectAts(target) });
  } catch (e) {
    return json({ found: null, error: e.message === "bad_url" ? "bad_url" : "unreachable" });
  }
}
const match = (text) => {
  for (const [ats, re] of PATTERNS) {
    const m = text.match(re);
    if (m && !IGNORE.has(m[1].toLowerCase())) return { ats, slug: decodeURIComponent(m[1]) };
  }
  return /myworkdayjobs\.com/i.test(text) ? { unsupported: "Workday" } : null;
};
// The hiring system behind a link: read from the link itself when it's a job board address,
// otherwise from the page (careers pages often embed the board). Also used by /api/employers.
export async function detectAts(target) {
  const direct = match(target.href);
  if (direct) return direct;
  const { r, finalUrl } = await fetchChecked(target, "text/html");
  return match(finalUrl) || match(await readCapped(r));
}
