// Used only by the scheduled job-alerts check (.github/workflows/job-alerts.yml), which
// _middleware.js has verified with GitHub's signed token before this runs.
// GET  /api/runner/worklist → active alerts with their resume text, devices and jobs already sent; emails to send (invites)
// POST /api/runner/report   → jobs sent per alert, emails sent, devices that no longer exist
import { json, fail, readJson, now, adminEmails, sha256Hex } from "../../_lib/core.js";
import { vapidKeys } from "../../_lib/alerts.js";
import { aiCleanup } from "../../_lib/ai/cleanup.js";

// Jobs already sent are remembered this long, so they're never announced twice. (Jobs that were
// checked but not sent are remembered by the check itself, in its GitHub Actions cache, to keep
// database reads and writes low.)
const SEEN_DAYS = 60;

export async function onRequestGet({ request, env, data, params }) {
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
  // Companies still waiting for review after 24 hours: remind the site owner once.
  const { results: late } = await db.prepare("SELECT l.id, l.company, l.board, l.provider, l.domain_check, u.email AS recruiter, u.company AS rc, u.company_domain AS domain FROM employer_links l LEFT JOIN users u ON u.id = l.owner_id WHERE l.status = 'pending' AND l.created_at < ? AND l.reminded_at IS NULL LIMIT 20").bind(now() - 86400).all();
  if (late.length) {
    const { results: owners } = await db.prepare("SELECT email FROM users WHERE role = 'owner' AND disabled = 0").all();
    const site = new URL(request.url).origin,
      stmts = [];
    for (const l of late) {
      for (const o of owners) stmts.push(db.prepare("INSERT INTO outbox (id, kind, to_email, payload, created_at) VALUES (?, 'review', ?, ?, ?)").bind(crypto.randomUUID(), o.email, JSON.stringify({ reminder: true, company: l.company, board: l.board, provider: l.provider === "lever" ? "Lever" : "Greenhouse", recruiter: l.recruiter || "", recruiterCompany: l.rc || "", domain: l.domain || "", check: l.domain_check, site }), now()));
      stmts.push(db.prepare("UPDATE employer_links SET reminded_at = ? WHERE id = ?").bind(now(), l.id));
    }
    await db.batch(stmts);
  }
  const { results: outbox } = await db.prepare("SELECT id, kind, to_email, payload FROM outbox WHERE tries < 5 ORDER BY created_at LIMIT 50").all();
  const mail = outbox.map((o) => ({ id: o.id, kind: o.kind, to: o.to_email, ...JSON.parse(o.payload) }));
  // Who to tell if the site goes down: the runner keeps this list for when it can't reach the site.
  const admins = await adminEmails(db);
  if (!alerts.length) return json({ alerts: [], subs: {}, vapid: null, outbox: mail, admins });
  const users = [...new Set(alerts.map((a) => a.user_id))],
    marks = users.map(() => "?").join(",");
  const { results: subs } = await db.prepare(`SELECT user_id, endpoint, p256dh, auth FROM push_subs WHERE user_id IN (${marks})`).bind(...users).all();
  const ids = alerts.map((a) => a.id),
    idMarks = ids.map(() => "?").join(",");
  const { results: seen } = await db.prepare(`SELECT alert_id, job_key, notified, score, title, company, url, location FROM alert_seen WHERE alert_id IN (${idMarks}) AND notified != 0 ORDER BY at DESC LIMIT 20000`).bind(...ids).all();
  const seenBy = {},
    heldBy = {};
  for (const s of seen) {
    (seenBy[s.alert_id] ||= []).push(s.job_key);
    // Found outside sending hours: waiting for the morning email.
    if (s.notified === -1) (heldBy[s.alert_id] ||= []).push({ key: s.job_key, score: s.score, title: s.title, company: s.company, url: s.url, location: s.location });
  }
  const subsBy = {};
  for (const s of subs) (subsBy[s.user_id] ||= []).push({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
  // For the 6 PM recap: each person's jobs sent in the last day, and the last day a recap went out.
  const { results: sentDay } = await db
    .prepare(`SELECT a.user_id, s.title, s.company, s.url, s.location, s.score, s.at, a.roles FROM alert_seen s JOIN job_alerts a ON a.id = s.alert_id WHERE a.user_id IN (${marks}) AND s.notified = 1 AND s.at > ? ORDER BY s.score DESC LIMIT 3000`)
    .bind(...users, now() - 86400)
    .all();
  const { results: recapRows } = await db.prepare(`SELECT user_id, day FROM alert_recap WHERE user_id IN (${marks})`).bind(...users).all();
  const recaps = {};
  for (const u of users) recaps[u] = { day: recapRows.find((r) => r.user_id === u)?.day || "", jobs: [] };
  for (const r of sentDay) recaps[r.user_id].jobs.push({ title: r.title, company: r.company, url: r.url, location: r.location, score: r.score, at: r.at, roles: r.roles });
  return json({
    outbox: mail,
    admins,
    recaps,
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
        held: heldBy[a.id] || [],
        tz: a.tz || "America/New_York",
      };
    }),
  });
}

export async function onRequestPost({ request, env, data, params }) {
  if (data.user?.role !== "runner" || params.action !== "report") return fail("not_found", 404);
  const db = env.DB,
    { body, error } = await readJson(request, 2_000_000);
  if (error) return error;
  // AI records past their retention, once a day.
  await aiCleanup(db).catch((e) => console.warn("ai cleanup failed", e?.message));
  const t = now(),
    stmts = [];
  // An outage the check saw (the site was unreachable, so it reports once it's back).
  const up = body.uptime;
  if (up && Number(up.from) > 0) {
    const from = Math.floor(Number(up.from)),
      to = Math.floor(Number(up.to)) || t,
      mins = Math.max(1, Math.round((to - from) / 60));
    stmts.push(
      db
        .prepare("INSERT OR IGNORE INTO site_errors (sig, source, message, detail, path, count, first_at, last_at, status) VALUES (?, 'uptime', ?, ?, '/', 1, ?, ?, 'open')")
        .bind((await sha256Hex("uptime|" + from)).slice(0, 32), `Site was down for about ${mins} minute${mins === 1 ? "" : "s"}`, String(up.problem || "").slice(0, 300), from, to),
    );
  }
  for (const r of Array.isArray(body.alerts) ? body.alerts.slice(0, 200) : []) {
    const id = String(r.id || "");
    if (!id) continue;
    stmts.push(db.prepare("UPDATE job_alerts SET last_run = ? WHERE id = ?").bind(t, id));
    for (const j of Array.isArray(r.jobs) ? r.jobs.slice(0, 3000) : [])
      stmts.push(
        db
          // notified: 1 sent, -1 held for the morning. A held job that is later sent becomes 1 (and gets the send time).
          .prepare("INSERT INTO alert_seen (alert_id, job_key, score, notified, title, company, url, location, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(alert_id, job_key) DO UPDATE SET notified = MAX(notified, excluded.notified), score = excluded.score, at = CASE WHEN excluded.notified = 1 AND alert_seen.notified != 1 THEN excluded.at ELSE alert_seen.at END")
          .bind(id, String(j.key || "").slice(0, 300), Math.round(Number(j.score) || 0), j.notified === -1 ? -1 : j.notified ? 1 : 0, String(j.title || "").slice(0, 200), String(j.company || "").slice(0, 120), String(j.url || "").slice(0, 600), String(j.location || "").slice(0, 120), t),
      );
  }
  for (const r of Array.isArray(body.recapSent) ? body.recapSent.slice(0, 200) : [])
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(r.day))) stmts.push(db.prepare("INSERT INTO alert_recap (user_id, day) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET day = excluded.day").bind(String(r.userId), r.day));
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
