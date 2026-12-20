// Model registry: agents ask for a tier, not a model. Each tier is an ordered list tried in turn.
// Override a tier with a comma-separated Pages variable: AI_MODEL_FAST, AI_MODEL_QUALITY, AI_MODEL_EMBED.
// Check model IDs against the Workers AI catalog before changing them.
import { MODELS } from "./providers.js";

export const TIERS = {
  // Tailoring and cover letters (today's order in tailor.js), Resume Optimization, Career Advisor.
  quality: MODELS,
  // Extraction and short answers: Job and Resume Intelligence, Application Intelligence.
  fast: ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct-fast"],
  // Semantic matching. bge-base-en-v1.5 returns 768-dimension vectors.
  embed: ["@cf/baai/bge-base-en-v1.5"],
};
export function tierModels(env, tier) {
  const override = env?.[`AI_MODEL_${String(tier).toUpperCase()}`];
  if (override) return String(override).split(",").map((s) => s.trim()).filter(Boolean);
  return TIERS[tier] || TIERS.fast;
}
