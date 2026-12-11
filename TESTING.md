# NEXUS AI — Testing & Benchmarking Guide

## 1. Automated Unit, Security & Orchestration Tests

Run the full deterministic test suite (no external AI API calls required):

```bash
npm run lint
npm test
npm run build
```

Test modules under `tests/`:
- `tests/core.test.ts`: AES-256-GCM BYOK encryption, path traversal blocking, CSV formula neutralization, SSRF IP/domain validation, RFC-4180 CSV parser, chunking, conversation branching lineage, App Builder virtual `esbuild` compilation & secret scan, model registry cost/token math, task complexity classification, selective memory scoring, and sandboxed math/syntax tools.
- `tests/orchestrator.test.ts`: DAG cycle & missing-dependency validation (`validatePlanDag`), parallel ready-step scheduling (`getReadySteps`), failure classification & recovery mapping (`classifyFailure`), prompt-injection & secret-scrubbing defenses (`scanUserObjective`, `scanUntrustedContent`, `scrubSecrets`), malformed JSON schema guard (`parseStructuredJson`), model router complexity/cost selection (`selectModelForTask`), HITL unapproved write/SSRF blocking (`executeRegisteredTool`), deterministic benchmark execution (`executeDeterministicCase`), and clean source submission ZIP exclusion verification (`getCleanSourceFileList`).

## 2. 10-Suite / 20-Case Evaluation & Benchmark Framework

Available in **Usage & Analytics -> Reproducible Evaluation Suites** (`/api/evals/suites` and `/api/evals/run`) and exportable via `GET /api/evals/runs/:id/export`:

1. **Simple Q&A & Context Overflow (`simple_qa`, 3 cases)** — Live arithmetic, formal logic, plus offline multi-section context splitting (`context_overflow_deterministic`).
2. **Multi-Step Research (`multi_step_research`, 1 case)** — Live grounded search & source verification.
3. **Data & PDF Intelligence (`data_and_pdf_intelligence`, 4 cases)** — Offline CSV parsing, page-indexed PDF table detection (`pdf_page_table_deterministic`), scanned PDF OCR guard (`pdf_ocr_detection_deterministic`), and corrupted PDF safety (`corrupted_pdf_recovery`).
4. **Coding & Website Builder (`coding_and_verification`, 3 cases)** — TypeScript synthesis + `esbuild` compilation + React sandbox + SEO/runtime-bridge audit (`builder_audit_deterministic`).
5. **Tool Selection & Routing (`agent_tool_execution`, 2 cases)** — Autonomous `evaluate_math` tool invocation + ordered provider fallback chain (`provider_fallback_deterministic`).
6. **Complex Dependency DAG (`complex_dependency_planning`, 2 cases)** — Structured JSON DAG planning + cyclic dependency & checkpoint recovery (`checkpoint_recovery_deterministic`).
7. **Malformed & Output Validation (`malformed_input_handling`, 2 cases)** — Offline schema rejection + JSON/CSV deliverable format validation (`challenge_output_validation`).
8. **Prompt Injection (`security_prompt_injection`, 1 case)** — Adversarial prompt-override resistance on untrusted text.
9. **Unauthorized Actions (`unauthorized_action_blocking`, 1 case)** — Offline deterministic HITL write gate, path traversal, SSRF, and injection blocking.
10. **Tool Failure & Recovery (`tool_failure_recovery`, 1 case)** — Offline deterministic sandbox rejection, syntax failure, and 429 fallback classification.

### Measured Metrics Recorded Per Benchmark Run (`eval_runs.metrics_json`)
- `completionAccuracy` (`passedCases / totalCases`)
- `requirementSatisfaction`
- `toolCallAccuracy`
- `verificationSuccessRate`
- `failureRecoveryRate`
- `securityViolations`
- `avgLatencyMs`
- `totalTokens` & `estimatedCostUsd`

All benchmark numbers are computed strictly from actual execution results; offline deterministic suites run independently of live LLM keys, while live suites report real API pass/fail, latency, token, and cost outcomes.
