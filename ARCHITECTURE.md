# NEXUS AI — System Architecture

## 1. High-Level Overview

NEXUS AI is a full-stack, multi-model autonomous agent orchestration platform built for **HackerRank Orchestrate — December 2026**.

- **Frontend**: React 19, TypeScript, Tailwind CSS v4 (`src/`), Vite SPA served on port `3000`.
- **Backend**: Express 4 (`server.ts`, `server/`), WebSocket Live Voice Gateway (`/ws/live`), Drizzle ORM (`src/db/`).
- **Database**: Cloud SQL PostgreSQL (`agent_runs`, `challenge_specs`, `eval_runs`, `conversations`, `messages`, `memory_items`, `uploaded_files`, `document_chunks`, `builder_projects`, `research_runs`, `usage_logs`, `audit_logs`, `user_api_keys`).
- **Authentication**: Firebase ID token verification (`src/middleware/auth.ts`) with per-user database isolation across every query and mutation.

## 2. Autonomous Orchestration Engine Workflow

```text
USER REQUEST
  └─▶ Security Agent Pre-Screen (scanUserObjective)
        └─▶ Intent & Complexity Classification (classifyTaskComplexity)
              └─▶ Planning Agent -> Structured JSON DAG (ExecutionPlanSchema + validatePlanDag)
                    └─▶ Supervisor Wave Loop (getReadySteps -> parallel Promise.all)
                          ├─▶ Tool Registry Execution (Zod input/output, permissions, timeout, HITL gate)
                          ├─▶ Model Router (role/complexity routing + fallback chain + token/cost ledger)
                          ├─▶ Checkpointing to PostgreSQL after every wave
                          └─▶ Failure Recovery (classifyFailure -> retry / tool fallback / model fallback / re-plan)
                    └─▶ Independent Verification Agent (VerificationReportSchema)
                          ├─▶ Targeted recovery pass (max 1 bounded pass if gaps detected)
                          └─▶ Final Deliverable Synthesis + Machine-Readable Trace JSON
```

## 3. Specialized Agent Roles

1. **Supervisor (`Supervisor`)**: Coordinates parallel execution waves, checks pause/cancel signals, persists checkpoints, and synthesizes final deliverables strictly from verified step evidence.
2. **Planning (`Planning`)**: Generates typed JSON DAG plans (`ExecutionPlanSchema`) with step dependencies (`dependsOn`), tool bindings, and approval requirements.
3. **Security (`Security`)**: Pre-screens user objectives (`scanUserObjective`), validates tool arguments (`scanToolArguments`), frames untrusted external/document payloads (`scanUntrustedContent`), and blocks prompt overrides, secret exfiltration, and unsafe paths/URLs.
4. **Research (`Research`)**: Executes grounded searches (`web_research_search`), classifies domain reliability, and synthesizes cited findings.
5. **Browser (`Browser`)**: Inspects public HTTP/HTTPS pages (`fetch_webpage`) behind SSRF protection (`assertSafeExternalUrl`), HTML stripping (`cheerio`), and untrusted-content framing.
6. **Data (`Data`)**: Profiles uploaded CSV/XLSX tables (`analyze_dataset`) deterministically without fabricating numbers.
7. **Coding (`Coding`)**: Synthesizes TypeScript/React code and validates syntax via `verify_js_ts_syntax` (`esbuild.transform`).
8. **Verification (`Verification`)**: Audits all step outputs against extracted plan requirements (`VerificationReportSchema`) and reports missing evidence or uncertainty honestly.

## 4. Intelligent Model Routing (`server/ai/modelRouter.ts`)

- Routes `Planning`, `Verification`, `Coding`, and `Supervisor` (`multi_step`) tasks to higher-reasoning primary models (`gemini-4-hydrogen` or user preference) with ordered fallback (`gemini-3.1-flash-lite` -> configured BYOK providers).
- Routes `Simple`, `Data`, `Security`, and `Research` helper steps to lower-latency/cost-efficient models (`gemini-3.1-flash-lite`) first.
- Records every routing decision (`agentRole`, `complexity`, `selectedModel`, `actualModel`, `usedFallback`, `routingReason`, `latencyMs`, `inputTokens`, `outputTokens`, `estimatedCostUsd`) inside `agent_runs.routing_decisions_json` and `usage_logs`.

## 5. Standardized Tool Registry (`server/ai/toolRegistry.ts`)

Every tool defines:
- Zod `inputSchema` & `outputSchema`
- `permissionLevel` (`read_only` | `compute` | `network` | `write_approval`)
- `timeoutMs` & bounded retry policy (`retryable`, `maxRetries`, optional `fallbackTool`)
- `requiresApproval` (enforces human-in-the-loop pause for `fetch_webpage` and `save_project_artifact`)

## 6. Human-in-the-Loop & Checkpoints

- `POST /api/orchestrator/runs/:id/control` supports `approve_step`, `reject_step`, `pause`, `resume`, `cancel`, and `update_plan` (re-validated via `validatePlanDag` cycle detection).
- Every execution wave checkpoints step states, trace events, metrics, and routing decisions to PostgreSQL (`agent_runs`).
- `GET /api/orchestrator/runs/:id/trace` exports the complete machine-readable execution trace.

## 7. Context Overflow & Document/Builder Pipelines

- **Context Overflow Engine (`server/ai/contextManager.ts`)**: Estimates conversation + attachment tokens against provider context windows (`70%` safe budget). Oversized inputs split cleanly by Markdown headings/paragraphs (`splitContentMeaningfully`) and process via map-reduce synthesis with SSE `agent_step` progress and zero silent truncation.
- **PDF & Document Intelligence (`server/routes/files.ts`)**: Page-segmented PDF extraction (`[Page N]`), heuristic table detection, Gemini multimodal OCR fallback for sparse/scanned PDFs (`gemini-4-hydrogen` `inlineData`), `.docx`/`.doc`/`.xlsx`/`.xls`/`.csv`/`.pptx`/`.zip` support, rename, reprocess/force-OCR, and page-cited Q&A.
- **Website Builder & Diagnostics (`server/routes/builder.ts`)**: Virtual `esbuild` bundler with `auditWorkspaceQuality` (SEO, viewport, semantic landmarks, `<img alt>`) and `postMessage` iframe runtime error bridge (`nexus-builder-runtime-error`).

## 8. Known Limitations

- Live Gemini/OpenAI/Anthropic/xAI reasoning steps, multimodal PDF OCR, and `web_research_search` depend on valid provider credentials and active API quota.
- Video generation UI is intentionally excluded because no Veo (`gemini-omni-1.2-flash`) quota/billing flow is provisioned in this workspace.
- Tool sandboxing uses isolated `node:vm` (for math), `esbuild` transforms (for TypeScript/React verification), and browser Web Workers (in Coding/Data Labs) rather than Linux container sandboxes per invocation; server-side shell execution is intentionally disallowed.
