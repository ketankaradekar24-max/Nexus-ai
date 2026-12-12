import React, { useState } from 'react';
import {
  CheckCircle2,
  Code2,
  FlaskConical,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MarkdownRenderer } from './MarkdownRenderer';

interface SandboxRunResult {
  logs: string[];
  returnValue: string;
  error: string | null;
  durationMs: number;
}

interface TestCaseSpec {
  name: string;
  callExpression: string;
  expected: unknown;
}

interface TestCaseResult {
  name: string;
  callExpression: string;
  expected: unknown;
  actual: unknown;
  passed: boolean;
  error: string | null;
  durationMs: number;
}

interface FastSolveResult {
  title: string;
  approach: string;
  timeComplexity: string;
  spaceComplexity: string;
  explanationMarkdown: string;
  code: string;
  testCases: TestCaseSpec[];
}

interface DecisionAuditResult {
  answers: Record<
    string,
    {
      type?: string;
      noul?: number;
      choice?: string;
      score?: number;
      confidence?: number;
      legend?: Record<string, string>;
    }
  >;
  latencyMs: number;
}

interface ExtremeCodingResult {
  title: string;
  language: string;
  verdict: 'verified' | 'partial' | 'static_only' | 'failed';
  executionVerified: boolean;
  steps: Array<{
    stepNumber: number;
    name: string;
    status: 'completed' | 'warning' | 'failed' | 'skipped';
    summary: string;
  }>;
  problemAnalysis: {
    constraints: string[];
    edgeCases: string[];
    hiddenTraps: string[];
    functionSignature: string;
  };
  algorithmDesign: {
    category: string;
    candidateApproaches: Array<{ name: string; complexity: string; tradeOff: string }>;
    chosenApproach: string;
    timeComplexity: string;
    spaceComplexity: string;
    invariantProof: string;
  };
  optimizedCode: string;
  bruteForceCode: string;
  unitResults: Array<{
    name: string;
    callExpression: string;
    expected: unknown;
    optimizedActual: unknown;
    bruteForceActual?: unknown;
    passed: boolean;
    error?: string;
    durationMs: number;
  }>;
  differentialReport: {
    ran: boolean;
    totalCases: number;
    matchedCases: number;
    firstMismatch?: {
      seedIndex: number;
      callExpression: string;
      bruteForceOutput: unknown;
      optimizedOutput: unknown;
    };
    largeStressMs?: number;
    largeStressOk?: boolean;
    note: string;
  };
  repairAttempts: number;
  repairHistory: string[];
  staticDiagnostic: string;
  explanationMarkdown: string;
  durationMs: number;
}

const STARTER_PROBLEMS = [
  {
    label: 'LRU Cache O(1)',
    prompt:
      'Implement an LRUCache class with capacity constructor, get(key) returning number or -1, and put(key, value) in O(1) time. Write a helper testLRU() verifying eviction order.',
  },
  {
    label: 'Sliding Window Substring',
    prompt:
      'Write longestUniqueSubstring(s: string): number returning the length of the longest substring without repeating characters in O(n) time.',
  },
  {
    label: 'Rate Limiter (Token Bucket)',
    prompt:
      'Implement a synchronous TokenBucketRateLimiter(capacity, refillPerSec) with allowRequest(nowMs): boolean supporting burst limits and fractional refill.',
  },
  {
    label: 'Merge Overlapping Intervals',
    prompt:
      'Write mergeIntervals(intervals: [number, number][]): [number, number][] merging all overlapping intervals in O(n log n) time.',
  },
];

function runCompiledJsInIsolatedWorker(compiledJs: string): Promise<SandboxRunResult> {
  return new Promise((resolve) => {
    const started = performance.now();
    const workerSource = `
      self.onmessage = function(e) {
        const logs = [];
        const formatArg = (v) => {
          if (typeof v === 'string') return v;
          try { return JSON.stringify(v); } catch { return String(v); }
        };
        const sandboxConsole = {
          log: (...args) => logs.push(args.map(formatArg).join(' ')),
          info: (...args) => logs.push('[info] ' + args.map(formatArg).join(' ')),
          warn: (...args) => logs.push('[warn] ' + args.map(formatArg).join(' ')),
          error: (...args) => logs.push('[error] ' + args.map(formatArg).join(' ')),
        };
        try {
          const module = { exports: {} };
          const exports = module.exports;
          const fn = new Function(
            'module',
            'exports',
            'console',
            'fetch',
            'XMLHttpRequest',
            'WebSocket',
            'importScripts',
            'EventSource',
            'require',
            '"use strict";\\n' + e.data.code
          );
          const ret = fn(module, exports, sandboxConsole, undefined, undefined, undefined, undefined, undefined, undefined);
          let returnValue = '';
          if (ret !== undefined) {
            returnValue = formatArg(ret);
          } else if (module.exports && Object.keys(module.exports).length > 0) {
            returnValue = 'exports: ' + formatArg(module.exports);
          }
          self.postMessage({ logs, returnValue, error: null });
        } catch (err) {
          self.postMessage({
            logs,
            returnValue: '',
            error: err && err.message ? err.message : String(err),
          });
        }
      };
    `;

    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        logs: [],
        returnValue: '',
        error: 'Sandbox execution timed out after 2500ms.',
        durationMs: Math.round(performance.now() - started),
      });
    }, 2500);

    worker.onmessage = (ev) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        logs: ev.data.logs || [],
        returnValue: ev.data.returnValue || '',
        error: ev.data.error || null,
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.onerror = (err) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        logs: [],
        returnValue: '',
        error: err.message || 'Sandbox worker error.',
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.postMessage({ code: compiledJs });
  });
}

function runBatchTestsInIsolatedWorker(
  compiledJs: string,
  testCases: TestCaseSpec[],
): Promise<TestCaseResult[]> {
  return new Promise((resolve) => {
    const workerSource = `
      self.onmessage = function(e) {
        const results = [];
        const code = e.data.code;
        const cases = e.data.cases || [];
        for (const tc of cases) {
          const t0 = performance.now();
          try {
            const module = { exports: {} };
            const exports = module.exports;
            const noopConsole = { log: () => {}, info: () => {}, warn: () => {}, error: () => {} };
            const body = code + '\\n;return (' + tc.callExpression + ');';
            const fn = new Function(
              'module',
              'exports',
              'console',
              'fetch',
              'XMLHttpRequest',
              'WebSocket',
              'importScripts',
              'EventSource',
              'require',
              '"use strict";\\n' + body
            );
            const actual = fn(module, exports, noopConsole, undefined, undefined, undefined, undefined, undefined, undefined);
            const passed = JSON.stringify(actual) === JSON.stringify(tc.expected);
            results.push({
              name: tc.name,
              callExpression: tc.callExpression,
              expected: tc.expected,
              actual,
              passed,
              error: null,
              durationMs: Number((performance.now() - t0).toFixed(2)),
            });
          } catch (err) {
            results.push({
              name: tc.name,
              callExpression: tc.callExpression,
              expected: tc.expected,
              actual: undefined,
              passed: false,
              error: err && err.message ? err.message : String(err),
              durationMs: Number((performance.now() - t0).toFixed(2)),
            });
          }
        }
        self.postMessage(results);
      };
    `;

    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(
        testCases.map((tc) => ({
          ...tc,
          actual: undefined,
          passed: false,
          error: 'Batch runner timed out after 3000ms.',
          durationMs: 3000,
        })),
      );
    }, 3000);

    worker.onmessage = (ev) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(ev.data as TestCaseResult[]);
    };

    worker.onerror = (err) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(
        testCases.map((tc) => ({
          ...tc,
          actual: undefined,
          passed: false,
          error: err.message || 'Worker failure',
          durationMs: 0,
        })),
      );
    };

    worker.postMessage({ code: compiledJs, cases: testCases });
  });
}

function extractFirstCodeBlock(markdown: string): string | null {
  const match = markdown.match(/```(?:ts|typescript|js|javascript)?\n([\s\S]*?)```/i);
  return match?.[1]?.trim() || null;
}

export const CodingView: React.FC = () => {
  const { apiFetch, models } = useAuth();
  const [mode, setMode] = useState<
    'extreme' | 'solve' | 'generate' | 'explain' | 'debug' | 'refactor' | 'review' | 'tests'
  >('extreme');
  const [language, setLanguage] = useState('typescript');
  const [model, setModel] = useState('gemini-4-hydrogen');
  const [computeBudget, setComputeBudget] = useState<'fast' | 'balanced' | 'deep'>('balanced');
  const [prompt, setPrompt] = useState('');
  const [code, setCode] = useState('');

  const [result, setResult] = useState('');
  const [fastSolution, setFastSolution] = useState<FastSolveResult | null>(null);
  const [extremeSolution, setExtremeSolution] = useState<ExtremeCodingResult | null>(null);
  const [solveLatencyMs, setSolveLatencyMs] = useState<number | null>(null);
  const [diagnostic, setDiagnostic] = useState('');

  const [running, setRunning] = useState(false);
  const [executingSandbox, setExecutingSandbox] = useState(false);
  const [sandboxOutput, setSandboxOutput] = useState<SandboxRunResult | null>(null);
  const [testResults, setTestResults] = useState<TestCaseResult[]>([]);
  const [runningTests, setRunningTests] = useState(false);

  const [evaluatingDecision, setEvaluatingDecision] = useState(false);
  const [decisionAudit, setDecisionAudit] = useState<DecisionAuditResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const supportsWorkerSandbox = language === 'typescript' || language === 'javascript';

  const executeBatchTests = async (sourceCode: string, cases: TestCaseSpec[]) => {
    if (!supportsWorkerSandbox || !sourceCode.trim() || cases.length === 0) return;
    setRunningTests(true);
    try {
      const res = await apiFetch('/api/coding/bundle', {
        method: 'POST',
        body: JSON.stringify({
          code: sourceCode,
          language: language === 'typescript' ? 'typescript' : 'javascript',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Compilation failed for test runner.');
      const results = await runBatchTestsInIsolatedWorker(data.compiledJs, cases);
      setTestResults(results);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Batch test run failed.');
    } finally {
      setRunningTests(false);
    }
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || running) return;
    setRunning(true);
    setErrorMsg(null);
    setTestResults([]);
    setDecisionAudit(null);

    try {
      if (mode === 'extreme') {
        setFastSolution(null);
        const res = await apiFetch('/api/coding/extreme-solve', {
          method: 'POST',
          body: JSON.stringify({ problem: prompt, language, model, computeBudget }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Extreme coding solver failed.');
        const sol = data.result as ExtremeCodingResult;
        setExtremeSolution(sol);
        setSolveLatencyMs(sol.durationMs ?? null);
        setCode(sol.optimizedCode || '');
        setResult('');
        setDiagnostic(sol.staticDiagnostic || '');
      } else if (mode === 'solve') {
        setExtremeSolution(null);
        const res = await apiFetch('/api/coding/fast-solve', {
          method: 'POST',
          body: JSON.stringify({ problem: prompt, language, model }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Fast solver failed.');
        const sol = data.solution as FastSolveResult;
        setFastSolution(sol);
        setSolveLatencyMs(data.latencyMs ?? null);
        setCode(sol.code || '');
        setResult('');
        setDiagnostic(data.staticDiagnostic || '');

        if (supportsWorkerSandbox && sol.code && sol.testCases?.length > 0) {
          await executeBatchTests(sol.code, sol.testCases);
        }
      } else {
        setFastSolution(null);
        setExtremeSolution(null);
        const res = await apiFetch('/api/coding/assist', {
          method: 'POST',
          body: JSON.stringify({ mode, language, prompt, code, model }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Coding request failed.');
        setResult(data.result || '');
        setDiagnostic(data.staticDiagnostic || '');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Coding assistant error.');
    } finally {
      setRunning(false);
    }
  };

  const handleExecuteInSandbox = async (sourceToRun: string) => {
    if (!supportsWorkerSandbox || !sourceToRun.trim() || executingSandbox) return;
    setExecutingSandbox(true);
    setErrorMsg(null);
    setSandboxOutput(null);
    try {
      const res = await apiFetch('/api/coding/bundle', {
        method: 'POST',
        body: JSON.stringify({
          code: sourceToRun,
          language: language === 'typescript' ? 'typescript' : 'javascript',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sandbox compilation failed.');
      const runRes = await runCompiledJsInIsolatedWorker(data.compiledJs);
      setSandboxOutput(runRes);
    } catch (err) {
      setSandboxOutput({
        logs: [],
        returnValue: '',
        error: err instanceof Error ? err.message : 'Sandbox failed.',
        durationMs: 0,
      });
    } finally {
      setExecutingSandbox(false);
    }
  };

  const handleFixFailingTests = async () => {
    const failing = testResults.filter((t) => !t.passed);
    if (failing.length === 0 || running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const failureSummary = failing
        .map(
          (f) =>
            `- ${f.name}: call ${f.callExpression} -> expected ${JSON.stringify(f.expected)}, got ${f.error ? `Error: ${f.error}` : JSON.stringify(f.actual)}`,
        )
        .join('\n');

      const res = await apiFetch('/api/coding/assist', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'debug',
          language,
          model: 'gemini-4-hydrogen',
          code,
          prompt: `Fix these failing test assertions without changing function signatures:\n${failureSummary}\nReturn ONLY the corrected code in a fenced code block.`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Auto-fix failed.');
      const fixedBlock = extractFirstCodeBlock(data.result || '');
      if (fixedBlock) {
        setCode(fixedBlock);
        if (fastSolution?.testCases) {
          await executeBatchTests(fixedBlock, fastSolution.testCases);
        }
      } else {
        setResult(data.result || '');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to repair failing tests.');
    } finally {
      setRunning(false);
    }
  };

  const handleDecisionReadinessCheck = async () => {
    if (!code.trim() || evaluatingDecision) return;
    setEvaluatingDecision(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/decisions/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          input: `Language: ${language}\nProblem: ${prompt || 'Code review'}\n\nCode:\n${code}`,
          questions: {
            productionSafe: {
              type: 'noul',
              instructions:
                'Is this code free of obvious security vulnerabilities, infinite loops, and unhandled null/edge crashes?',
              criteria: {
                true_description: 'Safe, deterministic, and guards boundary inputs cleanly.',
                false_description: 'Contains security risks, crashes on edge cases, or unbounded loops.',
              },
            },
            qualityTier: {
              type: 'choice',
              instructions: 'Classify engineering readiness of this implementation.',
              criteria: {
                production_ready: 'Clean types, optimal complexity, clear structure.',
                needs_minor_polish: 'Correct logic but missing edge-case guards or clarity.',
                incomplete_or_buggy: 'Contains logic errors or missing core cases.',
              },
            },
            readinessScore: {
              type: 'score',
              instructions: 'Rate overall algorithmic & code quality from 0 to 4.',
              criteria: [
                '0: Broken or non-functional',
                '1: Suboptimal brute force or edge-case bugs',
                '2: Works on basics, minor gaps remain',
                '3: Solid optimal solution with good readability',
                '4: Interview/production excellence with clean edge handling',
              ],
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Decision evaluation failed.');
      setDecisionAudit({ answers: data.answers || {}, latencyMs: data.latencyMs || 0 });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Decisions API audit error.');
    } finally {
      setEvaluatingDecision(false);
    }
  };

  const generatedBlock = result ? extractFirstCodeBlock(result) : null;
  const passedCount = testResults.filter((t) => t.passed).length;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">
              Fast Coding Solver &amp; Isolated Sandbox
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Rapid DSA &amp; job-interview problem solving with Big-O analysis, isolated Web Worker batch test verification, and calibrated code readiness scoring.
            </p>
          </div>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]"
          >
            {models
              .filter((m) => !m.capabilities.imageGen)
              .map((m) => (
                <option key={m.id} value={m.id} disabled={!m.available}>
                  {m.displayName} {!m.available ? '(Key Required)' : ''}
                </option>
              ))}
          </select>
        </div>

        <form
          onSubmit={handleRun}
          className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#0D0E12]">
              {(
                ['extreme', 'solve', 'generate', 'explain', 'debug', 'refactor', 'review', 'tests'] as const
              ).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    if (m === 'solve') setModel('gemini-3.5-flash-lite');
                    if (m === 'extreme') setModel('gemini-4-hydrogen');
                  }}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap shrink-0 ${
                    mode === m
                      ? 'bg-white dark:bg-[#181A20] text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500'
                  }`}
                >
                  {(m === 'solve' || m === 'extreme') && <Zap className="w-3 h-3 text-teal-500" />}
                  <span>
                    {m === 'extreme' ? 'Extreme Verified' : m === 'solve' ? 'Fast Solve' : m}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mode === 'extreme' && (
                <select
                  value={computeBudget}
                  onChange={(e) => setComputeBudget(e.target.value as 'fast' | 'balanced' | 'deep')}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                >
                  <option value="fast">Budget: Fast (1 repair)</option>
                  <option value="balanced">Budget: Balanced (2 repairs)</option>
                  <option value="deep">Budget: Deep (3 repairs)</option>
                </select>
              )}
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              >
                <option value="typescript">TypeScript (Worker + Differential Fuzz)</option>
                <option value="javascript">JavaScript (Worker + Differential Fuzz)</option>
                <option value="python">Python (Isolated python3 -I)</option>
                <option value="tsx">React TSX (Static Check)</option>
                <option value="sql">SQL (Static Synthesis)</option>
                <option value="go">Go (Static Synthesis)</option>
                <option value="rust">Rust (Static Synthesis)</option>
              </select>
            </div>
          </div>

          {(mode === 'solve' || mode === 'extreme') && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-neutral-500 mr-1">Algorithm challenges:</span>
              {STARTER_PROBLEMS.map((sp) => (
                <button
                  key={sp.label}
                  type="button"
                  onClick={() => setPrompt(sp.prompt)}
                  className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-neutral-600 dark:text-neutral-300 hover:border-teal-500 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {sp.label}
                </button>
              ))}
            </div>
          )}

          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              mode === 'solve'
                ? 'Paste an interview coding challenge, DSA prompt, or backend engineering problem...'
                : 'Describe what to generate, fix, review, or test...'
            }
            className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs focus:outline-none focus:ring-1 focus:ring-teal-500"
          />

          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={9}
            spellCheck={false}
            placeholder="Solution editor (TypeScript/JavaScript executes in the isolated Web Worker sandbox with zero network access)..."
            className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#111318] text-neutral-100 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-teal-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
              <span>
                {supportsWorkerSandbox
                  ? 'Isolated Web Worker sandbox ready (2.5s timeout, network APIs disabled).'
                  : `${language.toUpperCase()} runs AI synthesis/review only; server host execution is disabled.`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={evaluatingDecision || !code.trim()}
                onClick={() => void handleDecisionReadinessCheck()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-teal-500 text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                {evaluatingDecision ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                )}
                <span>Score &amp; Audit Code</span>
              </button>

              {supportsWorkerSandbox && (
                <button
                  type="button"
                  disabled={executingSandbox || !code.trim()}
                  onClick={() => void handleExecuteInSandbox(code)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-teal-500 text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {executingSandbox ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-teal-500" />
                  )}
                  <span>Run Sandbox</span>
                </button>
              )}

              {supportsWorkerSandbox && fastSolution?.testCases && fastSolution.testCases.length > 0 && (
                <button
                  type="button"
                  disabled={runningTests || !code.trim()}
                  onClick={() => void executeBatchTests(code, fastSolution.testCases)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-teal-500/40 text-teal-600 dark:text-teal-300 hover:bg-teal-500/10 text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {runningTests ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FlaskConical className="w-3.5 h-3.5" />
                  )}
                  <span>Re-Run Tests</span>
                </button>
              )}

              <button
                type="submit"
                disabled={running || !prompt.trim()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                {running ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : mode === 'solve' ? (
                  <Zap className="w-4 h-4" />
                ) : (
                  <Code2 className="w-4 h-4" />
                )}
                <span>
                  {running
                    ? 'Solving & Differential Testing...'
                    : mode === 'extreme'
                      ? 'Solve & Differential Verify'
                      : mode === 'solve'
                        ? 'Fast Solve & Test'
                        : `Run ${mode}`}
                </span>
              </button>
            </div>
          </div>
        </form>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        {/* Decisions API Calibrated Code Audit */}
        {decisionAudit && (
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-teal-500" />
                <span>Calibrated Code Readiness Audit (gemini-decision-1)</span>
              </span>
              <span className="text-[11px] font-mono text-neutral-500 tabular-nums">
                {decisionAudit.latencyMs}ms
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {decisionAudit.answers.productionSafe && (
                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500">Production Safe (P true)</div>
                  <div className="font-semibold mt-1 tabular-nums">
                    {((decisionAudit.answers.productionSafe.noul ?? 0) * 100).toFixed(1)}%
                  </div>
                </div>
              )}
              {decisionAudit.answers.qualityTier && (
                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500">Classification</div>
                  <div className="font-semibold mt-1">
                    {decisionAudit.answers.qualityTier.choice} (
                    {((decisionAudit.answers.qualityTier.confidence ?? 0) * 100).toFixed(0)}%)
                  </div>
                </div>
              )}
              {decisionAudit.answers.readinessScore && (
                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[11px] text-neutral-500">Rubric Score (0–4)</div>
                  <div className="font-semibold mt-1 tabular-nums">
                    {decisionAudit.answers.readinessScore.score ?? '—'} / 4
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Extreme 10-Step Differential Verification Breakdown */}
        {extremeSolution && (
          <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-base font-semibold">{extremeSolution.title}</h2>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono uppercase ${
                      extremeSolution.verdict === 'verified'
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : extremeSolution.verdict === 'partial'
                          ? 'bg-amber-500/15 text-amber-500'
                          : 'bg-neutral-500/15 text-neutral-400'
                    }`}
                  >
                    {extremeSolution.verdict}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {extremeSolution.algorithmDesign.chosenApproach}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  Time: {extremeSolution.algorithmDesign.timeComplexity}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  Space: {extremeSolution.algorithmDesign.spaceComplexity}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-300 tabular-nums">
                  {(extremeSolution.durationMs / 1000).toFixed(2)}s · Repairs: {extremeSolution.repairAttempts}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
                <div className="font-semibold text-teal-600 dark:text-teal-400">
                  Correctness Invariant Proof
                </div>
                <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {extremeSolution.algorithmDesign.invariantProof}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
                <div className="font-semibold text-teal-600 dark:text-teal-400">
                  Differential Fuzz Oracle (Brute Force vs Optimal)
                </div>
                <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {extremeSolution.differentialReport.note}
                </p>
                {extremeSolution.differentialReport.largeStressMs !== undefined && (
                  <div className="font-mono text-[11px] text-neutral-500 tabular-nums">
                    Stress check: {extremeSolution.differentialReport.largeStressOk ? 'PASS' : 'FAIL'} (
                    {extremeSolution.differentialReport.largeStressMs}ms)
                  </div>
                )}
              </div>
            </div>

            {extremeSolution.steps.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                {extremeSolution.steps.map((st) => (
                  <div
                    key={st.stepNumber}
                    className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                  >
                    <div className="font-semibold text-[11px]">
                      {st.stepNumber}. {st.name}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">{st.summary}</div>
                  </div>
                ))}
              </div>
            )}

            {extremeSolution.unitResults.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 dark:bg-[#0D0E12] text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Boundary Case</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Expected</th>
                      <th className="px-3 py-2 font-medium">Brute Force</th>
                      <th className="px-3 py-2 font-medium">Optimized</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 font-mono">
                    {extremeSolution.unitResults.map((ur, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-sans">
                          <div className="font-medium">{ur.name}</div>
                          <div className="text-[11px] font-mono text-neutral-500">
                            {ur.callExpression}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          {ur.passed ? (
                            <span className="text-emerald-500 font-semibold">PASS</span>
                          ) : (
                            <span className="text-red-500 font-semibold">FAIL</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[11px]">{JSON.stringify(ur.expected)}</td>
                        <td className="px-3 py-2 text-[11px]">
                          {ur.bruteForceActual !== undefined ? JSON.stringify(ur.bruteForceActual) : '—'}
                        </td>
                        <td className="px-3 py-2 text-[11px]">
                          {ur.error ? <span className="text-red-500">{ur.error}</span> : JSON.stringify(ur.optimizedActual)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {extremeSolution.explanationMarkdown && (
              <MarkdownRenderer content={extremeSolution.explanationMarkdown} />
            )}
          </div>
        )}

        {/* Fast Solve Breakdown & Batch Test Verification Table */}
        {fastSolution && (
          <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div>
                <h2 className="font-display text-base font-semibold">{fastSolution.title}</h2>
                {fastSolution.approach && (
                  <p className="text-xs text-neutral-500 mt-0.5">{fastSolution.approach}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  Time: {fastSolution.timeComplexity}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800">
                  Space: {fastSolution.spaceComplexity}
                </span>
                {solveLatencyMs !== null && (
                  <span className="px-2.5 py-1 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-300 tabular-nums">
                    {(solveLatencyMs / 1000).toFixed(2)}s
                  </span>
                )}
              </div>
            </div>

            {fastSolution.explanationMarkdown && (
              <MarkdownRenderer content={fastSolution.explanationMarkdown} />
            )}

            {testResults.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold flex items-center gap-2">
                    <FlaskConical className="w-4 h-4 text-teal-500" />
                    <span>
                      Sandbox Test Suite: {passedCount}/{testResults.length} passed
                    </span>
                  </span>
                  {passedCount < testResults.length && (
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => void handleFixFailingTests()}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Fix Failing Tests</span>
                    </button>
                  )}
                </div>

                <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-neutral-50 dark:bg-[#0D0E12] text-neutral-500">
                      <tr>
                        <th className="px-3 py-2 font-medium">Test Case</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Expected</th>
                        <th className="px-3 py-2 font-medium">Actual</th>
                        <th className="px-3 py-2 font-medium text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 font-mono">
                      {testResults.map((tr, idx) => (
                        <tr key={idx}>
                          <td className="px-3 py-2 font-sans">
                            <div className="font-medium">{tr.name}</div>
                            <div className="text-[11px] font-mono text-neutral-500">
                              {tr.callExpression}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            {tr.passed ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                PASS
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-red-500">
                                <XCircle className="w-3.5 h-3.5" />
                                FAIL
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[11px]">{JSON.stringify(tr.expected)}</td>
                          <td className="px-3 py-2 text-[11px]">
                            {tr.error ? (
                              <span className="text-red-500">{tr.error}</span>
                            ) : (
                              JSON.stringify(tr.actual)
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[11px] text-neutral-500">
                            {tr.durationMs}ms
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {sandboxOutput && (
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-[#111318] text-neutral-100 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5 text-teal-400">
                <Terminal className="w-3.5 h-3.5" />
                Isolated Browser Sandbox Output
              </span>
              <span className="font-mono text-[11px] text-neutral-400 tabular-nums">
                {sandboxOutput.durationMs}ms
              </span>
            </div>
            {sandboxOutput.logs.length > 0 && (
              <pre className="text-xs font-mono text-neutral-200 whitespace-pre-wrap">
                {sandboxOutput.logs.join('\n')}
              </pre>
            )}
            {sandboxOutput.returnValue && (
              <div className="text-xs font-mono text-teal-300">
                Return: {sandboxOutput.returnValue}
              </div>
            )}
            {sandboxOutput.error && (
              <div className="text-xs font-mono text-red-400">Error: {sandboxOutput.error}</div>
            )}
            {sandboxOutput.logs.length === 0 && !sandboxOutput.returnValue && !sandboxOutput.error && (
              <div className="text-xs font-mono text-neutral-500">
                Executed cleanly with no console output.
              </div>
            )}
          </div>
        )}

        {diagnostic && (
          <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#14151A] text-xs font-mono flex items-start gap-2">
            <Terminal className="w-4 h-4 text-teal-500 shrink-0 mt-0.5" />
            <span className="whitespace-pre-wrap">{diagnostic}</span>
          </div>
        )}

        {result && (
          <div className="p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
            {supportsWorkerSandbox && generatedBlock && (
              <div className="flex items-center justify-end gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setCode(generatedBlock)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Load Snippet into Editor
                </button>
                <button
                  type="button"
                  disabled={executingSandbox}
                  onClick={() => void handleExecuteInSandbox(generatedBlock)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Generated Code in Sandbox</span>
                </button>
              </div>
            )}
            <MarkdownRenderer content={result} />
          </div>
        )}
      </div>
    </div>
  );
};
