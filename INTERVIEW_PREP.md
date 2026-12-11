# NEXUS AI — Technical Interview Preparation Guide

Prepared for **HackerRank Orchestrate — December 2026**. Every explanation below maps directly to verified modules in this repository.

---

## 1. System Architecture & Stack Choices

- **Frontend (`src/`)**: React 19 + TypeScript + Vite SPA styled with Tailwind CSS v4. State flows through `AuthContext` (`apiFetch`, `getFreshToken` Firebase ID tokens) into modular views (`ChatWorkspace`, `OrchestratorView`, `ChallengeView`, `AppBuilderView`, `DocsAndDataView`, `ResearchView`, `ImageStudioView`, `VoiceStudioView`, `UsageEvalsView`).
- **Backend (`server.ts`, `server/`)**: Express 4 API + WebSocket live gateway (`/ws/live`), exposing SSE streaming (`/api/chat/stream`, `/api/orchestrator/runs/:id/execute`), document ingestion (`/api/files`), virtual workspace compilation (`/api/builder`), and Cloud SQL PostgreSQL persistence (`src/db/schema.ts` via Drizzle ORM).
- **Why PostgreSQL + Drizzle?**: Multi-agent checkpoints, execution traces, document chunks, conversation branches, and audit logs require relational integrity and atomic per-user isolation (`userId` scoped on every query).

---

## 2. Chat Engine & Context Overflow Architecture (`server/ai/contextManager.ts`, `server/routes/conversations.ts`)

- **No Silent Truncation**: Incoming messages allow up to 2,000,000 characters (`chatStreamSchema`). Before dispatching to any provider, `estimateConversationTokens()` sums system instructions, recent active branch messages (`buildMessageLineage`), prompt text, and extracted file attachments against `getProviderContextBudget(modelId)` (`safeInputTokens = 70% * contextWindow`).
- **Semantic Map-Reduce Overflow Handling**:
  - When `estimatedTokens > safeInputTokens`, `splitContentMeaningfully()` segments content along Markdown heading and paragraph boundaries (preserving 100% of text).
  - `processOversizedPrompt()` runs bounded section extraction passes carrying prior-section continuity notes, emits live `agent_step` SSE events to the UI, and synthesizes a unified verified response.
- **Branching Tree Model**: Messages store `parentId` and `branchIndex`; `buildMessageLineage()` walks backwards from `activeLeafMessageId` so editing a prompt or regenerating creates a lossless alternate branch.

---

## 3. PDF & Document Intelligence Pipeline (`server/routes/files.ts`, `src/components/DocsAndDataView.tsx`)

- **Page-Segmented PDF Parsing**: `extractPdfDocument()` uses `pdf-parse` v2 (`PDFParse`) to extract per-page text (`[Page N]`), runs heuristic table detection (`detectStructuredTablesInText()`), and writes page-attributed chunks via `buildPageAwareChunks()`.
- **Scanned / Sparse PDF OCR Fallback**:
  - Computes non-whitespace characters per page (`charsPerPage`). If `< 40` chars/page (or `forceOcr: true`) and `GEMINI_API_KEY` is present, `runGeminiPdfOcr()` sends the raw PDF via Gemini Multimodal (`inlineData: { mimeType: 'application/pdf' }`) with a strict JSON schema returning page-by-page Markdown, detected tables, confidence (`0..1`), and `unreadablePages` flags.
  - If `GEMINI_API_KEY` is unavailable on a scanned PDF, the system honestly sets `status: 'ocr_unavailable'` and reports an explicit actionable error rather than fabricating text.
- **Multi-Format Support & Retrieval Q&A**: Supports `.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.pptx`, `.zip` (with `MAX_ZIP_UNCOMPRESSED_BYTES` bomb guard), images, and code. `/api/files/qa` and `/api/files/action` cite exact filenames and `[Page N]` numbers.

---

## 4. Multi-Agent Orchestrator & DAG Execution (`server/ai/orchestrator.ts`)

1. **Pre-Screen (`Security`)**: `scanUserObjective()` blocks prompt injection / secret exfiltration attempts before planning.
2. **DAG Planning (`Planning`)**: Produces a strict Zod-validated `ExecutionPlanSchema` graph of steps assigned to specialized roles (`Research`, `Data`, `Coding`, `Browser`, `Verification`, `Supervisor`).
3. **Cycle & Dependency Validation**: `validatePlanDag()` performs topological traversal to reject missing step dependencies and cyclic graphs before execution starts.
4. **Parallel Wave Execution**: `getReadySteps()` schedules independent steps concurrently via `Promise.all()`, checkpointing `agent_runs` to PostgreSQL after every wave so runs can pause, resume, cancel, or recover cleanly.
5. **Independent Verification (`Verification`)**: Audits deliverables against extracted requirements (`VerificationReportSchema`) and triggers at most one bounded recovery pass if gaps remain.

---

## 5. Model Routing & Failure Recovery (`server/ai/modelRouter.ts`, `server/ai/securityGuard.ts`)

- **Routing Policy (`selectModelForTask`)**: Assigns heavy reasoning/code roles (`Planning`, `Coding`, `Verification`, `Supervisor` `multi_step`) to high-capability models and helper steps (`Simple`, `Data`, `Security`) to lower-cost/low-latency models (`gemini-3.1-flash-lite`), falling back down an ordered chain (`buildFallbackChain`) on transient 429/timeout failures.
- **Failure Classification (`classifyFailure`)**: Maps errors deterministically to strategies (`model_fallback`, `retry_backoff`, `replan`, `tool_fallback`, `abort_security`) logged into `agent_runs.routing_decisions_json` and `usage_logs`.

---

## 6. Sandboxed Website Builder (`server/routes/builder.ts`, `src/components/AppBuilderView.tsx`)

- **Virtual Compilation**: Compiles multi-file React + TypeScript workspaces server-side using `esbuild` with a virtual filesystem plugin (`nexus-ai-virtual-fs`), path traversal guard (`validateVirtualFilePath`), and secret scanner (`checkSecretLeakage`), plus SEO/semantic HTML/accessibility checks (`auditWorkspaceQuality`).
- **Isolated Preview & Runtime Bridge**: Renders inside `<iframe sandbox="allow-scripts">` with an injected error listener that posts runtime exceptions back to `AppBuilderView` via `window.postMessage` (`nexus-builder-runtime-error`) enabling 1-click AI auto-fix, code Undo/Redo history, file creation/deletion, checkpoints, and ZIP export.

---

## 7. Security Boundaries (`server/ai/securityGuard.ts`, `server/utils/security.ts`)

- **BYOK Encryption**: User API keys encrypted at rest with AES-256-GCM (`server/utils/crypto.ts`).
- **SSRF & Path Safety**: `assertSafeExternalUrl` rejects localhost, RFC-1918 private ranges, and non-HTTP schemes; `resolveSafePath` confines uploads to user storage directories.
- **HITL Approval Gates**: Irreversible external actions (`fetch_webpage`, `save_project_artifact`) pause in `awaiting_approval` until approved via `/api/orchestrator/runs/:id/control`.
- **Untrusted Data Framing**: Webpages and documents are scanned (`scanUntrustedContent`) and explicitly framed as data, not instructions.

---

## 8. Likely Interview Questions & Concise Answers

1. **How do you prevent long PDFs or prompts from silently losing early context?**
   *`server/ai/contextManager.ts` checks estimated tokens against 70% of the active model's context window. When exceeded, it splits along Markdown/paragraph boundaries, processes sections sequentially with carry-over summaries, and synthesizes a verified final response—while storing the full unmodified prompt in PostgreSQL.*
2. **What happens if a user uploads a scanned image-only PDF?**
   *`extractPdfDocument()` detects sparse extracted characters per page (`< 40 chars/page`) and escalates to Gemini Multimodal OCR (`inlineData` PDF) returning page-numbered Markdown, confidence score, and unreadable page flags. If `GEMINI_API_KEY` is absent, it marks `status: 'ocr_unavailable'` explicitly rather than faking output.*
3. **Why build a separate `Verification` agent instead of trusting the first response?**
   *Because single-pass generation can satisfy formatting while missing an input constraint or schema rule. Our `Verification` agent scores every plan requirement against actual tool outputs, and `validateChallengeOutput()` deterministically validates JSON syntax and CSV column/duplicate consistency.*
4. **What are the intentional trade-offs & current limitations?**
   *Tool isolation uses `node:vm` (for math), `esbuild` transforms, browser Web Workers, and sandboxed iframes instead of per-request Docker containers (fast and portable, no arbitrary shell execution). Video generation is intentionally omitted because no Veo video model key/quota is provisioned in this environment.*
