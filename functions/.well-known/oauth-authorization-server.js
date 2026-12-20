// OAuth authorization server metadata (RFC 8414) for apps connecting over MCP.
import { authServerMetadata, cors, origin } from "../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export const onRequestGet = ({ request }) => cors(Response.json(authServerMetadata(origin(request))));
