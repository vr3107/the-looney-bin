// Feedback from job seekers and recruiters.
// POST /api/feedback { kind, rating?, message, page? } – send feedback
// GET  /api/feedback            – your own feedback; site owner/admin: ?all=1 for everyone's
// POST /api/feedback { action: "status", id, status, note? } – owner/admin: mark new | seen | planned | done
import { json, fail, readJson, rateOk, now, uid } from "../_lib/core.js";
import { queueEmail } from "../_lib/mail.js";

const KINDS = new Set(["bug", "idea", "question", "praise", "other"]),
  STATUSES = new Set(["new", "seen", "planned", "done"]);
const isAdmin = (u) => u.role === "owner" || u.role === "admin";

export async function onRequestPost({ request, env, data }) {
  const db = env.DB,
    u = data.user,
    { body, error } = await readJson(request, 8000);
  if (error) return error;
  if (body.action === "status") {
    if (!isAdmin(u)) return fail("forbidden", 403);
    if (!STATUSES.has(body.status)) return fail("status_invalid");
    const r = await db.prepare("UPDATE feedback SET status = ?, reply = ?, updated_at = ? WHERE id = ?").bind(body.status, String(body.note || "").slice(0, 1000), now(), String(body.id || "")).run();
    return r.meta.changes ? json({ ok: true }) : fail("not_found", 404);
  }
  const kind = KINDS.has(body.kind) ? body.kind : "other",
    message = String(body.message || "").replace(/\r/g, "").trim().slice(0, 4000),
    rating = Number.isInteger(body.rating) && body.rating >= 1 && body.rating <= 5 ? body.rating : null,
    page = String(body.page || "").replace(/[^\w -]/g, "").slice(0, 40);
  if (message.length < 3) return fail("message_required");
  if (!(await rateOk(db, "feedback:" + u.id, 10, 3600))) return fail("rate_limited", 429);
  const id = uid(),
    t = now(),
    type = u.account_type === "recruiter" ? "recruiter" : "seeker";
  await db.prepare("INSERT INTO feedback (id, user_id, account_type, kind, rating, message, page, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)").bind(id, u.id, type, kind, rating, message, page, t).run();
  // Tell the site owner(s). Their own feedback doesn't email themselves.
  const { results: owners } = await db.prepare("SELECT email FROM users WHERE role = 'owner' AND disabled = 0 AND id != ?").bind(u.id).all();
  for (const o of owners) await queueEmail(db, env, "feedback", o.email, { feedbackKind: kind, rating, message: message.slice(0, 1500), page, from: u.name || "A user", accountType: type, site: new URL(request.url).origin });
  return json({ ok: true, id });
}

export async function onRequestGet({ request, env, data }) {
  const db = env.DB,
    u = data.user,
    all = new URL(request.url).searchParams.get("all") === "1";
  if (all) {
    if (!isAdmin(u)) return fail("forbidden", 403);
    const { results } = await db.prepare("SELECT f.id, f.account_type, f.kind, f.rating, f.message, f.page, f.status, f.reply, f.created_at, u.name, u.email FROM feedback f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT 200").all();
    return json({ feedback: results });
  }
  const { results } = await db.prepare("SELECT id, kind, rating, message, page, status, reply, created_at FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").bind(u.id).all();
  return json({ feedback: results });
}
