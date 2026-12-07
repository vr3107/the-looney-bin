// Used only by the scheduled job-alerts check (.github/workflows/job-alerts.yml), which
// _middleware.js has verified with GitHub's signed token before this runs.
// GET  /api/runner/worklist → active alerts with their resume text, devices and jobs already sent; emails to send (invites)
// POST /api/runner/report   → jobs sent per alert, emails sent, devices that no longer exist
import { json, fail, readJson, now } from "../../_lib/core.js";
import { vapidKeys } from "../../_lib/alerts.js";

// Jobs already sent are remembered this long, so they're never announced twice. (Jobs that were
// checked but not sent are remembered by the check itself, in its GitHub Actions cache, to keep
// database reads and writes low.)
const SEEN_DAYS = 60;

export async function onRequestGet({ env, data, params }) {
  if (data.user?.role !== "runner" || params.action !== "worklist") return fail("not_found", 404);
  const db = env.DB;
  const { results: alerts } = await db
    .prepare(
      `SELECT a.*, u.email AS user_email, u.name AS user_name, d.json AS resume_json
       FROM job_alerts a JOIN users u ON u.id = a.user_id AND u.disabled = 0
       JOIN docs d ON d.user_id = a.user_id AND d.kind = 'resume' AND d.id = a.resume_id
       WHERE a.active = 1 LIMIT 200`,
    )
    .all();
  const { results: outbox } = await db.prepare("SELECT id, kind, to_email, payload FROM outbox WHERE tries < 5 ORDER BY created_at LIMIT 50").all();
  const mail = outbox.map((o) => ({ id: o.id, kind: o.kind, to: o.to_email, ...JSON.parse(o.payload) }));
  if (!alerts.length) return json({ alerts: [], subs: {}, vapid: null, outbox: mail });
  const users = [...new Set(alerts.map((a) => a.user_id))],
    marks = users.map(() => "?").join(",");
  const { results: subs } = await db.prepare(`SELECT user_id, endpoint, p256dh, auth FROM push_subs WHERE user_id IN (${marks})`).bind(...users).all();
  const ids = alerts.map((a) => a.id),
    idMarks = ids.map(() => "?").join(",");
  const { results: seen } = await db.prepare(`SELECT alert_id, job_key FROM alert_seen WHERE alert_id IN (${idMarks}) AND notified = 1 ORDER BY at DESC LIMIT 20000`).bind(...ids).all();
  const seenBy = {};
  for (const s of seen) (seenBy[s.alert_id] ||= []).push(s.job_key);
  const subsBy = {};
  for (const s of subs) (subsBy[s.user_id] ||= []).push({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
  return json({
    outbox: mail,
    vapid: await vapidKeys(db),
    subs: subsBy,
    alerts: alerts.map((a) => {
      let resume = {};
      try {
        resume = JSON.parse(a.resume_json);
      } catch {}
      return {
        id: a.id,
        userId: a.user_id,
        email: a.email ? a.user_email : "",
        name: a.user_name,
        push: !!a.push,
        roles: a.roles,
        location: a.location,
        remoteOnly: !!a.remote_only,
        threshold: a.threshold,
        firstRun: !a.last_run,
        resume: { id: a.resume_id, name: resume.name || "Resume", text: String(resume.text || "").slice(0, 60000) },
        seen: seenBy[a.id] || [],
      };
    }),
  });
}

export async function onRequestPost({ request, env, data, params }) {
  if (data.user?.role !== "runner" || params.action !== "report") return fail("not_found", 404);
  const db = env.DB,
    { body, error } = await readJson(request, 2_000_000);
  if (error) return error;
  const t = now(),
    stmts = [];
  for (const r of Array.isArray(body.alerts) ? body.alerts.slice(0, 200) : []) {
    const id = String(r.id || "");
    if (!id) continue;
    stmts.push(db.prepare("UPDATE job_alerts SET last_run = ? WHERE id = ?").bind(t, id));
    for (const j of Array.isArray(r.jobs) ? r.jobs.slice(0, 3000) : [])
      stmts.push(
        db
          .prepare("INSERT INTO alert_seen (alert_id, job_key, score, notified, title, company, url, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(alert_id, job_key) DO UPDATE SET notified = MAX(notified, excluded.notified), score = excluded.score")
          .bind(id, String(j.key || "").slice(0, 300), Math.round(Number(j.score) || 0), j.notified ? 1 : 0, String(j.title || "").slice(0, 200), String(j.company || "").slice(0, 120), String(j.url || "").slice(0, 600), t),
      );
  }
  // Sent emails are deleted (an invite email holds the code in plain text until then).
  for (const id of Array.isArray(body.outboxSent) ? body.outboxSent.slice(0, 100) : []) stmts.push(db.prepare("DELETE FROM outbox WHERE id = ?").bind(String(id)));
  for (const id of Array.isArray(body.outboxFailed) ? body.outboxFailed.slice(0, 100) : []) stmts.push(db.prepare("UPDATE outbox SET tries = tries + 1 WHERE id = ?").bind(String(id)));
  stmts.push(db.prepare("DELETE FROM outbox WHERE created_at < ?").bind(t - 14 * 86400));
  for (const endpoint of Array.isArray(body.goneEndpoints) ? body.goneEndpoints.slice(0, 200) : []) stmts.push(db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(String(endpoint)));
  if (typeof body.emailReady === "boolean") stmts.push(db.prepare("INSERT INTO settings (key, value) VALUES ('alerts_email_ready', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(body.emailReady ? "1" : "0"));
  if (Math.random() < 0.05) stmts.push(db.prepare("DELETE FROM alert_seen WHERE at < ?").bind(t - SEEN_DAYS * 86400));
  for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  return json({ ok: true, writes: stmts.length });
}
