// POST /api/crash – a browser error report from js/crash-report.js (signed in or not).
// Limited per network; personal details are scrubbed before storing (functions/_lib/errors.js).
import { json, fail, readJson, rateOk, clientIp } from "../_lib/core.js";
import { recordError } from "../_lib/errors.js";

// Noise that isn't a bug in the site: browser extensions, cross-origin scripts, being offline.
const NOISE = /ResizeObserver loop|^Script error\.?$|chrome-extension:|moz-extension:|safari-extension:|Failed to fetch|NetworkError|Load failed|The operation was aborted|AbortError/i;
export async function onRequestPost({ request, env, data }) {
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  if (!(await rateOk(env.DB, "crash:" + clientIp(request), 30, 3600))) return fail("rate_limited", 429);
  const message = String(body.message || "").slice(0, 400),
    stack = String(body.stack || "").slice(0, 3000);
  if (!message || NOISE.test(message) || NOISE.test(stack)) return json({ ok: true, ignored: true });
  const r = await recordError(env.DB, env, {
    source: "browser",
    message,
    stack,
    path: `${String(body.page || "").slice(0, 80)}${data.user ? ` · ${data.user.account_type === "recruiter" ? "recruiter" : "job seeker"}` : " · signed out"}`,
    ua: request.headers.get("User-Agent") || "",
    site: new URL(request.url).origin,
  });
  return json({ ok: true, id: r.sig });
}
