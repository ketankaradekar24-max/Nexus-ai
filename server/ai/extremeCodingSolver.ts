import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import esbuild from 'esbuild';
import { z } from 'zod';
import { executeWithModelRouting } from './modelRouter.ts';
import { parseStructuredJson, scrubSecrets } from './securityGuard.ts';
import { detectSandboxCapabilities } from './specialistSolvers.ts';

export interface IsolatedRunResult {
  ok: boolean;
  value?: unknown;
  logs: string[];
  error?: string;
  durationMs: number;
}

export interface AdversarialCaseResult {
  name: string;
  callExpression: string;
  expected: unknown;
  optimizedActual: unknown;
  bruteForceActual?: unknown;
  passed: boolean;
  matchesBruteForce?: boolean;
  error?: string;
  durationMs: number;
}

export interface DifferentialCaseMismatch {
  seedIndex: number;
  callExpression: string;
  bruteForceOutput: unknown;
  optimizedOutput: unknown;
  bruteForceError?: string;
  optimizedError?: string;
}

export interface DifferentialReport {
  ran: boolean;
  totalCases: number;
  matchedCases: number;
  firstMismatch?: DifferentialCaseMismatch;
  largeStressMs?: number;
  largeStressOk?: boolean;
  largeStressError?: string;
  note: string;
}

export interface ExtremeCodingStepTrace {
  stepNumber: number;
  name: string;
  status: 'completed' | 'warning' | 'failed' | 'skipped';
  summary: string;
}

export interface ExtremeCodingResult {
  title: string;
  language: string;
  verdict: 'verified' | 'partial' | 'static_only' | 'failed';
  executionVerified: boolean;
  steps: ExtremeCodingStepTrace[];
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
  unitResults: AdversarialCaseResult[];
  differentialReport: DifferentialReport;
  repairAttempts: number;
  repairHistory: string[];
  staticDiagnostic: string;
  explanationMarkdown: string;
  durationMs: number;
}

// Strict isolated Node worker_threads + vm.createContext runner (no require/fs/net/process inside sandbox)
export async function runJsSnippetInWorker(
  compiledJs: string,
  evalExpression: string,
  timeoutMs = 1500,
): Promise<IsolatedRunResult> {
  const started = Date.now();
  const workerScript = `
    const { parentPort, workerData } = require('node:worker_threads');
    const vm = require('node:vm');
    const logs = [];
    const safeFormat = (v) => {
      if (typeof v === 'string') return v;
      try { return JSON.stringify(v); } catch { return String(v); }
    };
    const sandbox = Object.create(null);
    sandbox.console = {
      log: (...a) => logs.push(a.map(safeFormat).join(' ')),
      warn: (...a) => logs.push('[warn] ' + a.map(safeFormat).join(' ')),
      error: (...a) => logs.push('[error] ' + a.map(safeFormat).join(' ')),
    };
    sandbox.Math = Math;
    sandbox.Number = Number;
    sandbox.String = String;
    sandbox.Boolean = Boolean;
    sandbox.Array = Array;
    sandbox.Object = Object;
    sandbox.Map = Map;
    sandbox.Set = Set;
    sandbox.WeakMap = WeakMap;
    sandbox.WeakSet = WeakSet;
    sandbox.JSON = JSON;
    sandbox.BigInt = BigInt;
    sandbox.Int32Array = Int32Array;
    sandbox.Float64Array = Float64Array;
    sandbox.Uint32Array = Uint32Array;
    sandbox.Uint8Array = Uint8Array;
    sandbox.Error = Error;
    sandbox.TypeError = TypeError;
    sandbox.RangeError = RangeError;
    sandbox.RegExp = RegExp;
    sandbox.Date = Date;
    sandbox.isNaN = isNaN;
    sandbox.isFinite = isFinite;
    sandbox.parseInt = parseInt;
    sandbox.parseFloat = parseFloat;
    sandbox.module = { exports: {} };
    sandbox.exports = sandbox.module.exports;

    const context = vm.createContext(sandbox);
    try {
      const fullSource = '"use strict";\\n' + workerData.code + '\\n;(' + workerData.expr + ')';
      const val = vm.runInContext(fullSource, context, { timeout: workerData.timeoutMs });
      let serialized;
      try {
        serialized = val === undefined ? null : JSON.parse(JSON.stringify(val));
      } catch {
        serialized = String(val);
      }
      parentPort.postMessage({ ok: true, value: serialized, logs });
    } catch (err) {
      parentPort.postMessage({
        ok: false,
        logs,
        error: err && err.message ? err.message : String(err),
      });
    }
  `;

  return new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(workerScript, {
      eval: true,
      workerData: { code: compiledJs, expr: evalExpression, timeoutMs },
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
      },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      resolve({
        ok: false,
        logs: [],
        error: `Execution timed out after ${timeoutMs}ms (possible infinite loop or excessive complexity).`,
        durationMs: Date.now() - started,
      });
    }, timeoutMs + 150);

    worker.on('message', (msg: { ok: boolean; value?: unknown; logs?: string[]; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve({
        ok: msg.ok,
        value: msg.value,
        logs: msg.logs || [],
        error: msg.error,
        durationMs: Date.now() - started,
      });
    });

    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve({
        ok: false,
        logs: [],
        error: err.message || 'Worker runtime error.',
        durationMs: Date.now() - started,
      });
    });
  });
}

// Run multiple expressions in ONE compiled worker pass for high-speed batch + differential verification
export async function runJsBatchInWorker(
  compiledJs: string,
  expressions: string[],
  timeoutMs = 2000,
): Promise<{
  ok: boolean;
  results: Array<{ ok: boolean; value?: unknown; error?: string; durationMs: number }>;
  error?: string;
}> {
  const workerScript = `
    const { parentPort, workerData } = require('node:worker_threads');
    const vm = require('node:vm');
    const sandbox = Object.create(null);
    sandbox.console = { log: () => {}, warn: () => {}, error: () => {} };
    sandbox.Math = Math;
    sandbox.Number = Number;
    sandbox.String = String;
    sandbox.Boolean = Boolean;
    sandbox.Array = Array;
    sandbox.Object = Object;
    sandbox.Map = Map;
    sandbox.Set = Set;
    sandbox.JSON = JSON;
    sandbox.BigInt = BigInt;
    sandbox.Int32Array = Int32Array;
    sandbox.Float64Array = Float64Array;
    sandbox.Uint32Array = Uint32Array;
    sandbox.Uint8Array = Uint8Array;
    sandbox.Error = Error;
    sandbox.TypeError = TypeError;
    sandbox.RangeError = RangeError;
    sandbox.RegExp = RegExp;
    sandbox.isNaN = isNaN;
    sandbox.isFinite = isFinite;
    sandbox.parseInt = parseInt;
    sandbox.parseFloat = parseFloat;
    sandbox.module = { exports: {} };
    sandbox.exports = sandbox.module.exports;

    const context = vm.createContext(sandbox);
    try {
      vm.runInContext('"use strict";\\n' + workerData.code, context, { timeout: workerData.timeoutMs });
    } catch (err) {
      parentPort.postMessage({ ok: false, results: [], error: 'Compile/init error: ' + (err && err.message ? err.message : String(err)) });
      process.exit(0);
    }

    const out = [];
    for (const expr of workerData.expressions) {
      const t0 = Date.now();
      try {
        const val = vm.runInContext('(' + expr + ')', context, { timeout: 500 });
        let serialized;
        try {
          serialized = val === undefined ? null : JSON.parse(JSON.stringify(val));
        } catch {
          serialized = String(val);
        }
        out.push({ ok: true, value: serialized, durationMs: Date.now() - t0 });
      } catch (err) {
        out.push({ ok: false, error: err && err.message ? err.message : String(err), durationMs: Date.now() - t0 });
      }
    }
    parentPort.postMessage({ ok: true, results: out });
  `;

  return new Promise((resolve) => {
    let settled = false;
    const worker = new Worker(workerScript, {
      eval: true,
      workerData: { code: compiledJs, expressions, timeoutMs },
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
      },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      resolve({
        ok: false,
        results: [],
        error: `Batch worker timed out after ${timeoutMs}ms.`,
      });
    }, timeoutMs + 250);

    worker.on('message', (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(msg as { ok: boolean; results: Array<{ ok: boolean; value?: unknown; error?: string; durationMs: number }>; error?: string });
    });

    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve({ ok: false, results: [], error: err.message || 'Worker crashed.' });
    });
  });
}

// Optional isolated Python3 syntax check & safe execution with network/subprocess modules blocked
export async function runPythonBatchIsolated(
  pythonCode: string,
  expressions: string[],
  timeoutMs = 1500,
): Promise<{
  ok: boolean;
  results: Array<{ ok: boolean; value?: unknown; error?: string }>;
  error?: string;
}> {
  const caps = detectSandboxCapabilities();
  if (!caps.python3Available) {
    return { ok: false, results: [], error: 'python3 runtime is not installed on host.' };
  }
  const harness = `
import json, sys, builtins
# Block dangerous network/process modules before running untrusted code
for mod in ('socket', 'http', 'urllib', 'subprocess', 'ctypes', 'multiprocessing', 'shutil'):
    sys.modules[mod] = None

ns = {}
try:
    exec(${JSON.stringify(pythonCode)}, ns)
except Exception as e:
    print(json.dumps({"ok": False, "error": str(e), "results": []}))
    sys.exit(0)

out = []
for expr in ${JSON.stringify(expressions)}:
    try:
        val = eval(expr, ns)
        out.append({"ok": True, "value": val})
    except Exception as e:
        out.append({"ok": False, "error": str(e)})

print(json.dumps({"ok": True, "results": out}))
`;

  return new Promise((resolve) => {
    const child = spawn('python3', ['-I', '-'], {
      env: { PATH: '/usr/bin:/bin' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let killed = false;

    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGKILL');
      resolve({ ok: false, results: [], error: `Python sandbox timed out after ${timeoutMs}ms.` });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.on('close', () => {
      if (killed) return;
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve(parsed);
      } catch {
        resolve({
          ok: false,
          results: [],
          error: stderr.trim() || stdout.trim() || 'Python execution produced invalid output.',
        });
      }
    });

    child.stdin.write(harness);
    child.stdin.end();
  });
}

export async function runDifferentialTsJsVerification(params: {
  language: 'typescript' | 'javascript';
  optimizedCode: string;
  bruteForceCode: string;
  unitCases: Array<{ name: string; callExpression: string; expected: unknown }>;
  fuzzCalls: string[];
  largeStressExpression?: string;
}): Promise<{
  compiledOk: boolean;
  compileError?: string;
  unitResults: AdversarialCaseResult[];
  differentialReport: DifferentialReport;
}> {
  const loader = params.language === 'typescript' ? 'ts' : 'js';
  let compiledOpt = '';
  let compiledBrute = '';

  try {
    const tOpt = await esbuild.transform(params.optimizedCode, {
      loader,
      format: 'cjs',
      target: 'es2020',
    });
    compiledOpt = tOpt.code;
  } catch (err) {
    return {
      compiledOk: false,
      compileError: `Optimized solution compile error: ${err instanceof Error ? err.message : String(err)}`,
      unitResults: [],
      differentialReport: {
        ran: false,
        totalCases: 0,
        matchedCases: 0,
        note: 'Skipped differential verification because optimized solution failed compilation.',
      },
    };
  }

  let bruteCompiledOk = false;
  if (params.bruteForceCode.trim()) {
    try {
      const tBrute = await esbuild.transform(params.bruteForceCode, {
        loader,
        format: 'cjs',
        target: 'es2020',
      });
      compiledBrute = tBrute.code;
      bruteCompiledOk = true;
    } catch {
      bruteCompiledOk = false;
    }
  }

  // 1. Run unit & boundary test cases on optimized (and brute-force when compiled)
  const unitExprs = params.unitCases.map((c) => c.callExpression);
  const optUnitBatch = await runJsBatchInWorker(compiledOpt, unitExprs, 2000);
  const bruteUnitBatch =
    bruteCompiledOk && unitExprs.length > 0
      ? await runJsBatchInWorker(compiledBrute, unitExprs, 2000)
      : null;

  const unitResults: AdversarialCaseResult[] = params.unitCases.map((tc, i) => {
    const optR = optUnitBatch.results[i];
    const bruteR = bruteUnitBatch?.results[i];
    if (!optUnitBatch.ok || !optR) {
      return {
        name: tc.name,
        callExpression: tc.callExpression,
        expected: tc.expected,
        optimizedActual: undefined,
        passed: false,
        error: optUnitBatch.error || 'Worker failure',
        durationMs: 0,
      };
    }
    const optStr = JSON.stringify(optR.value);
    const expStr = JSON.stringify(tc.expected);
    const bruteStr = bruteR?.ok ? JSON.stringify(bruteR.value) : undefined;
    const matchesExpected = optR.ok && optStr === expStr;
    const matchesBrute = bruteR?.ok ? optR.ok && optStr === bruteStr : undefined;
    return {
      name: tc.name,
      callExpression: tc.callExpression,
      expected: tc.expected,
      optimizedActual: optR.value,
      bruteForceActual: bruteR?.value,
      passed: matchesExpected,
      matchesBruteForce: matchesBrute,
      error: optR.error,
      durationMs: optR.durationMs,
    };
  });

  // 2. Differential fuzz verification: compare Brute-Force Oracle vs Optimized on seeded fuzz inputs
  let differentialReport: DifferentialReport = {
    ran: false,
    totalCases: 0,
    matchedCases: 0,
    note: 'No brute-force oracle or fuzz expressions provided.',
  };

  if (bruteCompiledOk && params.fuzzCalls.length > 0) {
    const [optFuzz, bruteFuzz] = await Promise.all([
      runJsBatchInWorker(compiledOpt, params.fuzzCalls, 2500),
      runJsBatchInWorker(compiledBrute, params.fuzzCalls, 2500),
    ]);

    if (!optFuzz.ok || !bruteFuzz.ok) {
      differentialReport = {
        ran: true,
        totalCases: params.fuzzCalls.length,
        matchedCases: 0,
        firstMismatch: {
          seedIndex: 0,
          callExpression: params.fuzzCalls[0] || '',
          bruteForceOutput: undefined,
          optimizedOutput: undefined,
          bruteForceError: bruteFuzz.error,
          optimizedError: optFuzz.error,
        },
        note: `Differential worker aborted: ${optFuzz.error || bruteFuzz.error}`,
      };
    } else {
      let matchedCases = 0;
      let firstMismatch: DifferentialCaseMismatch | undefined;

      for (let i = 0; i < params.fuzzCalls.length; i++) {
        const o = optFuzz.results[i];
        const b = bruteFuzz.results[i];
        const same =
          Boolean(o?.ok) &&
          Boolean(b?.ok) &&
          JSON.stringify(o.value) === JSON.stringify(b.value);
        if (same) {
          matchedCases++;
        } else if (!firstMismatch) {
          firstMismatch = {
            seedIndex: i,
            callExpression: params.fuzzCalls[i],
            bruteForceOutput: b?.value,
            optimizedOutput: o?.value,
            bruteForceError: b?.error,
            optimizedError: o?.error,
          };
        }
      }

      differentialReport = {
        ran: true,
        totalCases: params.fuzzCalls.length,
        matchedCases,
        firstMismatch,
        note:
          matchedCases === params.fuzzCalls.length
            ? `Passed ${matchedCases}/${params.fuzzCalls.length} differential brute-force vs optimized tests.`
            : `Mismatch detected at fuzz case #${firstMismatch?.seedIndex ?? 0}: brute force returned ${JSON.stringify(firstMismatch?.bruteForceOutput)} while optimized returned ${JSON.stringify(firstMismatch?.optimizedOutput)}.`,
      };
    }
  }

  // 3. Large-N performance stress check on optimized code only
  if (params.largeStressExpression?.trim()) {
    const stressRes = await runJsSnippetInWorker(
      compiledOpt,
      params.largeStressExpression.trim(),
      1500,
    );
    differentialReport.largeStressMs = stressRes.durationMs;
    differentialReport.largeStressOk = stressRes.ok;
    if (!stressRes.ok) {
      differentialReport.largeStressError = stressRes.error;
    }
  }

  return {
    compiledOk: true,
    unitResults,
    differentialReport,
  };
}

const ExtremeSynthesisSchema = z.object({
  title: z.string().min(2).max(180),
  problemAnalysis: z.object({
    constraints: z.array(z.string()).default([]),
    edgeCases: z.array(z.string()).default([]),
    hiddenTraps: z.array(z.string()).default([]),
    functionSignature: z.string().default('solve(...)'),
  }),
  algorithmDesign: z.object({
    category: z.string(),
    candidateApproaches: z
      .array(
        z.object({
          name: z.string(),
          complexity: z.string(),
          tradeOff: z.string(),
        }),
      )
      .default([]),
    chosenApproach: z.string(),
    timeComplexity: z.string(),
    spaceComplexity: z.string(),
    invariantProof: z.string(),
  }),
  optimizedCode: z.string().min(10),
  bruteForceCode: z.string().default(''),
  unitCases: z
    .array(
      z.object({
        name: z.string(),
        callExpression: z.string(),
        expected: z.unknown(),
      }),
    )
    .default([]),
  fuzzCalls: z.array(z.string()).default([]),
  largeStressExpression: z.string().default(''),
  explanationMarkdown: z.string().default(''),
});

export async function solveExtremeCodingProblem(params: {
  userId: number;
  problem: string;
  language?: string;
  model?: string;
  computeBudget?: 'fast' | 'balanced' | 'deep';
}): Promise<ExtremeCodingResult> {
  const started = Date.now();
  const lang = (params.language || 'typescript').toLowerCase();
  const isTsJs = lang === 'typescript' || lang === 'javascript';
  const budget = params.computeBudget || 'balanced';
  const maxRepairs = budget === 'deep' ? 3 : budget === 'fast' ? 1 : 2;
  const preferredModel = params.model || 'gemini-4-hydrogen';

  const steps: ExtremeCodingStepTrace[] = [];
  const repairHistory: string[] = [];

  const synthPrompt = `You are an ICPC World Finals / Principal Algorithms Engineer inside NEXUS AI.
Solve the following coding / algorithmic problem in ${lang} following this strict methodology:
1. Extract explicit & implicit constraints, edge cases (empty, 1 element, duplicates, negatives, extremes, integer bounds), and hidden traps.
2. Compare candidate approaches (naive brute force vs optimal paradigm) and prove the correctness invariant.
3. Produce:
   - "optimizedCode": clean self-contained ${lang} code (NO import/export statements; top-level functions/classes).
   - "bruteForceCode": an independent simple reference implementation defining the EXACT SAME top-level function name(s) using straightforward O(N^2) / O(2^N) logic valid for small inputs (so differential testing can cross-check optimizedCode!).
   - "unitCases": 5-7 adversarial boundary test cases with valid ${lang} callExpression and exact expected JSON value.
   - "fuzzCalls": 15 diverse small-to-medium ${lang} call expressions testing permutations, duplicates, zeros, negatives, sorted/reverse inputs (using the exact same function signature as both optimizedCode and bruteForceCode).
   - "largeStressExpression": 1 expression executing the optimized function on a moderately large synthetic input (e.g. Array.from({length: 5000}, ...)) to verify polynomial performance within 1.5s.

Return ONLY valid JSON matching:
{
  "title": "...",
  "problemAnalysis": {
    "constraints": ["..."],
    "edgeCases": ["..."],
    "hiddenTraps": ["..."],
    "functionSignature": "fnName(args): ReturnType"
  },
  "algorithmDesign": {
    "category": "DP / Graph / Greedy / Segment Tree / etc.",
    "candidateApproaches": [
      { "name": "Brute Force", "complexity": "O(...)", "tradeOff": "..." },
      { "name": "Optimal", "complexity": "O(...)", "tradeOff": "..." }
    ],
    "chosenApproach": "...",
    "timeComplexity": "O(...)",
    "spaceComplexity": "O(...)",
    "invariantProof": "Concise mathematical invariant proof"
  },
  "optimizedCode": "...",
  "bruteForceCode": "...",
  "unitCases": [
    { "name": "Empty / Min edge", "callExpression": "fn(...)", "expected": ... }
  ],
  "fuzzCalls": ["fn(...)", "fn(...)"],
  "largeStressExpression": "fn(...)",
  "explanationMarkdown": "Clear breakdown of proof, invariants, and corner cases"
}

Problem:
${params.problem}`;

  const { result: synthRes } = await executeWithModelRouting({
    userId: params.userId,
    agentRole: 'Coding',
    complexity: 'multi_step',
    preferredModel,
    prompt: synthPrompt,
    feature: 'coding',
    systemInstruction:
      'You are an extreme algorithmic problem solver. Output ONLY strictly valid JSON. Never include markdown outside JSON strings.',
  });

  const parsed = parseStructuredJson(synthRes.text, ExtremeSynthesisSchema);
  let optimizedCode = parsed.optimizedCode;
  const bruteForceCode = parsed.bruteForceCode;

  steps.push(
    {
      stepNumber: 1,
      name: 'Spec & Constraint Parsing',
      status: 'completed',
      summary: `Extracted ${parsed.problemAnalysis.constraints.length} constraints, ${parsed.problemAnalysis.edgeCases.length} edge cases, ${parsed.problemAnalysis.hiddenTraps.length} traps.`,
    },
    {
      stepNumber: 2,
      name: 'Category & Complexity Target',
      status: 'completed',
      summary: `${parsed.algorithmDesign.category} targeting ${parsed.algorithmDesign.timeComplexity} time / ${parsed.algorithmDesign.spaceComplexity} space.`,
    },
    {
      stepNumber: 3,
      name: 'Candidate Comparison & Invariant Proof',
      status: 'completed',
      summary: parsed.algorithmDesign.chosenApproach,
    },
  );

  // If language isn't TS/JS, run Python isolated check if Python3 else honest static report
  if (!isTsJs) {
    if (lang === 'python' && detectSandboxCapabilities().python3Available) {
      const unitExprs = parsed.unitCases.map((u) => u.callExpression);
      const pyOpt = await runPythonBatchIsolated(optimizedCode, unitExprs, 1500);
      const unitResults: AdversarialCaseResult[] = parsed.unitCases.map((tc, idx) => {
        const r = pyOpt.results[idx];
        const passed = Boolean(pyOpt.ok && r?.ok && JSON.stringify(r.value) === JSON.stringify(tc.expected));
        return {
          name: tc.name,
          callExpression: tc.callExpression,
          expected: tc.expected,
          optimizedActual: r?.value,
          passed,
          error: pyOpt.error || r?.error,
          durationMs: 0,
        };
      });
      const allUnitPass = unitResults.length > 0 && unitResults.every((u) => u.passed);
      let pyDiff: DifferentialReport = {
        ran: false,
        totalCases: 0,
        matchedCases: 0,
        note: 'Brute force oracle not compared.',
      };
      if (bruteForceCode.trim() && parsed.fuzzCalls.length > 0) {
        const [oF, bF] = await Promise.all([
          runPythonBatchIsolated(optimizedCode, parsed.fuzzCalls, 1500),
          runPythonBatchIsolated(bruteForceCode, parsed.fuzzCalls, 1500),
        ]);
        let matched = 0;
        let mismatch: DifferentialCaseMismatch | undefined;
        for (let i = 0; i < parsed.fuzzCalls.length; i++) {
          const ov = oF.results[i];
          const bv = bF.results[i];
          if (ov?.ok && bv?.ok && JSON.stringify(ov.value) === JSON.stringify(bv.value)) {
            matched++;
          } else if (!mismatch) {
            mismatch = {
              seedIndex: i,
              callExpression: parsed.fuzzCalls[i],
              bruteForceOutput: bv?.value,
              optimizedOutput: ov?.value,
              bruteForceError: bF.error || bv?.error,
              optimizedError: oF.error || ov?.error,
            };
          }
        }
        pyDiff = {
          ran: true,
          totalCases: parsed.fuzzCalls.length,
          matchedCases: matched,
          firstMismatch: mismatch,
          note:
            matched === parsed.fuzzCalls.length
              ? `Passed ${matched}/${parsed.fuzzCalls.length} isolated Python differential tests.`
              : `Python differential mismatch at case #${mismatch?.seedIndex ?? 0}.`,
        };
      }
      const verified = allUnitPass && (!pyDiff.ran || pyDiff.matchedCases === pyDiff.totalCases);
      steps.push({
        stepNumber: 4,
        name: 'Isolated Python3 Verification',
        status: verified ? 'completed' : 'warning',
        summary: pyDiff.note,
      });
      return {
        title: parsed.title,
        language: lang,
        verdict: verified ? 'verified' : 'partial',
        executionVerified: verified,
        steps,
        problemAnalysis: parsed.problemAnalysis,
        algorithmDesign: parsed.algorithmDesign,
        optimizedCode: scrubSecrets(optimizedCode),
        bruteForceCode: scrubSecrets(bruteForceCode),
        unitResults,
        differentialReport: pyDiff,
        repairAttempts: 0,
        repairHistory,
        staticDiagnostic: `Executed via isolated python3 -I sandbox (${unitResults.filter((u) => u.passed).length}/${unitResults.length} unit tests passed).`,
        explanationMarkdown: parsed.explanationMarkdown,
        durationMs: Date.now() - started,
      };
    }

    steps.push({
      stepNumber: 4,
      name: 'Execution Environment Disclosure',
      status: 'warning',
      summary: `Automated worker execution is supported for TypeScript/JavaScript and Python; ${lang.toUpperCase()} solution was statically synthesized without local execution.`,
    });
    return {
      title: parsed.title,
      language: lang,
      verdict: 'static_only',
      executionVerified: false,
      steps,
      problemAnalysis: parsed.problemAnalysis,
      algorithmDesign: parsed.algorithmDesign,
      optimizedCode: scrubSecrets(optimizedCode),
      bruteForceCode: scrubSecrets(bruteForceCode),
      unitResults: [],
      differentialReport: {
        ran: false,
        totalCases: 0,
        matchedCases: 0,
        note: `No isolated runtime enabled for ${lang}; switch language to TypeScript or Python for automated differential verification.`,
      },
      repairAttempts: 0,
      repairHistory,
      staticDiagnostic: `Static synthesis only (${lang} execution skipped honestly).`,
      explanationMarkdown: parsed.explanationMarkdown,
      durationMs: Date.now() - started,
    };
  }

  // TS/JS Iterative Execution + Differential Fuzz + Auto-Repair Loop
  let verification = await runDifferentialTsJsVerification({
    language: lang as 'typescript' | 'javascript',
    optimizedCode,
    bruteForceCode,
    unitCases: parsed.unitCases,
    fuzzCalls: parsed.fuzzCalls,
    largeStressExpression: parsed.largeStressExpression,
  });

  let repairAttempts = 0;

  while (repairAttempts < maxRepairs) {
    const unitFailures = verification.unitResults.filter((u) => !u.passed);
    const hasDiffMismatch =
      verification.differentialReport.ran &&
      verification.differentialReport.matchedCases < verification.differentialReport.totalCases;
    const hasStressFail = verification.differentialReport.largeStressOk === false;

    if (
      verification.compiledOk &&
      unitFailures.length === 0 &&
      !hasDiffMismatch &&
      !hasStressFail
    ) {
      break;
    }

    repairAttempts++;
    const failureDetails = [
      !verification.compiledOk ? `Compile Error: ${verification.compileError}` : '',
      unitFailures.length > 0
        ? `Failing Unit Tests:\n${unitFailures
            .map(
              (f) =>
                `- ${f.name}: ${f.callExpression} => expected ${JSON.stringify(f.expected)}, bruteForce=${JSON.stringify(f.bruteForceActual)}, optimized=${f.error ? `ERROR(${f.error})` : JSON.stringify(f.optimizedActual)}`,
            )
            .join('\n')}`
        : '',
      hasDiffMismatch && verification.differentialReport.firstMismatch
        ? `Differential Counterexample (Brute-Force Oracle disagreed with Optimized):\n- Call: ${verification.differentialReport.firstMismatch.callExpression}\n- Brute Force Output: ${JSON.stringify(verification.differentialReport.firstMismatch.bruteForceOutput)} ${verification.differentialReport.firstMismatch.bruteForceError || ''}\n- Optimized Output: ${JSON.stringify(verification.differentialReport.firstMismatch.optimizedOutput)} ${verification.differentialReport.firstMismatch.optimizedError || ''}`
        : '',
      hasStressFail
        ? `Stress Test Failure: ${verification.differentialReport.largeStressError}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    repairHistory.push(`Attempt #${repairAttempts}: ${failureDetails.slice(0, 320)}`);

    try {
      const repairPrompt = `Fix the ${lang} optimized solution for "${parsed.title}" based on REAL isolated sandbox failures below. Preserve the exact function signature (${parsed.problemAnalysis.functionSignature}).

Problem:
${params.problem}

Current Code:
\`\`\`${lang}
${optimizedCode}
\`\`\`

Observed Failures:
${failureDetails}

Return ONLY valid JSON: { "fixedCode": "complete corrected ${lang} code", "rootCause": "1-sentence fix explanation" }`;

      const { result: repRes } = await executeWithModelRouting({
        userId: params.userId,
        agentRole: 'Verification',
        complexity: 'multi_step',
        preferredModel,
        prompt: repairPrompt,
        feature: 'coding',
      });

      const repParsed = parseStructuredJson(
        repRes.text,
        z.object({ fixedCode: z.string().min(10), rootCause: z.string().optional() }),
      );
      optimizedCode = repParsed.fixedCode;
      if (repParsed.rootCause) {
        repairHistory[repairHistory.length - 1] += ` -> Fix: ${repParsed.rootCause}`;
      }

      verification = await runDifferentialTsJsVerification({
        language: lang as 'typescript' | 'javascript',
        optimizedCode,
        bruteForceCode,
        unitCases: parsed.unitCases,
        fuzzCalls: parsed.fuzzCalls,
        largeStressExpression: parsed.largeStressExpression,
      });
    } catch (err) {
      repairHistory.push(
        `Repair #${repairAttempts} aborted: ${err instanceof Error ? err.message : String(err)}`,
      );
      break;
    }
  }

  const unitPassedCount = verification.unitResults.filter((u) => u.passed).length;
  const allUnitPassed =
    verification.compiledOk &&
    verification.unitResults.length > 0 &&
    unitPassedCount === verification.unitResults.length;
  const allDiffPassed =
    !verification.differentialReport.ran ||
    verification.differentialReport.matchedCases === verification.differentialReport.totalCases;
  const stressPassed = verification.differentialReport.largeStressOk !== false;

  const executionVerified = allUnitPassed && allDiffPassed && stressPassed;
  const verdict: ExtremeCodingResult['verdict'] = !verification.compiledOk
    ? 'failed'
    : executionVerified
      ? 'verified'
      : unitPassedCount > 0
        ? 'partial'
        : 'failed';

  steps.push(
    {
      stepNumber: 4,
      name: 'Isolated Worker Compilation',
      status: verification.compiledOk ? 'completed' : 'failed',
      summary: verification.compiledOk
        ? 'Compiled cleanly with esbuild inside isolated worker_threads sandbox.'
        : verification.compileError || 'Compilation failed',
    },
    {
      stepNumber: 5,
      name: 'Adversarial Boundary Suite',
      status: allUnitPassed ? 'completed' : unitPassedCount > 0 ? 'warning' : 'failed',
      summary: `${unitPassedCount}/${verification.unitResults.length} boundary & unit tests passed.`,
    },
    {
      stepNumber: 6,
      name: 'Differential Brute-Force Fuzzing',
      status: !verification.differentialReport.ran
        ? 'skipped'
        : allDiffPassed
          ? 'completed'
          : 'failed',
      summary: verification.differentialReport.note,
    },
    {
      stepNumber: 7,
      name: 'Auto-Repair & Verification Audit',
      status: executionVerified ? 'completed' : 'warning',
      summary:
        repairAttempts > 0
          ? `Executed ${repairAttempts} repair iteration(s). Final verdict: ${verdict.toUpperCase()}.`
          : `Passed on initial synthesis with 0 repairs needed. Final verdict: ${verdict.toUpperCase()}.`,
    },
  );

  return {
    title: parsed.title,
    language: lang,
    verdict,
    executionVerified,
    steps,
    problemAnalysis: parsed.problemAnalysis,
    algorithmDesign: parsed.algorithmDesign,
    optimizedCode: scrubSecrets(optimizedCode),
    bruteForceCode: scrubSecrets(bruteForceCode),
    unitResults: verification.unitResults,
    differentialReport: verification.differentialReport,
    repairAttempts,
    repairHistory,
    staticDiagnostic: verification.compiledOk
      ? `Isolated worker verification: ${unitPassedCount}/${verification.unitResults.length} unit cases, ${verification.differentialReport.matchedCases}/${verification.differentialReport.totalCases} differential fuzz cases${verification.differentialReport.largeStressMs !== undefined ? `, stress ${verification.differentialReport.largeStressMs}ms` : ''}.`
      : verification.compileError || 'Compilation error.',
    explanationMarkdown: parsed.explanationMarkdown,
    durationMs: Date.now() - started,
  };
}
