// Dynamic client registration (RFC 7591): POST /oauth/register. Each app gets its own client ID;
// limited to 20 registrations an hour from one address.
import { ensureSchema, rateOk, clientIp } from "../_lib/core.js";
import { cors, oauthError, registerClient } from "../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export async function onRequestPost({ request, env }) {
  if (!env.DB?.prepare) return oauthError("temporarily_unavailable", "Accounts aren’t set up.", 503);
  await ensureSchema(env.DB);
  if (!(await rateOk(env.DB, "oauth-register:" + clientIp(request), 20, 3600))) return oauthError("slow_down", "Too many registrations. Try again later.", 429);
  const text = await request.text();
  if (text.length > 10_000) return oauthError("invalid_client_metadata", "Request too large.", 413);
  let body;
  try {
    body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw 0;
  } catch {
    return oauthError("invalid_client_metadata", "Send the client metadata as JSON.");
  }
  const r = await registerClient(env.DB, body);
  if (r.error) return oauthError(r.error, r.description);
  return cors(Response.json(r.client, { status: 201 }));
}
