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
// Apps get 405 (no server-to-client stream is offered; they use POST). A person who opens the
// address in a browser gets a short page on how to connect instead.
export function onRequestGet({ request }) {
  const accept = request.headers.get("Accept") || "";
  if (!/text\/html/.test(accept) || /text\/event-stream/.test(accept)) return cors(new Response("Use POST for MCP requests.", { status: 405, headers: { Allow: "POST, OPTIONS" } }));
  const url = origin(request) + "/mcp";
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect an app · The Looney Bin</title>
<style>body{margin:0;font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6f2;color:#1d2a22;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.card{background:#fff;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.08);max-width:560px;width:100%;padding:26px}.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:#2f5d46;margin-bottom:12px}.brand img{width:30px;height:30px;border-radius:8px}
h1{font-size:21px;margin:0 0 8px}h2{font-size:15px;margin:18px 0 4px}code{background:#f4f6f2;padding:2px 6px;border-radius:6px;word-break:break-all}.addr{display:block;padding:10px 12px;margin:8px 0 4px;font-size:15px}p,li{color:#3b4a40}a{color:#2f5d46}</style></head>
<body><main class="card"><div class="brand"><img src="/icons/icon-192.png" alt="">The Looney Bin</div>
<h1>This address is for AI apps, not for browsing</h1>
<p>Claude, Meta Muse and other apps that support MCP use this address to connect to your Looney Bin:</p>
<code class="addr">${url}</code>
<h2>Claude</h2><p>On the connectors page, choose <b>Add custom connector</b> and paste the address above.</p>
<h2>Meta Muse</h2><p>Ask Muse: <i>“Build a custom connector to The Looney Bin, a remote MCP server over streamable HTTP at ${url} with OAuth sign-in.”</i></p>
<p>Either app then opens The Looney Bin so you can sign in and press <b>Allow</b>. You can remove a connection any time in Account settings › Connected apps.</p>
<p><a href="/">Open The Looney Bin</a> · <a href="https://github.com/vr3107/the-looney-bin/blob/main/docs/MCP.md">How it works</a></p></main></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" } },
  );
}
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
