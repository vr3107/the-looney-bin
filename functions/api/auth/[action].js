// Account endpoints: /api/auth/{config,me,signup,signin,google,signout,password,delete}
import { json, fail, readJson, now, uid, sha256Hex, hashPassword, verifyPassword, normEmail, validEmail, passwordProblem, cleanName, createSession, clearCookie, sessionToken, publicUser, rateOk, clientIp, getSetting, logEvent, randomToken, isWorkEmail, baseDomain, emailDomain } from "../../_lib/core.js";
import { queueEmail } from "../../_lib/mail.js";

// Recruiters: company name and a work email at that company, confirmed by a one-time link.
const VERIFY_HOURS = 48;
// Each email has a link and a 6-digit code (5 tries); sending again replaces both.
const codeHash = (userId, code) => sha256Hex(`code|${userId}|${code}`);
async function sendVerification(db, env, request, user) {
  const token = randomToken(32),
    code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0"),
    t = now();
  await db.batch([
    db.prepare("DELETE FROM email_tokens WHERE user_id = ? OR expires_at < ?").bind(user.id, t),
    db.prepare("INSERT INTO email_tokens (token_hash, user_id, email, expires_at, code_hash) VALUES (?, ?, ?, ?, ?)").bind(await sha256Hex(token), user.id, user.email, t + VERIFY_HOURS * 3600, await codeHash(user.id, code)),
  ]);
  await queueEmail(db, env, "verify", user.email, { link: `${new URL(request.url).origin}/api/auth/verify?token=${token}`, code, name: user.name, company: user.company || "", hours: VERIFY_HOURS });
}
// Recruiters: company name, company website, and a work email on that website's domain.
function recruiterProblem(email, company, website) {
  if (!company || company.length < 2) return { error: fail("company_required") };
  const domain = baseDomain(website);
  if (!domain) return { error: fail("website_required") };
  if (!isWorkEmail(email)) return { error: fail("work_email_required") };
  if (emailDomain(email) !== domain) return { error: fail("domain_mismatch", 400, { domain }) };
  return { domain };
}

const normInvite = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
async function signupMode(db) {
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
  return n === 0 ? "first" : await getSetting(db, "signup_mode", "invite");
}
// Checks an invite without using it up; returns its hash when valid.
async function checkInvite(db, code) {
  const norm = normInvite(code);
  if (norm.length < 8) return "";
  const hash = await sha256Hex(norm),
    row = await db.prepare("SELECT account_type FROM invites WHERE code_hash = ? AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)").bind(hash, now()).first();
  return row ? { hash, type: row.account_type || "" } : "";
}
async function useInvite(db, hash) {
  const r = await db.prepare("UPDATE invites SET uses = uses + 1 WHERE code_hash = ? AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)").bind(hash, now()).run();
  return r.meta.changes === 1;
}
async function gate(db, mode, invite) {
  if (mode === "closed") return { error: fail("signup_closed", 403) };
  if (mode !== "invite") return {};
  const found = await checkInvite(db, invite);
  return found ? { hash: found.hash, inviteType: found.type } : { error: fail("invite_invalid", 403) };
}
// The account type: an invite made for a type decides it; otherwise the person's choice. The
// first account (the site owner) is a job seeker account with admin rights.
const accountTypeFor = (mode, g, asked) => (mode === "first" ? "seeker" : ["seeker", "recruiter"].includes(g.inviteType) ? g.inviteType : asked === "recruiter" ? "recruiter" : "seeker");
async function signedIn(db, user, status = 200) {
  return json({ user: publicUser({ ...user, has_password: !!user.pw_hash || !!user.has_password }) }, status, { "Set-Cookie": await createSession(db, user.id) });
}

async function signup({ request, env }) {
  const db = env.DB;
  if (!(await rateOk(db, "signup:" + clientIp(request), 10, 3600))) return fail("rate_limited", 429);
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  const email = normEmail(body.email),
    name = cleanName(body.name),
    problem = passwordProblem(body.password, email);
  if (!validEmail(email)) return fail("email_invalid");
  if (!name) return fail("name_required");
  if (problem) return fail("password_weak", 400, { message: problem });
  const mode = await signupMode(db),
    g = await gate(db, mode, body.invite);
  if (g.error) return g.error;
  if (await db.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first()) return fail("email_taken", 409);
  const type = accountTypeFor(mode, g, body.accountType),
    company = type === "recruiter" ? cleanName(body.company) : "";
  let domain = "";
  if (type === "recruiter") {
    const check = recruiterProblem(email, company, body.website);
    if (check.error) return check.error;
    domain = check.domain;
  }
  if (g.hash && !(await useInvite(db, g.hash))) return fail("invite_invalid", 403);
  const user = { id: uid(), email, name, company, company_domain: domain, role: mode === "first" ? "owner" : "user", account_type: type, ...(await hashPassword(body.password)) };
  try {
    await db.prepare("INSERT INTO users (id, email, name, pw_hash, pw_salt, pw_iter, role, account_type, company, company_domain, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(user.id, email, name, user.pw_hash, user.pw_salt, user.pw_iter, user.role, user.account_type, company, domain, now()).run();
  } catch {
    return fail("email_taken", 409);
  }
  await logEvent(db, request, user.id, "account_created");
  if (type === "recruiter") await sendVerification(db, env, request, user);
  return signedIn(db, user, 201);
}

async function signin({ request, env }) {
  const db = env.DB,
    { body, error } = await readJson(request, 4000);
  if (error) return error;
  const email = normEmail(body.email),
    password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
  if (!(await rateOk(db, "signin-ip:" + clientIp(request), 30, 600)) || !(await rateOk(db, "signin:" + email.slice(0, 254), 8, 600))) return fail("rate_limited", 429);
  const user = validEmail(email) ? await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first() : null;
  if (!(await verifyPassword(password, user))) {
    if (user) await logEvent(db, request, user.id, "signin_failed");
    return fail("credentials_invalid", 401);
  }
  if (user.disabled) return fail("account_suspended", 403);
  await logEvent(db, request, user.id, "signin");
  return signedIn(db, user);
}

let googleKeys = { at: 0, keys: [] };
export async function verifyGoogle(credential, clientId) {
  const [h, p, s] = String(credential || "").split(".");
  if (!h || !p || !s) return null;
  const dec = (x) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
    header = JSON.parse(new TextDecoder().decode(dec(h))),
    claims = JSON.parse(new TextDecoder().decode(dec(p)));
  if (header.alg !== "RS256") return null;
  if (Date.now() - googleKeys.at > 3600_000) googleKeys = { at: Date.now(), keys: (await (await fetch("https://www.googleapis.com/oauth2/v3/certs")).json()).keys || [] };
  const jwk = googleKeys.keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]),
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, dec(s), new TextEncoder().encode(h + "." + p));
  if (!ok || claims.aud !== clientId || !["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) || !(claims.exp > now()) || claims.email_verified !== true || !claims.sub) return null;
  return claims;
}
async function google({ request, env }) {
  const db = env.DB;
  if (!env.GOOGLE_CLIENT_ID) return fail("google_not_configured", 503);
  if (!(await rateOk(db, "google:" + clientIp(request), 30, 600))) return fail("rate_limited", 429);
  const { body, error } = await readJson(request, 8000);
  if (error) return error;
  let claims = null;
  try {
    claims = await verifyGoogle(body.credential, env.GOOGLE_CLIENT_ID);
  } catch {}
  if (!claims) return fail("google_invalid", 401);
  const email = normEmail(claims.email);
  let user = await db.prepare("SELECT * FROM users WHERE google_sub = ?").bind(claims.sub).first();
  if (!user) {
    user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
    if (user) await db.prepare("UPDATE users SET google_sub = ? WHERE id = ?").bind(claims.sub, user.id).run();
  }
  if (!user) {
    const mode = await signupMode(db),
      g = await gate(db, mode, body.invite);
    if (g.error) return g.error;
    const type = accountTypeFor(mode, g, body.accountType),
      company = type === "recruiter" ? cleanName(body.company) : "";
    let domain = "";
    if (type === "recruiter") {
      const check = recruiterProblem(email, company, body.website);
      if (check.error) return check.error;
      domain = check.domain;
    }
    if (g.hash && !(await useInvite(db, g.hash))) return fail("invite_invalid", 403);
    // Google has already confirmed this email address.
    user = { id: uid(), email, name: cleanName(claims.name) || email.split("@")[0], role: mode === "first" ? "owner" : "user", account_type: type, company, company_domain: domain, email_verified: type === "recruiter" ? 1 : 0 };
    await db.prepare("INSERT INTO users (id, email, name, google_sub, role, account_type, company, company_domain, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(user.id, email, user.name, claims.sub, user.role, user.account_type, company, domain, user.email_verified, now()).run();
    await logEvent(db, request, user.id, "account_created");
  }
  if (user.disabled) return fail("account_suspended", 403);
  await logEvent(db, request, user.id, "signin_google");
  return signedIn(db, user);
}

async function signout({ request, env }) {
  const token = sessionToken(request);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
}

async function password({ request, env, data }) {
  const db = env.DB,
    { body, error } = await readJson(request, 4000);
  if (error) return error;
  if (!(await rateOk(db, "pw:" + data.user.id, 8, 600))) return fail("rate_limited", 429);
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(data.user.id).first();
  if (user.pw_hash && !(await verifyPassword(String(body.current || "").slice(0, 200), user))) return fail("credentials_invalid", 401);
  const problem = passwordProblem(body.next, user.email);
  if (problem) return fail("password_weak", 400, { message: problem });
  const h = await hashPassword(body.next);
  // Changing the password signs out every other device.
  await db.batch([db.prepare("UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ? WHERE id = ?").bind(h.pw_hash, h.pw_salt, h.pw_iter, user.id), db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(user.id, data.user.token_hash),
    // A new password also ends every connected app's access; they can be connected again.
    db.prepare("DELETE FROM oauth_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?)").bind(user.id),
  ]);
  await logEvent(db, request, user.id, "password_changed");
  return json({ ok: true });
}

// Sign out every device except the one making the request.
async function signoutOthers({ request, env, data }) {
  const r = await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").bind(data.user.id, data.user.token_hash).run();
  await logEvent(env.DB, request, data.user.id, "signed_out_other_devices");
  return json({ ok: true, removed: r.meta.changes });
}

// The 6-digit code from the email, typed into the recruiter workspace.
async function verifyCode({ request, env, data }) {
  const db = env.DB,
    u = data.user,
    { body, error } = await readJson(request, 1000);
  if (error) return error;
  if (u.account_type !== "recruiter" || u.email_verified) return json({ ok: true, verified: !!u.email_verified });
  if (!(await rateOk(db, "verify-code:" + u.id, 20, 3600))) return fail("rate_limited", 429);
  const code = String(body.code || "").replace(/\D/g, ""),
    row = await db.prepare("SELECT token_hash, email, code_hash, tries, expires_at FROM email_tokens WHERE user_id = ?").bind(u.id).first();
  if (!row || row.expires_at < now() || !row.code_hash) return fail("code_expired");
  if (code.length !== 6 || (await codeHash(u.id, code)) !== row.code_hash) {
    // Five wrong tries use the code up; a new email is needed.
    if (row.tries + 1 >= 5) await db.prepare("DELETE FROM email_tokens WHERE token_hash = ?").bind(row.token_hash).run();
    else await db.prepare("UPDATE email_tokens SET tries = tries + 1 WHERE token_hash = ?").bind(row.token_hash).run();
    return fail(row.tries + 1 >= 5 ? "code_expired" : "code_wrong", 400, { left: Math.max(0, 4 - row.tries) });
  }
  const r = await db.prepare("UPDATE users SET email_verified = 1 WHERE id = ? AND email = ?").bind(u.id, row.email).run();
  await db.prepare("DELETE FROM email_tokens WHERE user_id = ?").bind(u.id).run();
  if (!r.meta.changes) return fail("code_expired");
  await logEvent(db, request, u.id, "email_verified");
  return json({ ok: true, verified: true });
}

async function verifyResend({ request, env, data }) {
  const db = env.DB,
    u = data.user;
  if (u.account_type !== "recruiter") return fail("not_needed");
  if (u.email_verified) return json({ ok: true, verified: true });
  if (!(await rateOk(db, "verify-resend:" + u.id, 5, 86400))) return fail("rate_limited", 429);
  await sendVerification(db, env, request, u);
  return json({ ok: true });
}

async function profile({ request, env, data }) {
  const { body, error } = await readJson(request, 2000);
  if (error) return error;
  const name = cleanName(body.name);
  if (!name) return fail("name_required");
  await env.DB.prepare("UPDATE users SET name = ? WHERE id = ?").bind(name, data.user.id).run();
  return json({ ok: true, name });
}

async function remove({ request, env, data }) {
  const db = env.DB,
    { body, error } = await readJson(request, 4000);
  if (error) return error;
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(data.user.id).first();
  if (body.confirm !== "DELETE") return fail("confirm_required");
  if (user.pw_hash && !(await verifyPassword(String(body.password || "").slice(0, 200), user))) return fail("credentials_invalid", 401);
  if (user.role === "owner" && (await db.prepare("SELECT COUNT(*) AS n FROM users").first()).n > 1) return fail("owner_cannot_delete", 409);
  await db.batch(
    [
      // Connected apps: their tokens and codes, then the connections.
      db.prepare("DELETE FROM oauth_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?)").bind(user.id),
      db.prepare("DELETE FROM oauth_codes WHERE grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?)").bind(user.id),
      // Job alerts and what they found.
      db.prepare("DELETE FROM alert_seen WHERE alert_id IN (SELECT id FROM job_alerts WHERE user_id = ?)").bind(user.id),
      // AI v2: tasks and their steps, private cached profiles and embeddings; usage rows lose the user id.
      db.prepare("DELETE FROM ai_task_steps WHERE task_id IN (SELECT id FROM ai_tasks WHERE user_id = ?)").bind(user.id),
      db.prepare("DELETE FROM ai_cache WHERE owner = ?").bind(user.id),
      db.prepare("DELETE FROM ai_embeddings WHERE owner = ?").bind(user.id),
      db.prepare("UPDATE ai_usage SET user_id = NULL WHERE user_id = ?").bind(user.id),
    ]
      .concat(["docs", "files", "sessions", "usage", "events", "oauth_grants", "job_alerts", "push_subs", "alert_prefs", "alert_recap", "easy_apply_log", "email_tokens", "password_resets", "feedback", "ai_tasks", "ai_feedback"].map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user.id)))
      // Company connections this person added stop working with the account.
      .concat(db.prepare("DELETE FROM employer_links WHERE owner_id = ?").bind(user.id))
      .concat(db.prepare("DELETE FROM users WHERE id = ?").bind(user.id)),
  );
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
}

// Forgot password, for job seekers and recruiters alike. The answer is the same whether or not the
// email has an account, so the form can't be used to find out who has one.
const RESET_MINUTES = 60;
const resetCodeHash = (userId, code) => sha256Hex(`reset|${userId}|${code}`);
async function forgot({ request, env }) {
  const db = env.DB,
    { body, error } = await readJson(request, 1000);
  if (error) return error;
  const email = normEmail(body.email);
  if (!validEmail(email)) return fail("email_invalid");
  if (!(await rateOk(db, "forgot-ip:" + clientIp(request), 10, 3600)) || !(await rateOk(db, "forgot:" + email.slice(0, 254), 3, 3600))) return fail("rate_limited", 429);
  const user = await db.prepare("SELECT id, email, name, disabled, account_type FROM users WHERE email = ?").bind(email).first().catch(() => null);
  if (user && !user.disabled) {
    const token = randomToken(32),
      code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0"),
      t = now(),
      as = user.account_type === "recruiter" ? "&as=recruiter" : "";
    await db.batch([
      db.prepare("DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?").bind(user.id, t),
      db.prepare("INSERT INTO password_resets (token_hash, user_id, email, code_hash, expires_at) VALUES (?, ?, ?, ?, ?)").bind(await sha256Hex(token), user.id, user.email, await resetCodeHash(user.id, code), t + RESET_MINUTES * 60),
    ]);
    // The token rides in the #fragment, so it never reaches server logs or another site's Referer.
    await queueEmail(db, env, "reset", user.email, { link: `${new URL(request.url).origin}/reset?email=${encodeURIComponent(user.email)}${as}#token=${token}`, code, name: user.name, minutes: RESET_MINUTES, recruiter: user.account_type === "recruiter" });
    await logEvent(db, request, user.id, "password_reset_requested");
  }
  return json({ ok: true, minutes: RESET_MINUTES });
}
// Set a new password with the emailed link (token) or code (email + code). Ends every session and
// every connected app's access, and emails a notice.
async function reset({ request, env }) {
  const db = env.DB,
    { body, error } = await readJson(request, 2000);
  if (error) return error;
  if (!(await rateOk(db, "reset-ip:" + clientIp(request), 20, 3600))) return fail("rate_limited", 429);
  const t = now(),
    token = typeof body.token === "string" ? body.token : "";
  let row = null;
  if (token) {
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) return fail("reset_expired");
    row = await db.prepare("SELECT * FROM password_resets WHERE token_hash = ?").bind(await sha256Hex(token)).first();
  } else {
    const email = normEmail(body.email),
      code = String(body.code || "").replace(/\D/g, "");
    if (!validEmail(email) || code.length !== 6) return fail("code_wrong", 400, { left: null });
    row = await db.prepare("SELECT * FROM password_resets WHERE email = ? AND expires_at > ?").bind(email, t).first();
    if (row && (await resetCodeHash(row.user_id, code)) !== row.code_hash) {
      // Five wrong codes use this reset up; ask for a new email.
      if (row.tries + 1 >= 5) await db.prepare("DELETE FROM password_resets WHERE token_hash = ?").bind(row.token_hash).run();
      else await db.prepare("UPDATE password_resets SET tries = tries + 1 WHERE token_hash = ?").bind(row.token_hash).run();
      return fail(row.tries + 1 >= 5 ? "reset_expired" : "code_wrong", 400, { left: Math.max(0, 4 - row.tries) });
    }
  }
  if (!row || row.expires_at < t) return fail("reset_expired");
  const user = await db.prepare("SELECT * FROM users WHERE id = ? AND email = ? AND disabled = 0").bind(row.user_id, row.email).first();
  if (!user) return fail("reset_expired");
  const problem = passwordProblem(body.password, user.email);
  if (problem) return fail("password_weak", 400, { message: problem });
  const h = await hashPassword(body.password);
  // Single use: the row is deleted in the same batch that sets the password.
  const [del] = await db.batch([
    db.prepare("DELETE FROM password_resets WHERE token_hash = ?").bind(row.token_hash),
    db.prepare("UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ? WHERE id = ?").bind(h.pw_hash, h.pw_salt, h.pw_iter, user.id),
    db.prepare("DELETE FROM password_resets WHERE user_id = ?").bind(user.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    db.prepare("DELETE FROM oauth_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE user_id = ?)").bind(user.id),
  ]);
  if (!del.meta.changes) return fail("reset_expired");
  // Reaching the email inbox proves the address, for recruiters too.
  if (user.account_type === "recruiter" && !user.email_verified) await db.prepare("UPDATE users SET email_verified = 1 WHERE id = ? AND email = ?").bind(user.id, row.email).run().catch(() => {});
  await logEvent(db, request, user.id, "password_reset");
  await queueEmail(db, env, "reset_done", user.email, { name: user.name, recruiter: user.account_type === "recruiter" });
  return json({ ok: true, accountType: user.account_type || "seeker" });
}

export async function onRequestGet({ params, env, data, request }) {
  if (params.action === "config") {
    const mode = await signupMode(env.DB);
    return json({ signup: mode === "first" ? "open" : mode, firstAccount: mode === "first", googleClientId: env.GOOGLE_CLIENT_ID || "" });
  }
  if (params.action === "security") {
    if (!data.user) return fail("sign_in_required", 401);
    const db = env.DB,
      [sessions, events] = await db.batch([db.prepare("SELECT token_hash, created_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 30").bind(data.user.id, now()), db.prepare("SELECT type, ip, ua, at FROM events WHERE user_id = ? ORDER BY id DESC LIMIT 25").bind(data.user.id)]);
    return json({ sessions: sessions.results.map((s) => ({ created_at: s.created_at, current: s.token_hash === data.user.token_hash })), events: events.results });
  }
  if (params.action === "me") return json(data.user ? { user: publicUser(data.user), rev: data.user.rev } : { user: null });
  // The link in the verification email. Single use; works whether or not this browser is signed in.
  if (params.action === "verify") {
    const token = new URL(request.url).searchParams.get("token") || "",
      t = now(),
      row = /^[A-Za-z0-9_-]{40,50}$/.test(token) && (await env.DB.prepare("DELETE FROM email_tokens WHERE token_hash = ? RETURNING user_id, email, expires_at").bind(await sha256Hex(token)).first());
    const to = (q) => new Response(null, { status: 302, headers: { Location: "/recruiter?" + q, "Cache-Control": "no-store" } });
    if (!row || row.expires_at < t) return to("verify=expired");
    // Only if the account still has the address the link was sent to.
    const r = await env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ? AND email = ?").bind(row.user_id, row.email).run();
    if (r.meta.changes) {
      await env.DB.prepare("DELETE FROM email_tokens WHERE user_id = ?").bind(row.user_id).run();
      await logEvent(env.DB, request, row.user_id, "email_verified");
    }
    return to(r.meta.changes ? "verified=1" : "verify=expired");
  }
  return fail("not_found", 404);
}
export async function onRequestPost(context) {
  const handler = { signup, signin, google, signout, password, profile, delete: remove, "signout-others": signoutOthers, "verify-resend": verifyResend, "verify-code": verifyCode, forgot, reset }[context.params.action];
  return handler ? handler(context) : fail("not_found", 404);
}
