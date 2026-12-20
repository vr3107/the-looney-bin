// GET /api/ai/status – whether AI v2 tasks are available to the signed-in person.
import { json } from "../../_lib/core.js";
import { getFlags, v2Enabled, isStaff } from "../../_lib/ai/flags.js";

export async function onRequestGet({ env, data }) {
  const flags = await getFlags(env, env.DB);
  return json({ enabled: v2Enabled(flags, data.user), mode: isStaff(data.user) ? flags.v2 : undefined, tasks: ["match_analysis"] });
}
