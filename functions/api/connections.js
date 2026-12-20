// Connected apps (MCP over OAuth): GET /api/connections lists the apps the signed-in person allowed;
// DELETE /api/connections?id=… removes one and ends its access at once.
import { json, fail, logEvent } from "../_lib/core.js";
import { revokeGrant } from "../_lib/oauth.js";

export async function onRequestGet({ env, data, request }) {
  const { results } = await env.DB.prepare("SELECT id, client_name, redirect_host, scope, created_at, last_used FROM oauth_grants WHERE user_id = ? ORDER BY created_at DESC").bind(data.user.id).all();
  return json({
    mcpUrl: new URL(request.url).origin + "/mcp",
    apps: results.map((g) => ({ id: g.id, name: g.client_name, host: g.redirect_host, canChange: g.scope.split(" ").includes("write"), connectedAt: g.created_at, lastUsed: g.last_used })),
  });
}
export async function onRequestDelete({ env, data, request }) {
  const id = new URL(request.url).searchParams.get("id") || "",
    row = await env.DB.prepare("SELECT id FROM oauth_grants WHERE id = ? AND user_id = ?").bind(id, data.user.id).first();
  if (!row) return fail("not_found", 404);
  await revokeGrant(env.DB, row.id);
  await logEvent(env.DB, request, data.user.id, "app_disconnected");
  return json({ ok: true });
}
