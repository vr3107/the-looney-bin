// Same metadata at the OpenID discovery address, for apps that look there first.
import { authServerMetadata, cors, origin } from "../_lib/oauth.js";
export const onRequestOptions = () => cors(new Response(null, { status: 204 }));
export const onRequestGet = ({ request }) => cors(Response.json(authServerMetadata(origin(request))));
