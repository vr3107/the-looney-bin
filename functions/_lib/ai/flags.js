// AI v2 switches. Pages variables set the defaults (they apply on the next deployment); the
// settings row "ai_flags", changed in Admin › AI, overrides them within a minute, with no deploy.
//   AI_V2          off | shadow | owner | on   (owner = owners and admins only; default on)
//   AI_TAILOR_V2   0 | 1                       (Release 3)
//   AI_AGENTS_OFF  comma-separated agent ids to switch off
const MODES = new Set(["off", "shadow", "owner", "on"]);
let cache = { at: 0, value: null };
export async function getFlags(env, db) {
  if (cache.value && Date.now() - cache.at < 60_000) return cache.value;
  let saved = {};
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'ai_flags'").first();
    saved = row ? JSON.parse(row.value) : {};
  } catch {}
  const v2 = MODES.has(saved.v2) ? saved.v2 : MODES.has(env.AI_V2) ? env.AI_V2 : "on";
  const value = {
    v2,
    tailorV2: String(saved.tailorV2 ?? env.AI_TAILOR_V2 ?? "0") === "1",
    agentsOff: String(saved.agentsOff ?? env.AI_AGENTS_OFF ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
  cache = { at: Date.now(), value };
  return value;
}
export async function setFlags(db, patch) {
  let saved = {};
  try {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'ai_flags'").first();
    saved = row ? JSON.parse(row.value) : {};
  } catch {}
  if (patch.v2 !== undefined && MODES.has(patch.v2)) saved.v2 = patch.v2;
  if (patch.tailorV2 !== undefined) saved.tailorV2 = patch.tailorV2 ? "1" : "0";
  if (Array.isArray(patch.agentsOff)) saved.agentsOff = patch.agentsOff.map(String).join(",");
  await db.prepare("INSERT INTO settings (key, value) VALUES ('ai_flags', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(saved)).run();
  cache = { at: 0, value: null };
}
export const isStaff = (u) => u?.role === "owner" || u?.role === "admin";
// Can this person use AI v2 tasks right now?
export function v2Enabled(flags, user) {
  if (!user || user.account_type === "recruiter") return false;
  return flags.v2 === "on" || (flags.v2 === "owner" && isStaff(user));
}
