// Token endpoint: POST /oauth/token (authorization_code with PKCE, or refresh_token).
import { ensureSchema, rateOk, clientIp } from "../_lib/core.js";
import { cors, oauthError, tokenExchange } from "../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export async function onRequestPost({ request, env }) {
  if (!env.DB?.prepare) return oauthError("temporarily_unavailable", "Accounts aren’t set up.", 503);
  await ensureSchema(env.DB);
  if (!(await rateOk(env.DB, "oauth-token:" + clientIp(request), 60, 600))) return oauthError("slow_down", "Too many requests. Try again later.", 429);
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get("Content-Type") || "")) return oauthError("invalid_request", "Send the form as application/x-www-form-urlencoded.");
  const text = await request.text();
  if (text.length > 8000) return oauthError("invalid_request", "Request too large.", 413);
  const r = await tokenExchange(env.DB, request, new URLSearchParams(text));
  if (r.error) return oauthError(r.error, r.description, r.status || 400);
  return cors(Response.json(r.tokens, { headers: { Pragma: "no-cache" } }));
}
