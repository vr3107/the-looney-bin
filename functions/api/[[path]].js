// Any /api request no endpoint handles: an unknown address, or a method the endpoint doesn't take
// (PUT on a POST-only address). Without this, such requests fell through to the website's pages:
// unknown addresses got the home page with 200, and other methods failed with a server error.
import { fail } from "../_lib/core.js";

export function onRequest({ request }) {
  return fail(["GET", "HEAD", "POST", "OPTIONS"].includes(request.method) ? "not_found" : "method_not_allowed", ["GET", "HEAD", "POST", "OPTIONS"].includes(request.method) ? 404 : 405);
}
