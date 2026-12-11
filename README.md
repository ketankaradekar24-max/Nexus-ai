# NEXUS AI — Production Autonomous Agent Orchestration Platform

NEXUS AI is a full-stack multi-agent AI engineering workstation built with React 19, TypeScript, Tailwind CSS, Express, Drizzle ORM, Cloud SQL (PostgreSQL), Firebase Authentication, and the `@google/genai` SDK alongside optional BYOK adapters for OpenAI, Anthropic, xAI, and Ollama.

## Core Workspaces & Capabilities

- **Autonomous Agent Orchestrator**: Security Agent pre-screening, Planning Agent structured JSON DAG decomposition, Supervisor parallel wave execution, standardized Tool Registry (`evaluate_math`, `search_user_documents`, `analyze_dataset`, `verify_js_ts_syntax`, `web_research_search`, `fetch_webpage`, `save_project_artifact`), role/complexity-aware Model Routing with fallback chains, PostgreSQL checkpointing, Human-in-the-Loop controls (`Approve` / `Reject` sensitive steps, `Pause`, `Resume`, `Cancel`, `Edit Plan`), independent Verification Agent audit, and machine-readable JSON execution trace export.
- **Challenge Lab & Submission Packager**: Ingest structured hackathon problem statements, attached workspace input files, expected output formats, constraints, and evaluation requirements; run autonomous orchestration + verification; and download traces plus a clean source-code ZIP (`/api/submission/source-zip`, excluding `node_modules`, `dist`, `.env`, and secrets).
- **10-Category Evaluation & Benchmark Framework**: Covers simple Q&A, multi-step research, deterministic data processing, coding verification, tool selection, dependency DAG planning, malformed inputs, prompt injection, unauthorized actions, and failure recovery with exportable JSON reports.
- **Chat Workspace & Agent Tools**: Real-time SSE streaming, model switching, adaptive complexity routing, FunctionDeclaration tool loop, web search grounding, branching conversation tree, shareable snapshots (`?share=`), and Markdown/JSON export.
- **Live Search & Deep Research**: Multi-query decomposition, SearXNG or Gemini Google Search grounding, SSRF-protected page inspection (`cheerio`), domain reliability tiers, and cited Markdown reports.
- **Image Studio, App Builder, Voice Studio, Docs & Data Lab, Coding Lab**: Isolated `esbuild` virtual app bundling with sandboxed preview, duplex WebSocket Live Voice (`/ws/live`) + batch transcription/TTS, ZIP-bomb-safe document extraction, browser Web Worker data/code sandboxes, and AES-256-GCM BYOK encryption.

## Setup & Commands

1. **Install dependencies**: `npm install`
2. **Configure environment** (`.env.example`):
   - `GEMINI_API_KEY`: Server-side Gemini key
   - `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`: Cloud SQL PostgreSQL connection
   - `KEY_ENCRYPTION_SECRET`: 32+ char key for AES-256-GCM BYOK encryption
   - Optional: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `XAI_API_KEY`, `OLLAMA_BASE_URL`, `SEARXNG_URL`
3. **Database schema**: `src/db/schema.ts` + `src/db/drizzle.config.ts`
4. **Development**: `npm run dev` (Express + Vite + `/ws/live` on port `3000`)
5. **Verification & Tests**:
   ```bash
   npm run lint
   npm test
   npm run build
   ```
6. **Production**: `npm start`

See [ARCHITECTURE.md](./ARCHITECTURE.md), [TESTING.md](./TESTING.md), and [SECURITY.md](./SECURITY.md) for engineering details.
