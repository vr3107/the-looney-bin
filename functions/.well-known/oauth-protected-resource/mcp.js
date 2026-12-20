// The same metadata at the address with the resource path added (/.well-known/oauth-protected-resource/mcp).
import { cors, origin, resourceMetadata } from "../../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export const onRequestGet = ({ request }) => cors(Response.json(resourceMetadata(origin(request))));
