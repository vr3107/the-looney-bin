// Tools the AI v2 agents may use. Every reader is bound to the signed-in user when the context is
// built (context.js), so an agent can never name another user's data. There are no write tools:
// agents return results and proposals; people decide what is saved.
import { doc, docs, pickResume, resumeName, resumeText, ToolError } from "../mcp-tools.js";
import { atsBreakdown, atsJobProfile, atsResumeSections, atsResumeYears } from "../match-core.generated.js";
import { sha256Hex, now } from "../core.js";
import { embed as embedRaw } from "./runtime.js";

const MAX_RESUME = 30_000,
  MAX_JOB = 20_000;
const clip = (s, n) => String(s || "").slice(0, n);

export function bindTools(env, user, usage) {
  const db = env.DB,
    uid = user.id;
  return {
    // A saved job (by id) or a job the person is looking at (public posting text, trimmed).
    async read_job({ job_id, job, allowShort = false }) {
      let j = job_id ? await doc(db, uid, "job", job_id) : null;
      if (!j && job) j = job;
      if (!j) throw new ToolError("job_not_found");
      const out = { id: j.id || null, title: clip(j.title, 240), company: clip(j.company, 240), location: clip(j.location, 240), url: clip(j.url, 500), description: clip(j.description, MAX_JOB), tags: Array.isArray(j.tags) ? j.tags.slice(0, 20).map((t) => clip(t, 60)) : [] };
      if (!allowShort && out.description.replace(/\s+/g, " ").trim().split(" ").length < 30) throw new ToolError("job_too_short");
      return out;
    },
    // The person's saved jobs with enough text to compare (newest first), for Career Advisor.
    async read_saved_jobs({ limit = 15 } = {}) {
      const all = await docs(db, uid, "job");
      return all
        .filter((j) => j.status !== "Rejected" && String(j.description || "").split(/\s+/).length >= 40)
        .sort((a, b) => (b.updatedAt || b.appliedAt || b.savedAt || 0) - (a.updatedAt || a.appliedAt || a.savedAt || 0))
        .slice(0, limit)
        .map((j) => ({ id: j.id, title: clip(j.title, 240), company: clip(j.company, 240), description: clip(j.description, MAX_JOB), tags: [] }));
    },
    async read_resume({ resume_id }) {
      let r;
      try {
        r = await pickResume(db, uid, resume_id);
      } catch {
        r = null;
      }
      if (!r) throw new ToolError("resume_not_found");
      return { id: r.id, name: resumeName(r), text: clip(resumeText(r), MAX_RESUME) };
    },
    ats_breakdown: (job, text) => atsBreakdown(job, text),
    // True when the whole name is a tool or product in the scoring dictionary ("sql server", "kafka").
    is_named_tool: (skill) => {
      const k = String(skill || "").toLowerCase().trim();
      return !!k && atsJobProfile({ title: "", description: `${k}.` }).skills.some((s) => s.term === k);
    },
    job_rules: (job) => atsJobProfile(job),
    resume_sections: (text) => atsResumeSections(text),
    resume_years: (text) => atsResumeYears(text),
    // Embeddings with a cache. Job text is public ("public" owner); resume text belongs to the user.
    async embed(texts, owner) {
      const own = owner === "public" ? "public" : uid,
        model = (await import("./models.js")).tierModels(env, "embed")[0],
        keys = await Promise.all(texts.map((t) => sha256Hex(`${model}|${t}`))),
        found = new Map();
      for (let i = 0; i < keys.length; i += 50) {
        const part = keys.slice(i, i + 50);
        const { results } = await db.prepare(`SELECT key, vec FROM ai_embeddings WHERE owner = ? AND key IN (${part.map(() => "?").join(",")})`).bind(own, ...part).all().catch(() => ({ results: [] }));
        for (const r of results) found.set(r.key, toVec(r.vec));
      }
      const missing = texts.map((t, i) => (found.has(keys[i]) ? null : i)).filter((i) => i !== null);
      if (missing.length) {
        const { vectors } = await embedRaw(env, missing.map((i) => texts[i]), usage);
        const stmts = missing.map((i, n) => (found.set(keys[i], vectors[n]), db.prepare("INSERT OR REPLACE INTO ai_embeddings (key, owner, model, dims, vec, at) VALUES (?, ?, ?, ?, ?, ?)").bind(keys[i], own, model, vectors[n].length, new Uint8Array(vectors[n].buffer), now())));
        await db.batch(stmts).catch(() => {});
      }
      return { vectors: keys.map((k) => found.get(k)), cached: texts.length - missing.length };
    },
    // Extracted profiles cached by content: job profiles are public, resume profiles private.
    async cache_get(kind, key, owner) {
      const row = await db.prepare("SELECT value FROM ai_cache WHERE key = ? AND owner = ?").bind(key, owner === "public" ? "public" : uid).first().catch(() => null);
      try {
        return row ? JSON.parse(row.value) : null;
      } catch {
        return null;
      }
    },
    async cache_set(kind, key, owner, value) {
      await db.prepare("INSERT OR REPLACE INTO ai_cache (key, owner, kind, value, at) VALUES (?, ?, ?, ?, ?)").bind(key, owner === "public" ? "public" : uid, kind, JSON.stringify(value), now()).run().catch(() => {});
    },
  };
}
function toVec(v) {
  if (v instanceof ArrayBuffer) return new Float32Array(v);
  if (ArrayBuffer.isView(v)) return new Float32Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  return new Float32Array(new Uint8Array(v).buffer);
}
// Only the tools an agent lists are handed to it.
export function toolsFor(all, names) {
  const out = {};
  for (const n of names) if (all[n]) out[n] = all[n];
  return out;
}
