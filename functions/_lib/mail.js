// Emails from the site (invites, recruiter email verification) wait in the outbox table until the
// scheduled job-alerts run sends them from the site's Gmail (scripts/job-alerts.mjs). That run comes
// every 10 minutes; when the GITHUB_DISPATCH_TOKEN secret is set (a fine-grained GitHub token with
// Actions: write on this repository), queuing an email also starts a run right away, so it arrives
// within a minute or two. Starts are spaced at least 90 seconds apart.
import { now } from "./core.js";

export async function queueEmail(db, env, kind, to, payload) {
  await db.prepare("INSERT INTO outbox (id, kind, to_email, payload, created_at) VALUES (?, ?, ?, ?, ?)").bind(crypto.randomUUID(), kind, to, JSON.stringify(payload), now()).run();
  await sendSoon(db, env);
}
export async function sendSoon(db, env) {
  if (!env.GITHUB_DISPATCH_TOKEN) return false;
  try {
    const t = now(),
      row = await db.prepare("INSERT INTO settings (key, value) VALUES ('runner_kick_at', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1 WHERE CAST(settings.value AS INTEGER) <= ?2 RETURNING value").bind(String(t), t - 90).first();
    if (!row) return false; // a run was started less than 90 seconds ago; it will pick this up
    const repo = env.GITHUB_REPO || "vr3107/the-looney-bin",
      r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/job-alerts.yml/dispatches`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "the-looney-bin", "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main" }),
        signal: AbortSignal.timeout(5000),
      });
    return r.status === 204;
  } catch {
    return false;
  }
}
