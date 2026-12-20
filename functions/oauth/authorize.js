// The "Allow access" screen for connected apps: GET /oauth/authorize shows it (after sign-in),
// POST /oauth/authorize records the person's choice and sends them back to the app.
//
// Safety: the app and redirect address are checked before anything is shown, and a bad one is never
// redirected to; PKCE (S256) is required; the choice is accepted only from this site's own form
// (same origin plus a one-time form token tied to the session); the page can't be framed.
import { ensureSchema, getSessionUser, randomToken, sameOrigin, sha256Hex, logEvent } from "../_lib/core.js";
import { SCOPES, approve, getClient, normScope, origin, redirectAllowed } from "../_lib/oauth.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CSRF_COOKIE = "__Host-lb_oauth";

function page(title, body, { redirectOrigin = "", status = 200, cookie = "" } = {}) {
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    // The form posts here, and the answer redirects to the app, so the app's address is allowed as a form target.
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'${redirectOrigin ? " " + redirectOrigin : ""}; frame-ancestors 'none'; base-uri 'none'`,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    // same-origin (not no-referrer): the browser must send this page's Origin with the form, and nothing to the app.
    "Referrer-Policy": "same-origin",
  };
  if (cookie) headers["Set-Cookie"] = cookie;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · The Looney Bin</title>
<style>
body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6f2;color:#1d2a22;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.card{background:#fff;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.08);max-width:440px;width:100%;padding:26px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:#2f5d46;margin-bottom:14px}.brand img{width:30px;height:30px;border-radius:8px}
h1{font-size:20px;margin:0 0 6px}.sub{color:#5b6a60;margin:0 0 16px}.who{background:#f4f6f2;border-radius:10px;padding:8px 12px;font-size:13.5px;margin-bottom:14px}
label.opt{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid #dfe5dc;border-radius:10px;margin:8px 0;cursor:pointer}label.opt input{margin-top:4px}
.note{font-size:12.5px;color:#5b6a60;margin:14px 0}.err{color:#9b2c1d}
.row{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}button{font:inherit;border-radius:10px;padding:9px 16px;border:1px solid #cfd8cc;background:#fff;cursor:pointer}
button.primary{background:#2f5d46;color:#fff;border-color:#2f5d46}code{background:#f4f6f2;padding:1px 5px;border-radius:5px}
</style></head><body><main class="card"><div class="brand"><img src="/icons/icon-192.png" alt="">The Looney Bin</div>${body}</main></body></html>`,
    { status, headers },
  );
}
const problem = (msg) => page("Can’t connect", `<h1>This app can’t connect</h1><p class="err">${esc(msg)}</p><p class="note">Go back to the app and try connecting again. If it keeps happening, the app may be set up wrong.</p>`, { status: 400 });

// Checks shared by GET and POST. Errors about the app itself are shown here, never sent to its address.
async function check(db, p) {
  const client = await getClient(db, p.get("client_id"));
  if (!client) return { error: problem("Unknown app (client_id).") };
  const redirectUri = p.get("redirect_uri") || (client.redirectUris.length === 1 ? client.redirectUris[0] : "");
  if (!redirectAllowed(client, redirectUri)) return { error: problem("The app’s return address isn’t registered.") };
  const back = (error, description) => {
    const u = new URL(redirectUri);
    u.searchParams.set("error", error);
    if (description) u.searchParams.set("error_description", description);
    if (p.get("state")) u.searchParams.set("state", p.get("state"));
    return Response.redirect(u.href, 302);
  };
  if (p.get("response_type") !== "code") return { error: back("unsupported_response_type", "Only response_type=code is supported.") };
  const challenge = p.get("code_challenge") || "";
  if (p.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return { error: back("invalid_request", "PKCE with code_challenge_method=S256 is required.") };
  return { client, redirectUri, challenge, scope: normScope(p.get("scope")), state: p.get("state") || "", back };
}

export async function onRequestGet({ request, env }) {
  if (!env.DB?.prepare) return problem("Accounts aren’t set up on this site.");
  await ensureSchema(env.DB);
  const url = new URL(request.url),
    p = url.searchParams,
    c = await check(env.DB, p);
  if (c.error) return c.error;
  const user = await getSessionUser(env.DB, request);
  if (!user) return Response.redirect(origin(request) + "/signin?next=" + encodeURIComponent(url.pathname + url.search), 302);
  if (user.account_type === "recruiter") return page("Job seeker accounts only", `<h1>Use a job seeker account</h1><p class="sub">Connected apps work with job seeker accounts. You’re signed in as <b>${esc(user.email)}</b>, a recruiter account.</p>`, { status: 403 });
  const csrf = randomToken(24),
    host = new URL(c.redirectUri).host,
    wantsWrite = c.scope.includes("write"),
    hidden = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"]
      .filter((k) => p.get(k) !== null)
      .map((k) => `<input type="hidden" name="${k}" value="${esc(p.get(k))}">`)
      .join("");
  return page(
    "Allow access",
    `<h1>Allow ${esc(c.client.name)} to use your Looney Bin?</h1>
<p class="sub">It will send you back to <b>${esc(host)}</b> after you choose.</p>
<div class="who">Signed in as <b>${esc(user.email)}</b></div>
<form method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="csrf" value="${csrf}">
<label class="opt"><input type="checkbox" checked disabled><span><b>Read</b><br>${esc(SCOPES.read)}</span></label>
<label class="opt"><input type="checkbox" name="allow_write" value="1"${wantsWrite ? " checked" : ""}><span><b>Make changes</b><br>${esc(SCOPES.write)}. Nothing is ever deleted, and no application is submitted for you.</span></label>
<p class="note">Only allow apps you trust: your resumes include personal details. You can remove this connection any time in Account settings › Connected apps.</p>
<div class="row"><button name="decision" value="deny">Cancel</button><button class="primary" name="decision" value="allow">Allow</button></div></form>`,
    { redirectOrigin: new URL(c.redirectUri).origin, cookie: `${CSRF_COOKIE}=${await sha256Hex(csrf + user.token_hash)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=900` },
  );
}

export async function onRequestPost({ request, env }) {
  if (!env.DB?.prepare) return problem("Accounts aren’t set up on this site.");
  await ensureSchema(env.DB);
  if (!sameOrigin(request)) return problem("This request didn’t come from The Looney Bin’s own page.");
  if (Number(request.headers.get("Content-Length") || 0) > 8000) return problem("Request too large.");
  const p = new URLSearchParams(await request.text()),
    c = await check(env.DB, p);
  if (c.error) return c.error;
  const user = await getSessionUser(env.DB, request);
  if (!user) return problem("You were signed out. Connect again from the app.");
  if (user.account_type === "recruiter") return problem("Connected apps work with job seeker accounts.");
  const cookie = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE}=([a-f0-9]{64})`))?.[1],
    csrf = p.get("csrf") || "";
  if (!cookie || !csrf || cookie !== (await sha256Hex(csrf + user.token_hash))) return problem("This page expired. Connect again from the app.");
  const clear = `${CSRF_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
  let res;
  if (p.get("decision") !== "allow") res = c.back("access_denied", "You chose not to connect.");
  else {
    const scope = p.get("allow_write") === "1" ? "read write" : "read",
      code = await approve(env.DB, { user, client: c.client, redirectUri: c.redirectUri, challenge: c.challenge, scope }),
      u = new URL(c.redirectUri);
    u.searchParams.set("code", code);
    if (c.state) u.searchParams.set("state", c.state);
    u.searchParams.set("iss", origin(request));
    await logEvent(env.DB, request, user.id, "app_connected");
    res = Response.redirect(u.href, 302);
  }
  res = new Response(null, res);
  res.headers.append("Set-Cookie", clear);
  res.headers.set("Cache-Control", "no-store");
  return res;
}
