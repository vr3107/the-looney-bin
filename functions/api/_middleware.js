// Runs before every /api request: requires a same-site request for anything that
// changes data, loads the signed-in user, and blocks everything except the
// sign-in endpoints for visitors who aren't signed in.
import { ensureSchema, fail, getSessionUser, sameOrigin, now } from "../_lib/core.js";
import { verifyRunner } from "../_lib/alerts.js";
import { recordError } from "../_lib/errors.js";

const PUBLIC = new Set(["/api/auth/signin", "/api/auth/signup", "/api/auth/google", "/api/auth/config", "/api/auth/me", "/api/auth/signout", "/api/auth/verify", "/api/auth/forgot", "/api/auth/reset", "/api/health", "/api/crash"]);
const AI_DAILY_LIMIT = 60;
// Job-seeker features: recruiter accounts get no access to resumes, saved jobs, tailoring, alerts,
// connected apps or applying.
const SEEKER_ONLY = [/^\/api\/state$/, /^\/api\/files\//, /^\/api\/tailor$/, /^\/api\/alerts$/, /^\/api\/push$/, /^\/api\/connections$/, /^\/api\/easy-apply\/submit$/, /^\/api\/ai\/(tasks|status)/];
// The scheduled job-alerts check (GitHub Actions, verified by GitHub's signed token) may use
// only these: its own work list and report, and the job boards that need a server.
const RUNNER_PATHS = new Set(["/api/runner/worklist", "/api/runner/report", "/api/boards", "/api/dice-search", "/api/workday"]);

function secure(response) {
  const r = new Response(response.body, response);
  r.headers.set("X-Content-Type-Options", "nosniff");
  r.headers.set("Referrer-Policy", "same-origin");
  r.headers.set("X-Frame-Options", "DENY");
  if (!r.headers.has("Cache-Control")) r.headers.set("Cache-Control", "no-store");
  return r;
}
export async function onRequest(context) {
  const { request, env, next, data } = context,
    path = new URL(request.url).pathname.replace(/\/+$/, ""),
    reading = request.method === "GET" || request.method === "HEAD";
  if (request.method === "OPTIONS") return secure(new Response(null, { status: 204 }));
  if (RUNNER_PATHS.has(path) && /^Bearer /.test(request.headers.get("Authorization") || "")) {
    if (!env.DB?.prepare) return secure(fail("accounts_not_configured", 503));
    try {
      await ensureSchema(env.DB);
      data.user = await verifyRunner(request, env);
      if (!data.user) return secure(fail("runner_not_verified", 401));
      return secure(await next());
    } catch (e) {
      console.error("runner error", path, e?.message);
      return secure(fail("server_error", 500));
    }
  }
  if (path.startsWith("/api/runner/")) return secure(fail("runner_not_verified", 401));
  if (!reading && !sameOrigin(request)) return secure(fail("same_origin_required", 403));
  if (!env.DB?.prepare) return secure(fail("accounts_not_configured", 503));
  try {
    await ensureSchema(env.DB);
    data.user = await getSessionUser(env.DB, request);
    if (!data.user && !PUBLIC.has(path)) return secure(fail("sign_in_required", 401));
    if (data.user?.account_type === "recruiter" && SEEKER_ONLY.some((re) => re.test(path))) return secure(fail("seeker_only", 403));
    if (data.user && path === "/api/tailor" && !reading) {
      const day = new Date().toISOString().slice(0, 10),
        limit = Number(env.AI_DAILY_LIMIT) || AI_DAILY_LIMIT,
        // If the count can't be written (e.g. the database's daily write allowance is used up),
        // the per-IP limit in the tailor function still applies.
        row = await env.DB.prepare("INSERT INTO usage (user_id, day, kind, count) VALUES (?, ?, 'ai', 1) ON CONFLICT(user_id, day, kind) DO UPDATE SET count = count + 1 RETURNING count").bind(data.user.id, day).first().catch((e) => (console.warn("usage count failed", e?.message), null));
      if ((row?.count || 1) > limit) return secure(fail("daily_ai_limit", 429, { limit }));
      if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM usage WHERE day < ?").bind(new Date((now() - 14 * 86400) * 1000).toISOString().slice(0, 10)).run().catch(() => {});
    }
    return secure(await next());
  } catch (e) {
    console.error("api error", path, e?.message);
    // Crash report to the admin team (if the database itself is down, the outage check catches it).
    const report = recordError(env.DB, env, { source: "server", message: `${request.method} ${path}: ${e?.message || e}`, stack: e?.stack || "", path, ua: request.headers.get("User-Agent") || "", site: new URL(request.url).origin }).catch(() => {});
    if (context.waitUntil) context.waitUntil(report);
    else await report;
    // The site owner sees why, so a live failure can be diagnosed without server logs.
    const owner = data.user && (data.user.role === "owner" || data.user.role === "admin");
    return secure(fail("server_error", 500, owner ? { detail: String(e?.message || e).slice(0, 300) } : undefined));
  }
}
