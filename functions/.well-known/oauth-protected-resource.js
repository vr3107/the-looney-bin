// Protected resource metadata (RFC 9728): tells an MCP app where to sign in for /mcp.
import { cors, origin, resourceMetadata } from "../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export const onRequestGet = ({ request }) => cors(Response.json(resourceMetadata(origin(request))));
