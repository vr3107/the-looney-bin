// Crash reports: server errors (from the API middleware) and browser errors (from js/crash-report.js),
// grouped by signature so one bug is one row with a count. The admin team gets an email the first
// time an error is seen, then at most every 6 hours per error and 12 crash emails a day in all;
// everything is listed in Admin › Site health.
import { now, sha256Hex, adminEmails, rateOk } from "./core.js";
import { queueEmail } from "./mail.js";

const NOTIFY_EVERY = 6 * 3600;
// Remove anything personal or secret before storing: emails, long numbers, tokens, query strings.
export function scrub(s, max) {
  return String(s || "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\b(bearer|token|key|secret|password|code)\b(["':=\s]+)[^\s"',;&]+/gi, "$1$2[hidden]")
    .replace(/([?#])[^\s"')<>]*/g, "$1…")
    .replace(/\b\d{6,}\b/g, "[number]")
    .slice(0, max);
}
// Same error, same signature: digits and line/column numbers don't make a new one.
async function signature(source, message, stack) {
  const frame = (String(stack).split("\n").find((l) => /\bat\b|@/.test(l)) || "").replace(/:\d+:\d+\)?/g, "").replace(/\?.*$/, "").trim();
  return (await sha256Hex(`${source}|${message.replace(/\d+/g, "#")}|${frame}`)).slice(0, 32);
}
export async function recordError(db, env, { source = "server", message = "", stack = "", path = "", ua = "", site = "" }) {
  message = scrub(message, 300) || "Unknown error";
  stack = scrub(stack, 1500);
  path = scrub(path, 160);
  ua = String(ua || "").slice(0, 160);
  const sig = await signature(source, message, stack),
    t = now();
  const row = await db
    .prepare(
      `INSERT INTO site_errors (sig, source, message, detail, path, ua, count, first_at, last_at, status) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'open')
       ON CONFLICT(sig) DO UPDATE SET count = count + 1, last_at = excluded.last_at, path = excluded.path, detail = excluded.detail, ua = excluded.ua, status = 'open'
       RETURNING count, notified_at`,
    )
    .bind(sig, source, message, stack, path, ua, t, t)
    .first();
  if (!row || (row.notified_at && t - row.notified_at < NOTIFY_EVERY)) return { sig, notified: false };
  if (!(await rateOk(db, "crash-mail", 12, 86400))) return { sig, notified: false };
  await db.prepare("UPDATE site_errors SET notified_at = ? WHERE sig = ?").bind(t, sig).run();
  for (const to of await adminEmails(db)) await queueEmail(db, env, "crash", to, { source, message, path, count: row.count, detail: stack.slice(0, 900), repeat: !!row.notified_at, site });
  return { sig, notified: true };
}
