// Once a day (called by the scheduled job-alerts run): removes AI records past their retention.
// Steps 30 days, tasks 90, usage 180, feedback 365; shared job profiles and embeddings unused for
// 30 days; private resume profiles and embeddings after 180 days (they are rebuilt when needed).
import { now } from "../core.js";

export async function aiCleanup(db) {
  const day = new Date().toISOString().slice(0, 10);
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'ai_cleanup_day'").first().catch(() => null);
  if (row?.value === day) return { skipped: true };
  const t = now(),
    d = (n) => t - n * 86400;
  await db.batch([
    db.prepare("DELETE FROM ai_task_steps WHERE task_id IN (SELECT id FROM ai_tasks WHERE created_at < ?)").bind(d(30)),
    db.prepare("DELETE FROM ai_tasks WHERE created_at < ?").bind(d(90)),
    db.prepare("DELETE FROM ai_usage WHERE at < ?").bind(d(180)),
    db.prepare("DELETE FROM ai_feedback WHERE at < ?").bind(d(365)),
    db.prepare("DELETE FROM ai_embeddings WHERE (owner = 'public' AND at < ?) OR at < ?").bind(d(30), d(180)),
    db.prepare("DELETE FROM ai_cache WHERE (owner = 'public' AND at < ?) OR at < ?").bind(d(30), d(180)),
    db.prepare("INSERT INTO settings (key, value) VALUES ('ai_cleanup_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(day),
  ]);
  return { cleaned: true };
}
