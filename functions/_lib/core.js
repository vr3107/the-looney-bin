// Shared server code for The Looney Bin accounts: database schema, passwords,
// sessions, rate limits and request helpers. Used by the Pages Functions in /functions/api.
export const SESSION_COOKIE = "__Host-lb_session";
const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100_000; // the maximum Cloudflare Workers allows
const enc = new TextEncoder();

export const now = () => Math.floor(Date.now() / 1000);
export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
export const fail = (error, status = 400, extra = {}) => json({ error, ...extra }, status);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', pw_hash TEXT, pw_salt TEXT, pw_iter INTEGER, google_sub TEXT UNIQUE, role TEXT NOT NULL DEFAULT 'user', rev INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_login INTEGER)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS invites (code_hash TEXT PRIMARY KEY, label TEXT NOT NULL DEFAULT '', max_uses INTEGER NOT NULL DEFAULT 1, uses INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS docs (user_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, kind, id))`,
  `CREATE TABLE IF NOT EXISTS files (user_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL, bytes BLOB NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, id))`,
  `CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, type TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS events_user ON events(user_id, id)`,
  // Job alerts: saved searches checked on a schedule; notifications go to the person's devices and email.
  `CREATE TABLE IF NOT EXISTS job_alerts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, resume_id TEXT NOT NULL, roles TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', remote_only INTEGER NOT NULL DEFAULT 0, threshold INTEGER NOT NULL DEFAULT 80, push INTEGER NOT NULL DEFAULT 1, email INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_run INTEGER)`,
  `CREATE INDEX IF NOT EXISTS job_alerts_user ON job_alerts (user_id)`,
  `CREATE TABLE IF NOT EXISTS push_subs (endpoint_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs (user_id)`,
  // notified: 1 = sent, -1 = found outside sending hours and held for the morning email, 0 = not sent.
  `CREATE TABLE IF NOT EXISTS alert_seen (alert_id TEXT NOT NULL, job_key TEXT NOT NULL, score INTEGER NOT NULL DEFAULT 0, notified INTEGER NOT NULL DEFAULT 0, title TEXT NOT NULL DEFAULT '', company TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, PRIMARY KEY (alert_id, job_key))`,
  // Job alerts: each person's time zone for sending hours. tz_auto = 1 follows their device.
  `CREATE TABLE IF NOT EXISTS alert_prefs (user_id TEXT PRIMARY KEY, tz TEXT NOT NULL, tz_auto INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)`,
  // Job alerts: the last local day each person got their 6 PM recap email.
  `CREATE TABLE IF NOT EXISTS alert_recap (user_id TEXT PRIMARY KEY, day TEXT NOT NULL)`,
  // Emails waiting for the scheduled job to send (invites). A row is deleted once sent.
  `CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, kind TEXT NOT NULL, to_email TEXT NOT NULL, payload TEXT NOT NULL, created_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS usage (user_id TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (user_id, day, kind))`,
  // Connected apps (MCP over OAuth 2.1, functions/_lib/oauth.js). Apps that registered themselves
  // (or whose client ID is the address of their metadata document), the access each person allowed,
  // one-time sign-in codes, and access/refresh tokens. Only hashes of codes, secrets and tokens are kept.
  `CREATE TABLE IF NOT EXISTS oauth_clients (client_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', redirect_uris TEXT NOT NULL, secret_hash TEXT, created_at INTEGER NOT NULL, fetched_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS oauth_grants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL, client_name TEXT NOT NULL DEFAULT '', redirect_host TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER)`,
  `CREATE INDEX IF NOT EXISTS oauth_grants_user ON oauth_grants (user_id)`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL, client_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, scope TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, grant_id TEXT NOT NULL, scope TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens (grant_id)`,
  // Easy Apply: companies' hiring-system connections (key stored encrypted; see _lib/employers.js)
  // and a record of each application sent, for limits and the company's count.
  `CREATE TABLE IF NOT EXISTS employer_links (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, provider TEXT NOT NULL, board TEXT NOT NULL, company TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '', key_sealed TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, approved_at INTEGER, last_error TEXT NOT NULL DEFAULT '', apps_sent INTEGER NOT NULL DEFAULT 0, UNIQUE (provider, board))`,
  `CREATE TABLE IF NOT EXISTS easy_apply_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, link_id TEXT NOT NULL, job_id TEXT NOT NULL, ok INTEGER NOT NULL, status INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS easy_apply_user ON easy_apply_log (user_id, at)`,
  // One-time email verification links (hashes only), for recruiter work emails.
  `CREATE TABLE IF NOT EXISTS email_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  // Forgot password: one reset at a time per account, a link and a 6-digit code, 60 minutes.
  `CREATE TABLE IF NOT EXISTS password_resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT NOT NULL, code_hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS password_resets_email ON password_resets(email)`,
  // Feedback from users (help button › Feedback). Status is set by the site owner.
  `CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, account_type TEXT NOT NULL DEFAULT 'seeker', kind TEXT NOT NULL, rating INTEGER, message TEXT NOT NULL, page TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new', reply TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS feedback_user ON feedback(user_id)`,
  // AI v2 (functions/_lib/ai/): one row per model call; tasks and their agent steps; accept/edit/reject
  // signals; cached embeddings and extracted profiles. Resume and job text are never stored here.
  `CREATE TABLE IF NOT EXISTS ai_usage (id TEXT PRIMARY KEY, user_id TEXT, task_id TEXT, feature TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT, input_tokens INTEGER, output_tokens INTEGER, ms INTEGER NOT NULL, note TEXT, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage(at)`,
  `CREATE TABLE IF NOT EXISTS ai_tasks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL, input TEXT NOT NULL, result TEXT, error TEXT, approved_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ai_tasks_user ON ai_tasks(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS ai_task_steps (task_id TEXT NOT NULL, seq INTEGER NOT NULL, agent TEXT NOT NULL, agent_version TEXT NOT NULL, prompt_version TEXT, status TEXT NOT NULL, output TEXT, checks TEXT, ms INTEGER, PRIMARY KEY (task_id, seq))`,
  `CREATE TABLE IF NOT EXISTS ai_feedback (task_id TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT -1, user_id TEXT NOT NULL, verdict TEXT NOT NULL, detail TEXT, at INTEGER NOT NULL, PRIMARY KEY (task_id, seq, user_id))`,
  `CREATE TABLE IF NOT EXISTS ai_embeddings (key TEXT PRIMARY KEY, owner TEXT NOT NULL, model TEXT NOT NULL, dims INTEGER NOT NULL, vec BLOB NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ai_embeddings_owner ON ai_embeddings(owner)`,
  `CREATE TABLE IF NOT EXISTS ai_cache (key TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ai_cache_owner ON ai_cache(owner)`,
  // Crashes and outages, grouped by signature (functions/_lib/errors.js). Shown in Admin › Site health.
  `CREATE TABLE IF NOT EXISTS site_errors (sig TEXT PRIMARY KEY, source TEXT NOT NULL, message TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 1, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, notified_at INTEGER, status TEXT NOT NULL DEFAULT 'open')`,
];
let schemaReady;
// Creates the tables on first use, so no manual database setup is needed.
export function ensureSchema(db) {
  schemaReady ||= db
    .batch(SCHEMA.map((sql) => db.prepare(sql)))
    // Columns added after the first release; "duplicate column" just means it's already there.
    .then(() => db.prepare("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0").run().catch(() => {}))
    // Job alerts: the person's time zone (sending hours) and a job's location (for held matches).
    .then(() => db.prepare("ALTER TABLE job_alerts ADD COLUMN tz TEXT NOT NULL DEFAULT 'America/New_York'").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE alert_seen ADD COLUMN location TEXT NOT NULL DEFAULT ''").run().catch(() => {}))
    // Account types: 'seeker' (job search) or 'recruiter' (hiring; Easy Apply companies). An invite
    // can fix the type of the account made with it.
    .then(() => db.prepare("ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'seeker'").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE invites ADD COLUMN account_type TEXT NOT NULL DEFAULT ''").run().catch(() => {}))
    // Recruiters: their company and whether their work email was confirmed.
    .then(() => db.prepare("ALTER TABLE users ADD COLUMN company TEXT NOT NULL DEFAULT ''").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0").run().catch(() => {}))
    // Company verification: the recruiter's company website (its base domain); the 6-digit code that
    // comes with each confirmation link; and each connection's domain check and review reminder.
    .then(() => db.prepare("ALTER TABLE users ADD COLUMN company_domain TEXT NOT NULL DEFAULT ''").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE email_tokens ADD COLUMN code_hash TEXT NOT NULL DEFAULT ''").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE email_tokens ADD COLUMN tries INTEGER NOT NULL DEFAULT 0").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE employer_links ADD COLUMN domain_check TEXT NOT NULL DEFAULT ''").run().catch(() => {}))
    .then(() => db.prepare("ALTER TABLE employer_links ADD COLUMN reminded_at INTEGER").run().catch(() => {}))
    .catch(async (e) => {
      schemaReady = null;
      // The tables already exist and only the set-up write failed (for example the database's
      // daily write allowance is used up): keep serving, and try the set-up again next time.
      const ok = await db.prepare("SELECT disabled FROM users LIMIT 1").first().then(() => true, () => false);
      if (ok) {
        console.warn("schema check skipped", e?.message);
        return;
      }
      throw e;
    });
  return schemaReady;
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => new Uint8Array((s.match(/../g) || []).map((h) => parseInt(h, 16)));
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const uid = () => hex(crypto.getRandomValues(new Uint8Array(12)));
export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { pw_hash: await pbkdf2(password, salt, PBKDF2_ITERATIONS), pw_salt: hex(salt), pw_iter: PBKDF2_ITERATIONS };
}
// Always does the hashing work, even for unknown users, so timing doesn't reveal which emails exist.
export async function verifyPassword(password, user) {
  const salt = user?.pw_salt ? unhex(user.pw_salt) : new Uint8Array(16);
  const got = await pbkdf2(password, salt, user?.pw_iter || PBKDF2_ITERATIONS);
  return !!user?.pw_hash && safeEqual(got, user.pw_hash);
}

export const normEmail = (s) => String(s || "").trim().toLowerCase();
export const validEmail = (s) => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
export function passwordProblem(password, email) {
  if (typeof password !== "string" || password.length < 10) return "Use at least 10 characters for your password.";
  if (password.length > 200) return "That password is too long.";
  if (email && password.toLowerCase() === email) return "Your password can’t be your email address.";
  if (/^(.)\1+$/.test(password) || /^(password|1234567890|qwertyuiop)/i.test(password)) return "That password is too easy to guess.";
  return "";
}
export const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80);

function cookie(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export const clearCookie = () => cookie("", 0);
export async function createSession(db, userId) {
  const token = randomToken(32),
    t = now();
  await db.batch([
    db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), userId, t, t + SESSION_DAYS * 86400),
    db.prepare("UPDATE users SET last_login = ? WHERE id = ?").bind(t, userId),
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(t),
  ]);
  return cookie(token, SESSION_DAYS * 86400);
}
export function sessionToken(request) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + SESSION_COOKIE + "=([A-Za-z0-9_-]{20,100})"));
  return m ? m[1] : "";
}
export async function getSessionUser(db, request) {
  const token = sessionToken(request);
  if (!token) return null;
  const hash = await sha256Hex(token),
    q = (cols) => db.prepare(`SELECT u.id, u.email, u.name, u.role, u.rev, u.google_sub, ${cols}u.pw_hash IS NOT NULL AS has_password, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`).bind(hash, now()).first();
  // Before the account_type column exists (its set-up write may be pending), everyone is a job seeker.
  const row = await q("u.account_type, u.company, u.company_domain, u.email_verified, ").catch(() => q("u.account_type, u.company, u.email_verified, ")).catch(() => q(""));
  return row || null;
}
export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, accountType: u.account_type === "recruiter" ? "recruiter" : "seeker", company: u.company || "", companyDomain: u.company_domain || "", emailVerified: !!u.email_verified, hasPassword: !!u.has_password, google: !!u.google_sub });
// Personal email services: recruiters sign up with their company's email instead.
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|rocketmail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|zoho|zohomail|yandex|tutanota|tuta|fastmail|hey|qq|163|126|rediffmail|inbox|hushmail|mailfence|duck|yopmail|mailinator|guerrillamail|10minutemail|tempmail|sharklasers)\.[a-z.]+$/i;
// A web address's base domain: careers.acme.com → acme.com; www.acme.co.uk → acme.co.uk.
export function baseDomain(hostOrUrl) {
  let host = String(hostOrUrl || "").trim().toLowerCase();
  try {
    host = new URL(/^https?:\/\//.test(host) ? host : "https://" + host).hostname;
  } catch {
    return "";
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return "";
  const parts = host.split(".");
  return parts.slice(/\.(co|com|org|net|ac|gov|edu|ltd|plc)\.[a-z]{2}$/.test(host) ? -3 : -2).join(".");
}
export const emailDomain = (email) => baseDomain(String(email).split("@")[1] || "");
export const isWorkEmail = (email) => {
  const domain = String(email).split("@")[1] || "";
  return domain.includes(".") && !FREE_MAIL.test(domain);
};
export const ACCOUNT_TYPES = ["seeker", "recruiter"];
export const isRecruiter = (u) => u?.account_type === "recruiter";

// Counts an attempt in a fixed window and returns false once the limit is passed.
export async function rateOk(db, key, limit, windowSeconds) {
  const t = now();
  const row = await db
    .prepare(
      `INSERT INTO rate (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate.window_start + ?3 <= ?2 THEN 1 ELSE rate.count + 1 END,
         window_start = CASE WHEN rate.window_start + ?3 <= ?2 THEN ?2 ELSE rate.window_start END
       RETURNING count`,
    )
    .bind(key, t, windowSeconds)
    .first();
  if (Math.random() < 0.02) await db.prepare("DELETE FROM rate WHERE window_start < ?").bind(t - 86400).run();
  return (row?.count || 1) <= limit;
}
// Security history shown to each person in their account settings (kept to their latest 60 entries).
export async function logEvent(db, request, userId, type) {
  try {
    await db.prepare("INSERT INTO events (user_id, type, ip, ua, at) VALUES (?, ?, ?, ?, ?)").bind(userId, type, clientIp(request), (request.headers.get("User-Agent") || "").slice(0, 200), now()).run();
    if (Math.random() < 0.1) await db.prepare("DELETE FROM events WHERE user_id = ?1 AND id NOT IN (SELECT id FROM events WHERE user_id = ?1 ORDER BY id DESC LIMIT 60)").bind(userId).run();
  } catch {}
}
export const clientIp = (request) => request.headers.get("CF-Connecting-IP") || "unknown";

// Reads a JSON body with a hard size limit.
export async function readJson(request, maxBytes = 20_000) {
  if (!/^application\/json\b/i.test(request.headers.get("Content-Type") || "")) return { error: fail("json_required", 415) };
  if (Number(request.headers.get("Content-Length") || 0) > maxBytes) return { error: fail("request_too_large", 413) };
  const text = await request.text();
  if (text.length > maxBytes) return { error: fail("request_too_large", 413) };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw 0;
    return { body };
  } catch {
    return { error: fail("invalid_json", 400) };
  }
}
export async function getSetting(db, key, fallback) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : fallback;
}
export function sameOrigin(request) {
  try {
    return new URL(request.headers.get("Origin") || "").host === new URL(request.url).host;
  } catch {
    return false;
  }
}

// The admin team: owners and admins who can sign in. They get feedback, crash and outage emails.
export async function adminEmails(db, exceptId = "") {
  const { results } = await db.prepare("SELECT email FROM users WHERE role IN ('owner', 'admin') AND disabled = 0 AND id != ?").bind(exceptId).all();
  return [...new Set(results.map((r) => r.email))];
}
