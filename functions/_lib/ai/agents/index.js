// Agent registry. Release 2: the three intelligence agents. Release 3 adds Resume Optimization,
// Application Intelligence and Career Advisor. Switch one off with AI_AGENTS_OFF or Admin › AI;
// a switched-off agent runs its deterministic fallback instead.
import jobIntelligence from "./job-intelligence.js";
import resumeIntelligence from "./resume-intelligence.js";
import matchingIntelligence from "./matching-intelligence.js";

export const AGENTS = Object.fromEntries([jobIntelligence, resumeIntelligence, matchingIntelligence].map((a) => [a.id, a]));
