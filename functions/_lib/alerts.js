// Shared code for job alerts: the site's web-push keys and the check that a request
// really comes from this repository's scheduled GitHub Actions job.
import { getSetting } from "./core.js";

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

// VAPID keys identify this site to the browsers' push services. They are made once, on first
// use, and kept in the database; the private key is only handed to the verified alerts job.
export async function vapidKeys(db) {
  let pub = await getSetting(db, "vapid_public", ""),
    priv = await getSetting(db, "vapid_private", "");
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  pub = b64url(await crypto.subtle.exportKey("raw", pair.publicKey));
  priv = (await crypto.subtle.exportKey("jwk", pair.privateKey)).d;
  // INSERT OR IGNORE: if two requests race, both end up reading the same stored pair.
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid_public', ?)").bind(pub),
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid_private', ?)").bind(priv),
  ]);
  return { publicKey: await getSetting(db, "vapid_public", pub), privateKey: await getSetting(db, "vapid_private", priv) };
}

// ---- GitHub Actions OIDC: no shared secret. The workflow asks GitHub for a signed token
// naming the repository, branch and workflow; we check GitHub's signature and those claims.
const ISSUER = "https://token.actions.githubusercontent.com";
export const RUNNER_AUDIENCE = "the-looney-bin-job-alerts";
let jwksCache = { at: 0, keys: [] };
async function githubKeys(force = false) {
  if (!force && Date.now() - jwksCache.at < 3600_000 && jwksCache.keys.length) return jwksCache.keys;
  const r = await fetch(`${ISSUER}/.well-known/jwks`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("jwks_unavailable");
  jwksCache = { at: Date.now(), keys: (await r.json()).keys || [] };
  return jwksCache.keys;
}
export async function verifyRunner(request, env) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/);
  if (!m) return null;
  const [h, p, s] = m[1].split(".");
  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64url(h)));
    claims = JSON.parse(new TextDecoder().decode(fromB64url(p)));
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;
  let jwk = (await githubKeys()).find((k) => k.kid === header.kid);
  if (!jwk) jwk = (await githubKeys(true)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return null;
  const t = Math.floor(Date.now() / 1000),
    repo = env.ALERTS_REPO || "vr3107/the-looney-bin";
  if (claims.iss !== ISSUER || claims.aud !== RUNNER_AUDIENCE || !(claims.exp > t) || claims.nbf > t + 60) return null;
  if (claims.repository !== repo || claims.ref !== "refs/heads/main") return null;
  if (!String(claims.workflow_ref || "").startsWith(`${repo}/.github/workflows/job-alerts.yml@refs/heads/main`)) return null;
  if (!["schedule", "workflow_dispatch"].includes(claims.event_name)) return null;
  return { id: "__job_alerts_runner", role: "runner", run: claims.run_id };
}
