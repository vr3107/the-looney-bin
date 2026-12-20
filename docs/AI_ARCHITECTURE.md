# AI backend v2

Every AI call in The Looney Bin goes through one runtime (`functions/_lib/ai/`). A code-defined
orchestrator runs fixed workflows of task-specific agents. Agents propose; people decide: no agent
writes user data or submits anything, every model claim is checked against its source text, and
the match % is always computed by code.

Full design (agent contracts, schema, API, migration plan, releases): the "AI Backend Architecture v2"
doc in the project. This file tracks what is built.

## Status

| Release | Contents | State |
| --- | --- | --- |
| 1. Foundation | Shared runtime, model tiers, usage log, server claim check (report only), flags, admin usage, contract tests in CI | Built |
| 2. Intelligence agents | Job Intelligence, Resume Intelligence, Matching Intelligence (embeddings), orchestrator, `/api/ai/tasks`, "Deep match analysis" in job details, MCP `analyze_match` | Built; on for owners and admins |
| 3. Action agents | Resume Optimization (shadow first), approvals, Application Intelligence, Career Advisor | Planned |
| 4. Hardening | Retries, cleanup, AI Gateway, evaluation set, `semantic_similarity` learning feature | Planned |

## Files

| File | What it does |
| --- | --- |
| `functions/_lib/ai/providers.js` | Groq and Workers AI adapters (moved from `tailor.js`, unchanged behavior) |
| `functions/_lib/ai/models.js` | Tiers: `quality` (tailoring order), `fast`, `embed`; override with `AI_MODEL_<TIER>` |
| `functions/_lib/ai/runtime.js` | `runJson` (legacy order), `complete` (by tier), `embed`, `cosine`; usage row per call |
| `functions/_lib/ai/usage.js` | `ai_usage` rows: feature, provider, model, ok, ms, tokens. Never prompts or resume text |
| `functions/_lib/ai/validate.js` | `quoteIn`, server copy of `unsupportedTerms`, `reportClaims` |
| `functions/_lib/ai/flags.js` | `AI_V2` off / owner / on; Admin › AI overrides it within a minute |
| `functions/_lib/ai/tools.js` | Owner-bound readers, scoring code, cached embeddings and profiles. No write tools |
| `functions/_lib/ai/prompts.js` | Versioned prompts; untrusted text fenced as data |
| `functions/_lib/ai/agents/*.js` | The agents and their deterministic fallbacks |
| `functions/_lib/ai/orchestrator.js` | Workflows, budget (6 steps, 8 model calls, 25 s a step), daily quota, step rows |
| `functions/_lib/ai/tasks-service.js` | Start and read tasks (used by the API and MCP) |
| `functions/_lib/ai/mock.js` | Local testing only (`AI_MOCK=1` in `.dev.vars`) |
| `functions/api/ai/…` | `tasks`, `tasks/:id`, `tasks/:id/{feedback,cancel,approve}`, `status`, `admin/{usage,flags}` |
| `js/ai-tasks.js` | Deep match analysis panel; Admin › AI (v2) |
| `scripts/ai-contract-tests.mjs`, `scripts/ai-agent-tests.mjs` | Golden tests for `/api/tailor` and `/api/assistant`; agent checks |

## match_analysis

1. Job Intelligence and Resume Intelligence run side by side. Rules first (the same code as the
   match score); the model adds must-have vs nice-to-have, seniority, responsibilities, roles and
   skills, and **every item must quote the posting or resume** or it is dropped. Years always come
   from code. Profiles are cached by content hash (job profiles shared, resume profiles private).
2. Matching Intelligence: the score is `atsBreakdown()`, the number on the job card. Embeddings
   (`@cf/baai/bge-base-en-v1.5`, query instruction on requirements) look for requirements the score
   counts as missing that a resume line describes in other words (cosine ≥ `AI_SEMANTIC_MIN`,
   default 0.64, calibrated on live pairs; named tools are never matched by meaning). These are shown as "possible matches; check each",
   with the resume line, and never change the score.
3. Any failure, timeout or switched-off agent uses its deterministic fallback; the step row says so.

## Switches

| Setting | Values | Default |
| --- | --- | --- |
| `AI_V2` (Pages variable, or Admin › AI) | `off`, `owner`, `on` | `owner` |
| `AI_AGENTS_OFF` | agent ids, comma-separated | none |
| `AI_MODEL_FAST`, `AI_MODEL_QUALITY`, `AI_MODEL_EMBED` | model ids | see `models.js` |
| `AI_SEMANTIC_MIN` | 0–1 | 0.64 |
| `AI_DAILY_LIMIT` | model calls per person per day, shared with tailoring | 60 |

## Tests

`node scripts/ai-contract-tests.mjs` (CI) and `--record` to update the golden file after an
intended change to `/api/tailor` or `/api/assistant`.
