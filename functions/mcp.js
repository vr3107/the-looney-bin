// The Looney Bin's MCP server: https://the-looney-bin.pages.dev/mcp
//
// Model Context Protocol over Streamable HTTP (JSON responses, no server-sent stream). Apps such as
// Claude and Meta Muse connect here; each person signs in with OAuth (functions/oauth/*) and the app
// then calls the tools in functions/_lib/mcp-tools.js with that person's access token.
import { ensureSchema } from "./_lib/core.js";
import { bearerUser, cors, origin } from "./_lib/oauth.js";
import { TOOLS, INSTRUCTIONS, ToolError } from "./_lib/mcp-tools.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "the-looney-bin", title: "The Looney Bin", version: "1.0.0", websiteUrl: "https://the-looney-bin.pages.dev" };
const MAX_BODY = 200_000;

// Per-person limits in this server instance: 60 tool calls a minute, 8 job searches a minute.
const calls = new Map();
function allowed(key, limit) {
  const t = Date.now(),
    cur = calls.get(key);
  if (!cur || t - cur.start > 60_000) {
    calls.set(key, { start: t, n: 1 });
    if (calls.size > 5000) for (const [k, v] of calls) if (t - v.start > 60_000) calls.delete(k);
    return true;
  }
  return ++cur.n <= limit;
}

const rpc = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const toolResult = (data, isError = false) => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 1) }],
  ...(typeof data === "object" && !isError ? { structuredContent: data } : {}),
  isError,
});

function unauthorized(request, error = "") {
  const meta = origin(request) + "/.well-known/oauth-protected-resource";
  return cors(
    Response.json(rpcError(null, -32001, "Sign in to The Looney Bin to use this server."), {
      status: 401,
      headers: { "WWW-Authenticate": `Bearer resource_metadata="${meta}"${error ? `, error="${error}"` : ""}, scope="read write"` },
    }),
  );
}

async function handle(msg, ctx) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "Invalid request");
  const { id, method, params = {} } = msg,
    notification = id === undefined || id === null;
  if (notification) return null; // notifications/initialized, cancelled, …: nothing to answer
  switch (method) {
    case "initialize": {
      const asked = params.protocolVersion;
      return rpc(id, { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    case "ping":
      return rpc(id, {});
    case "tools/list":
      return rpc(id, {
        tools: TOOLS.filter((t) => !t.write || ctx.user.scope.includes("write")).map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
      });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(params.name).slice(0, 60)}`);
      const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
      if (tool.write && !ctx.user.scope.includes("write"))
        return rpc(id, toolResult(`This connection is read-only. To let ${ctx.user.app} make changes, remove it in The Looney Bin (Account settings › Connected apps) and connect again with “Make changes” ticked.`, true));
      if (!allowed("u:" + ctx.user.id, 60) || (tool.name === "search_jobs" && !allowed("s:" + ctx.user.id, 8))) return rpc(id, toolResult("Too many requests in a minute. Wait a moment and try again.", true));
      try {
        return rpc(id, toolResult(await tool.run(ctx, args)));
      } catch (e) {
        if (e instanceof ToolError) return rpc(id, toolResult(e.message, true));
        console.error("mcp tool error", tool.name, e?.message);
        return rpc(id, toolResult("Something went wrong running " + tool.name + ". Try again.", true));
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method.slice(0, 60)}`);
  }
}

export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
// No server-to-client stream is offered; apps poll with POST.
export const onRequestGet = () => cors(new Response("Use POST for MCP requests.", { status: 405, headers: { Allow: "POST, OPTIONS" } }));
export const onRequestDelete = () => cors(new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS" } }));

export async function onRequestPost({ request, env }) {
  if (!env.DB?.prepare) return cors(Response.json(rpcError(null, -32603, "Accounts aren’t set up."), { status: 503 }));
  await ensureSchema(env.DB);
  const user = await bearerUser(env.DB, request);
  if (!user) return unauthorized(request, request.headers.get("Authorization") ? "invalid_token" : "");
  if (!/application\/json/i.test(request.headers.get("Content-Type") || "")) return cors(Response.json(rpcError(null, -32700, "Send JSON."), { status: 415 }));
  const text = await request.text();
  if (text.length > MAX_BODY) return cors(Response.json(rpcError(null, -32600, "Request too large."), { status: 413 }));
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return cors(Response.json(rpcError(null, -32700, "Parse error"), { status: 400 }));
  }
  const ctx = { db: env.DB, env, user, app: user.app || "a connected app" },
    batch = Array.isArray(body);
  if (batch && body.length > 20) return cors(Response.json(rpcError(null, -32600, "Too many requests in one batch."), { status: 400 }));
  const out = (await Promise.all((batch ? body : [body]).map((m) => handle(m, ctx)))).filter(Boolean);
  if (!out.length) return cors(new Response(null, { status: 202 }));
  return cors(Response.json(batch ? out : out[0], { headers: { "Content-Type": "application/json" } }));
}
