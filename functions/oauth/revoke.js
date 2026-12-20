// Token revocation (RFC 7009): POST /oauth/revoke. Revoking any token of a connection ends the
// whole connection. Always answers 200, so it can't be used to test which tokens exist.
import { ensureSchema, sha256Hex } from "../_lib/core.js";
import { cors, revokeGrant } from "../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export async function onRequestPost({ request, env }) {
  if (env.DB?.prepare) {
    await ensureSchema(env.DB);
    const text = (await request.text()).slice(0, 4000),
      token = new URLSearchParams(text).get("token") || "",
      row = token && (await env.DB.prepare("SELECT grant_id FROM oauth_tokens WHERE token_hash = ?").bind(await sha256Hex(token)).first());
    if (row) await revokeGrant(env.DB, row.grant_id);
  }
  return cors(new Response(null, { status: 200 }));
}
