// Agent registry. Switch one off with AI_AGENTS_OFF or Admin › AI; a switched-off agent runs its
// deterministic fallback instead.
import jobIntelligence from "./job-intelligence.js";
import resumeIntelligence from "./resume-intelligence.js";
import matchingIntelligence from "./matching-intelligence.js";
import resumeOptimization from "./resume-optimization.js";
import applicationIntelligence from "./application-intelligence.js";
import careerAdvisor from "./career-advisor.js";

export const AGENTS = Object.fromEntries([jobIntelligence, resumeIntelligence, matchingIntelligence, resumeOptimization, applicationIntelligence, careerAdvisor].map((a) => [a.id, a]));
