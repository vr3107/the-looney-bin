// Sign-in for connected apps (Claude, Meta Muse and other MCP clients): OAuth 2.1 with PKCE.
//
// - Apps register themselves (RFC 7591), or use the address of a client metadata document as
//   their client ID (OAuth Client ID Metadata Documents). Nothing is set up by hand.
// - The person signs in to The Looney Bin as usual and approves access on a consent screen:
//   read-only, or read plus changes (saving jobs, statuses, tailored resumes).
// - Codes are single-use and expire in 10 minutes; PKCE (S256) is required.
// - Access tokens last 1 hour; refresh tokens last 60 days and are replaced on every use. A refresh
//   token used twice means it leaked, so the whole connection is revoked.
// - Only SHA-256 hashes of codes, client secrets and tokens are stored.
// - Each connection can be removed in Account settings › Connected apps, which ends its tokens at once.
import { now, randomToken, sha256Hex, uid } from "./core.js";
import { isPublicUrl, fetchChecked, readCapped } from "./net.js";

export const SCOPES = { read: "Read your resumes, saved jobs, applications and job alert matches", write: "Save jobs, update application statuses, and save tailored resumes" };
export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 60 * 86400;
const CODE_TTL = 600;

export const origin = (request) => new URL(request.url).origin;
export function cors(response) {
  const r = new Response(response.body, response);
  r.headers.set("Access-Control-Allow-Origin", "*");
  r.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version");
  r.headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  r.headers.set("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");
  r.headers.set("X-Content-Type-Options", "nosniff");
  r.headers.set("Cache-Control", "no-store");
  return r;
}
export const oauthError = (error, description, status = 400) => cors(Response.json({ error, error_description: description }, { status }));

// A redirect address an app may use: https anywhere, or http only to this computer (native apps).
export function okRedirect(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password || value.length > 500) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
}
const cleanText = (s, n) => String(s || "").replace(/[\u0000-\u001f<>"'`]/g, "").trim().slice(0, n);

// Dynamic registration: POST /oauth/register.
export async function registerClient(db, body) {
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 5 || !uris.every(okRedirect)) return { error: "invalid_redirect_uri", description: "Give 1–5 redirect addresses: https, or http to localhost." };
  const method = body.token_endpoint_auth_method || "none";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(method)) return { error: "invalid_client_metadata", description: "Unsupported token_endpoint_auth_method." };
  const grants = body.grant_types || ["authorization_code", "refresh_token"];
  if (!Array.isArray(grants) || grants.some((g) => !["authorization_code", "refresh_token"].includes(g))) return { error: "invalid_client_metadata", description: "Only authorization_code and refresh_token are supported." };
  const client_id = "lb_" + randomToken(18),
    secret = method === "none" ? null : randomToken(32),
    name = cleanText(body.client_name, 80) || "An app";
  await db.prepare("INSERT INTO oauth_clients (client_id, name, redirect_uris, secret_hash, created_at) VALUES (?, ?, ?, ?, ?)").bind(client_id, name, JSON.stringify(uris), secret ? await sha256Hex(secret) : null, now()).run();
  return {
    client: {
      client_id,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: now(),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: method,
    },
  };
}

// A client by ID. An https client ID is the address of the app's metadata document, which is
// fetched (public addresses only) and kept for a day.
export async function getClient(db, clientId) {
  clientId = String(clientId || "");
  if (!clientId || clientId.length > 300) return null;
  let row = await db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").bind(clientId).first();
  if (/^https:\/\//.test(clientId) && (!row || now() - (row.fetched_at || 0) > 86400)) {
    const fresh = await fetchClientDocument(clientId).catch(() => null);
    if (fresh) {
      await db
        .prepare("INSERT INTO oauth_clients (client_id, name, redirect_uris, created_at, fetched_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(client_id) DO UPDATE SET name = ?2, redirect_uris = ?3, fetched_at = ?4")
        .bind(clientId, fresh.name, JSON.stringify(fresh.redirect_uris), now())
        .run();
      row = { client_id: clientId, name: fresh.name, redirect_uris: JSON.stringify(fresh.redirect_uris), secret_hash: null };
    }
  }
  if (!row) return null;
  let uris = [];
  try {
    uris = JSON.parse(row.redirect_uris);
  } catch {}
  return { id: row.client_id, name: row.name || "An app", redirectUris: uris, secretHash: row.secret_hash || null };
}
async function fetchClientDocument(clientId) {
  const u = new URL(clientId);
  if (u.protocol !== "https:" || !isPublicUrl(u) || u.hash) return null;
  const { r } = await fetchChecked(u, "application/json", 5000);
  if (!r.ok) return null;
  const doc = JSON.parse(await readCapped(r, 20_000));
  if (doc.client_id !== clientId) return null;
  const uris = (doc.redirect_uris || []).map(String).filter(okRedirect).slice(0, 5);
  if (!uris.length) return null;
  if (doc.token_endpoint_auth_method && doc.token_endpoint_auth_method !== "none") return null; // public clients only
  return { name: cleanText(doc.client_name, 80) || u.hostname, redirect_uris: uris };
}

// The exact redirect address must be registered. For http://localhost apps the port may differ (RFC 8252).
export function redirectAllowed(client, uri) {
  if (!okRedirect(uri)) return false;
  return client.redirectUris.some((r) => {
    if (r === uri) return true;
    try {
      const a = new URL(r),
        b = new URL(uri);
      return a.protocol === "http:" && b.protocol === "http:" && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
    } catch {
      return false;
    }
  });
}

export function normScope(scope) {
  const want = new Set(String(scope || "read write").split(/\s+/).filter((s) => s in SCOPES));
  if (!want.size) want.add("read");
  if (want.has("write")) want.add("read");
  return ["read", "write"].filter((s) => want.has(s)).join(" ");
}

// After the person approves: one connection per person and app (approving again updates it).
export async function approve(db, { user, client, redirectUri, challenge, scope }) {
  const t = now(),
    host = new URL(redirectUri).host,
    existing = await db.prepare("SELECT id FROM oauth_grants WHERE user_id = ? AND client_id = ?").bind(user.id, client.id).first(),
    grantId = existing?.id || uid(),
    code = randomToken(32);
  await db.batch([
    existing
      ? db.prepare("UPDATE oauth_grants SET scope = ?, client_name = ?, redirect_host = ? WHERE id = ?").bind(scope, client.name, host, grantId)
      : db.prepare("INSERT INTO oauth_grants (id, user_id, client_id, client_name, redirect_host, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(grantId, user.id, client.id, client.name, host, scope, t),
    db.prepare("INSERT INTO oauth_codes (code_hash, grant_id, client_id, redirect_uri, challenge, scope, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(await sha256Hex(code), grantId, client.id, redirectUri, challenge, scope, t + CODE_TTL),
    db.prepare("DELETE FROM oauth_codes WHERE expires_at < ?").bind(t),
  ]);
  return code;
}

async function s256(verifier) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function issueTokens(db, grantId, scope) {
  const access = "lba_" + randomToken(32),
    refresh = "lbr_" + randomToken(32),
    t = now();
  await db.batch([
    db.prepare("INSERT INTO oauth_tokens (token_hash, kind, grant_id, scope, expires_at) VALUES (?, 'access', ?, ?, ?)").bind(await sha256Hex(access), grantId, scope, t + ACCESS_TTL),
    db.prepare("INSERT INTO oauth_tokens (token_hash, kind, grant_id, scope, expires_at) VALUES (?, 'refresh', ?, ?, ?)").bind(await sha256Hex(refresh), grantId, scope, t + REFRESH_TTL),
    db.prepare("DELETE FROM oauth_tokens WHERE expires_at < ?").bind(t - 86400),
  ]);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token: refresh, scope };
}
export async function revokeGrant(db, grantId) {
  await db.batch([db.prepare("DELETE FROM oauth_tokens WHERE grant_id = ?").bind(grantId), db.prepare("DELETE FROM oauth_codes WHERE grant_id = ?").bind(grantId), db.prepare("DELETE FROM oauth_grants WHERE id = ?").bind(grantId)]);
}

// A confidential client must prove its secret; a public client must not claim one it doesn't have.
async function clientAuthenticated(client, request, form) {
  let id = form.get("client_id"),
    secret = form.get("client_secret");
  const basic = (request.headers.get("Authorization") || "").match(/^Basic\s+(.+)$/i);
  if (basic) {
    try {
      const [i, s] = atob(basic[1]).split(":").map(decodeURIComponent);
      id = i;
      secret = s;
    } catch {
      return false;
    }
  }
  if (id && id !== client.id) return false;
  if (!client.secretHash) return true;
  return !!secret && (await sha256Hex(secret)) === client.secretHash;
}

// POST /oauth/token
export async function tokenExchange(db, request, form) {
  const grantType = form.get("grant_type"),
    clientId = form.get("client_id") || (() => {
      try {
        return atob((request.headers.get("Authorization") || "").replace(/^Basic\s+/i, "")).split(":")[0];
      } catch {
        return "";
      }
    })(),
    client = await getClient(db, decodeURIComponent(clientId || ""));
  if (!client || !(await clientAuthenticated(client, request, form))) return { error: "invalid_client", description: "Unknown app or wrong client credentials.", status: 401 };
  const t = now();
  if (grantType === "authorization_code") {
    const code = form.get("code") || "",
      row = await db.prepare("DELETE FROM oauth_codes WHERE code_hash = ? RETURNING *").bind(await sha256Hex(code)).first();
    if (!row || row.expires_at < t || row.client_id !== client.id) return { error: "invalid_grant", description: "This sign-in code is invalid, used, or expired." };
    if (row.redirect_uri !== form.get("redirect_uri")) return { error: "invalid_grant", description: "redirect_uri doesn’t match." };
    const verifier = form.get("code_verifier") || "";
    if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier) || (await s256(verifier)) !== row.challenge) return { error: "invalid_grant", description: "PKCE check failed." };
    const grant = await db.prepare("SELECT g.id FROM oauth_grants g JOIN users u ON u.id = g.user_id WHERE g.id = ? AND u.disabled = 0").bind(row.grant_id).first();
    if (!grant) return { error: "invalid_grant", description: "This connection was removed." };
    return { tokens: await issueTokens(db, row.grant_id, row.scope) };
  }
  if (grantType === "refresh_token") {
    const hash = await sha256Hex(form.get("refresh_token") || ""),
      row = await db.prepare("UPDATE oauth_tokens SET used = used + 1 WHERE token_hash = ? AND kind = 'refresh' RETURNING *").bind(hash).first();
    if (!row) return { error: "invalid_grant", description: "Unknown refresh token." };
    const grant = await db.prepare("SELECT g.id, g.client_id, g.scope FROM oauth_grants g JOIN users u ON u.id = g.user_id WHERE g.id = ? AND u.disabled = 0").bind(row.grant_id).first();
    if (!grant || grant.client_id !== client.id) return { error: "invalid_grant", description: "This connection was removed." };
    if (row.used > 1) {
      // A refresh token is good for one use. Seeing it again means someone else has a copy.
      await revokeGrant(db, row.grant_id);
      return { error: "invalid_grant", description: "Refresh token reused; the connection was ended for safety. Connect again." };
    }
    if (row.expires_at < t) return { error: "invalid_grant", description: "Refresh token expired. Connect again." };
    // Scope can only narrow: the connection's current scope, or less if asked.
    const asked = form.get("scope") ? normScope(form.get("scope")) : grant.scope,
      scope = asked.split(" ").filter((s) => grant.scope.split(" ").includes(s)).join(" ") || "read";
    // The used token stays on record (marked used) until it expires, so a replay is recognized.
    return { tokens: await issueTokens(db, row.grant_id, scope) };
  }
  return { error: "unsupported_grant_type", description: "Use authorization_code or refresh_token." };
}

// The person and access behind a Bearer token, or null.
export async function bearerUser(db, request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(lba_[A-Za-z0-9_-]{40,60})$/);
  if (!m) return null;
  const t = now(),
    row = await db
      .prepare(
        "SELECT t.scope, t.grant_id, g.client_name, g.last_used, u.id, u.email, u.name, u.role, u.account_type FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id JOIN users u ON u.id = g.user_id WHERE t.token_hash = ? AND t.kind = 'access' AND t.expires_at > ? AND u.disabled = 0",
      )
      .bind(await sha256Hex(m[1]), t)
      .first();
  if (!row) return null;
  // "Last used" shown in Connected apps; written at most once an hour.
  if (!row.last_used || t - row.last_used > 3600) await db.prepare("UPDATE oauth_grants SET last_used = ? WHERE id = ?").bind(t, row.grant_id).run().catch(() => {});
  return { id: row.id, email: row.email, name: row.name, role: row.role, account_type: row.account_type || "seeker", scope: row.scope.split(" "), grantId: row.grant_id, app: row.client_name };
}

export function authServerMetadata(base) {
  return {
    issuer: base,
    authorization_endpoint: base + "/oauth/authorize",
    token_endpoint: base + "/oauth/token",
    registration_endpoint: base + "/oauth/register",
    revocation_endpoint: base + "/oauth/revoke",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: Object.keys(SCOPES),
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: base + "/docs/MCP.md",
  };
}
export function resourceMetadata(base) {
  return {
    resource: base + "/mcp",
    authorization_servers: [base],
    scopes_supported: Object.keys(SCOPES),
    bearer_methods_supported: ["header"],
    resource_name: "The Looney Bin",
    resource_documentation: base + "/docs/MCP.md",
  };
}
