// Admin › Site health: crash reports and outages.
// GET  /api/site-health                       – open and recent problems (owner/admin)
// POST /api/site-health { sig, status }       – mark one resolved or open
// POST /api/site-health { action: "resolve_all" }
import { json, fail, readJson } from "../_lib/core.js";

const isAdmin = (u) => u.role === "owner" || u.role === "admin";
export async function onRequestGet({ env, data }) {
  if (!isAdmin(data.user)) return fail("forbidden", 403);
  const { results } = await env.DB.prepare("SELECT sig, source, message, detail, path, ua, count, first_at, last_at, status FROM site_errors ORDER BY status = 'open' DESC, last_at DESC LIMIT 100").all();
  return json({ errors: results });
}
export async function onRequestPost({ request, env, data }) {
  if (!isAdmin(data.user)) return fail("forbidden", 403);
  const { body, error } = await readJson(request, 1000);
  if (error) return error;
  if (body.action === "resolve_all") {
    await env.DB.prepare("UPDATE site_errors SET status = 'resolved' WHERE status = 'open'").run();
    return json({ ok: true });
  }
  if (!["open", "resolved"].includes(body.status)) return fail("status_invalid");
  const r = await env.DB.prepare("UPDATE site_errors SET status = ? WHERE sig = ?").bind(body.status, String(body.sig || "")).run();
  return r.meta.changes ? json({ ok: true }) : fail("not_found", 404);
}
