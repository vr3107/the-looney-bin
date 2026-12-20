// GET /api/ai/tasks/:id – one of your tasks with its steps and result.
import { json, fail } from "../../../_lib/core.js";
import { readTask } from "../../../_lib/ai/tasks-service.js";

export async function onRequestGet({ env, data, params }) {
  const t = await readTask(env.DB, data.user, params.id);
  return t ? json({ task: t }) : fail("not_found", 404);
}
