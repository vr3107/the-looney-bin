// Job alerts for the signed-in person.
// GET    /api/alerts            → { alerts, devices, recent, emailReady, publicKey }
// GET    /api/alerts?from=&to=  → { sent } jobs sent in that range (unix seconds, up to 45 days)
// POST   /api/alerts            → create or update one alert { id?, resumeId, roles, location, remoteOnly, threshold, push, email, active }
// POST   /api/alerts { prefs: { tzAuto, tz } } → time zone for sending hours (all alerts)
// DELETE /api/alerts?id=…       → remove an alert and its history
import { json, fail, readJson, now, rateOk } from "../_lib/core.js";
import { vapidKeys } from "../_lib/alerts.js";

const MAX_ALERTS = 10;
const THRESHOLDS = [60, 70, 75, 80, 85, 90, 95];
const newId = () => crypto.randomUUID();
// The person's time zone decides the sending hours (6 AM–6 PM).
function validTz(tz) {
  if (typeof tz !== "string" || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
const shape = (r) => ({
  id: r.id,
  resumeId: r.resume_id,
  roles: r.roles,
  location: r.location,
  remoteOnly: !!r.remote_only,
  threshold: r.threshold,
  push: !!r.push,
  email: !!r.email,
  active: !!r.active,
  createdAt: r.created_at,
  lastRun: r.last_run,
  tz: r.tz,
});

export async function onRequestGet({ request, env, data }) {
  const db = env.DB,
    uid = data.user.id,
    q = new URL(request.url).searchParams;
  // ?from=&to= (unix seconds): jobs sent in that time range, for the calendar.
  if (q.has("from")) {
    const from = Math.max(0, Math.floor(Number(q.get("from")) || 0)),
      to = Math.min(from + 45 * 86400, Math.floor(Number(q.get("to")) || 0));
    if (!(to > from)) return fail("invalid_range");
    const { results } = await db
      .prepare("SELECT s.alert_id, a.roles, s.title, s.company, s.url, s.score, s.at FROM alert_seen s JOIN job_alerts a ON a.id = s.alert_id WHERE a.user_id = ? AND s.notified = 1 AND s.at >= ? AND s.at < ? ORDER BY s.at DESC LIMIT 2000")
      .bind(uid, from, to)
      .all();
    return json({ sent: results });
  }
  const [alerts, devices, recent] = await Promise.all([
    db.prepare("SELECT * FROM job_alerts WHERE user_id = ? ORDER BY created_at").bind(uid).all(),
    db.prepare("SELECT label, created_at FROM push_subs WHERE user_id = ? ORDER BY created_at").bind(uid).all(),
    db
      .prepare("SELECT s.alert_id, s.title, s.company, s.url, s.score, s.at FROM alert_seen s JOIN job_alerts a ON a.id = s.alert_id WHERE a.user_id = ? AND s.notified = 1 ORDER BY s.at DESC LIMIT 25")
      .bind(uid)
      .all(),
  ]);
  const { publicKey } = await vapidKeys(db);
  const prefs = await db.prepare("SELECT tz, tz_auto FROM alert_prefs WHERE user_id = ?").bind(uid).first();
  const held = await db.prepare("SELECT COUNT(*) AS n FROM alert_seen s JOIN job_alerts a ON a.id = s.alert_id WHERE a.user_id = ? AND s.notified = -1").bind(uid).first();
  return json({
    prefs: prefs ? { tz: prefs.tz, tzAuto: !!prefs.tz_auto } : null,
    held: held?.n || 0,
    alerts: alerts.results.map(shape),
    devices: devices.results.map((d) => ({ label: d.label, since: d.created_at })),
    recent: recent.results,
    emailReady: (await db.prepare("SELECT value FROM settings WHERE key = 'alerts_email_ready'").first())?.value === "1",
    publicKey,
  });
}

export async function onRequestPost({ request, env, data }) {
  const db = env.DB,
    uid = data.user.id;
  if (!(await rateOk(db, `alerts:${uid}`, 30, 600))) return fail("rate_limited", 429);
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  // Time zone for sending hours: { prefs: { tzAuto, tz } }. Applies to all of this person's alerts.
  if (body.prefs) {
    const tz = body.prefs.tz;
    if (!validTz(tz)) return fail("invalid_time_zone");
    const auto = body.prefs.tzAuto === false ? 0 : 1;
    await db.batch([
      db.prepare("INSERT INTO alert_prefs (user_id, tz, tz_auto, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET tz = excluded.tz, tz_auto = excluded.tz_auto, updated_at = excluded.updated_at").bind(uid, tz, auto, now()),
      db.prepare("UPDATE job_alerts SET tz = ? WHERE user_id = ?").bind(tz, uid),
    ]);
    return json({ ok: true, prefs: { tz, tzAuto: !!auto } });
  }
  const roles = String(body.roles || "").replace(/\s+/g, " ").trim().slice(0, 300),
    location = String(body.location || "").replace(/\s+/g, " ").trim().slice(0, 120),
    resumeId = String(body.resumeId || "").slice(0, 160),
    threshold = Number(body.threshold);
  if (!roles) return fail("roles_required");
  if (!THRESHOLDS.includes(threshold)) return fail("invalid_threshold");
  // The resume must be one of this person's saved resumes (synced to the account).
  const resume = resumeId && (await db.prepare("SELECT 1 FROM docs WHERE user_id = ? AND kind = 'resume' AND id = ?").bind(uid, resumeId).first());
  if (!resume) return fail("resume_not_found", 404);
  const t = now(),
    flags = [body.remoteOnly ? 1 : 0, body.push === false ? 0 : 1, body.email === false ? 0 : 1, body.active === false ? 0 : 1],
    chosen = await db.prepare("SELECT tz, tz_auto FROM alert_prefs WHERE user_id = ?").bind(uid).first(),
    tz = chosen && !chosen.tz_auto ? chosen.tz : validTz(body.tz) ? body.tz : chosen?.tz || "America/New_York";
  if (body.id) {
    const id = String(body.id).slice(0, 64);
    const old = await db.prepare("SELECT resume_id, roles, location, remote_only FROM job_alerts WHERE id = ? AND user_id = ?").bind(id, uid).first();
    if (!old) return fail("not_found", 404);
    // A different search starts fresh: jobs already seen for the old one could be new matches now.
    const changed = old.resume_id !== resumeId || old.roles !== roles || old.location !== location || old.remote_only !== flags[0];
    const stmts = [
      db
        .prepare("UPDATE job_alerts SET resume_id = ?, roles = ?, location = ?, remote_only = ?, threshold = ?, push = ?, email = ?, active = ?, updated_at = ?, tz = ?" + (changed ? ", last_run = NULL" : "") + " WHERE id = ? AND user_id = ?")
        .bind(resumeId, roles, location, ...flags.slice(0, 1), threshold, ...flags.slice(1), t, tz, id, uid),
    ];
    if (changed) stmts.push(db.prepare("DELETE FROM alert_seen WHERE alert_id = ?").bind(id));
    await db.batch(stmts);
    return json({ ok: true, id });
  }
  const count = (await db.prepare("SELECT COUNT(*) AS n FROM job_alerts WHERE user_id = ?").bind(uid).first()).n;
  if (count >= MAX_ALERTS) return fail("too_many_alerts", 409, { max: MAX_ALERTS });
  const id = newId();
  await db
    .prepare("INSERT INTO job_alerts (id, user_id, resume_id, roles, location, remote_only, threshold, push, email, active, created_at, updated_at, tz) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, uid, resumeId, roles, location, flags[0], threshold, flags[1], flags[2], flags[3], t, t, tz)
    .run();
  return json({ ok: true, id });
}

export async function onRequestDelete({ request, env, data }) {
  const id = new URL(request.url).searchParams.get("id") || "";
  const row = await env.DB.prepare("SELECT 1 FROM job_alerts WHERE id = ? AND user_id = ?").bind(id, data.user.id).first();
  if (!row) return fail("not_found", 404);
  await env.DB.batch([env.DB.prepare("DELETE FROM alert_seen WHERE alert_id = ?").bind(id), env.DB.prepare("DELETE FROM job_alerts WHERE id = ? AND user_id = ?").bind(id, data.user.id)]);
  return json({ ok: true });
}
