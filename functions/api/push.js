// This device's notification subscription for job alerts.
// POST   /api/push  { endpoint, keys: { p256dh, auth }, label }  → save (replaces the same endpoint)
// DELETE /api/push  { endpoint }                                   → remove
import { json, fail, readJson, now, sha256Hex, rateOk } from "../_lib/core.js";

const MAX_DEVICES = 10;
// Only the browsers' own push services may receive our notifications.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|web\.push\.apple\.com)$/i;
const b64url = /^[A-Za-z0-9_-]+={0,2}$/;

function validEndpoint(s) {
  try {
    const u = new URL(s);
    return u.protocol === "https:" && PUSH_HOSTS.test(u.hostname) && s.length <= 1000;
  } catch {
    return false;
  }
}

export async function onRequestPost({ request, env, data }) {
  const db = env.DB,
    uid = data.user.id;
  if (!(await rateOk(db, `push:${uid}`, 20, 600))) return fail("rate_limited", 429);
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  const endpoint = String(body.endpoint || ""),
    p256dh = String(body.keys?.p256dh || ""),
    auth = String(body.keys?.auth || ""),
    label = String(body.label || "").slice(0, 60);
  if (!validEndpoint(endpoint)) return fail("invalid_endpoint");
  if (!b64url.test(p256dh) || p256dh.length > 120 || !b64url.test(auth) || auth.length > 40) return fail("invalid_keys");
  const hash = await sha256Hex(endpoint);
  const n = (await db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ? AND endpoint_hash != ?").bind(uid, hash).first()).n;
  if (n >= MAX_DEVICES) return fail("too_many_devices", 409, { max: MAX_DEVICES });
  await db
    .prepare("INSERT INTO push_subs (endpoint_hash, user_id, endpoint, p256dh, auth, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint_hash) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label")
    .bind(hash, uid, endpoint, p256dh, auth, label, now())
    .run();
  return json({ ok: true });
}

export async function onRequestDelete({ request, env, data }) {
  const { body, error } = await readJson(request, 2000);
  if (error) return error;
  await env.DB.prepare("DELETE FROM push_subs WHERE endpoint_hash = ? AND user_id = ?").bind(await sha256Hex(String(body.endpoint || "")), data.user.id).run();
  return json({ ok: true });
}
