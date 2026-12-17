import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DASHBOARD_FEATURE_CARDS, SHOWCASE_MEDIA_ITEMS } from '../src/data/mediaShowcase.ts';
import {
  checkUnitEquivalence,
  detectSandboxCapabilities,
  estimateSearchSpaceSize,
  solveFiniteCsp,
  solveLinearSystemNumeric,
  solveNQueens,
  solveSudoku,
  symbolicDerivative,
  symbolicSimplify,
  verifyMathExpression,
} from '../server/ai/specialistSolvers.ts';
import {
  runDifferentialTsJsVerification,
  runJsBatchInWorker,
  runJsSnippetInWorker,
} from '../server/ai/extremeCodingSolver.ts';
import {
  classifyProblemDeterministic,
  mapDomainToSpecialist,
  resolveCandidateDisagreement,
  SUPPORTED_DOMAINS,
} from '../server/ai/universalEngine.ts';
import {
  markdownToPdfDocument,
  renderStructuredPdfBuffer,
  validatePdfBuffer,
} from '../server/routes/pdfCreator.ts';
import {
  compileStructuredPromptText,
  PROMPT_CATEGORIES,
  StructuredPromptSchema,
} from '../server/routes/promptStudio.ts';
import { executeDeterministicCase } from '../server/routes/adminAndEvals.ts';

test('Specialist math engine evaluates expressions, derivatives, linear systems, and dimensional units safely', () => {
  const arith = verifyMathExpression('(847 * 23) + sqrt(144)');
  assert.equal(arith.ok, true);
  assert.equal(arith.numericValue, 19493);

  const simp = symbolicSimplify('2*x + 3*x + 4 - 1');
  assert.equal(simp.ok, true);
  assert.ok(simp.formattedResult.includes('5 * x'));

  const deriv = symbolicDerivative('x^3 + 5*x', 'x');
  assert.equal(deriv.ok, true);
  assert.ok(deriv.formattedResult.includes('3 * x ^ 2'));

  const lin = solveLinearSystemNumeric(
    [
      [2, 1],
      [1, -1],
    ],
    [5, 1],
  );
  assert.equal(lin.ok, true);
  assert.deepEqual(lin.solution, [2, 1]);
  assert.ok((lin.residualNorm ?? 1) < 1e-9);

  const unitsMatch = checkUnitEquivalence('10 m/s^2 * 5 s', '50 m/s');
  assert.equal(unitsMatch.ok, true);
  assert.equal(unitsMatch.equivalent, true);

  const unitsMismatch = checkUnitEquivalence('10 m', '10 s');
  assert.equal(unitsMismatch.equivalent, false);

  const blocked = verifyMathExpression('process.exit(1)');
  assert.equal(blocked.ok, false);
});

test('Logic & Puzzle solvers handle 8-Queens, Sudoku MRV, finite CSP, and exponential search guard', () => {
  const queens = solveNQueens(8);
  assert.equal(queens.ok, true);
  assert.equal(queens.board?.length, 8);

  const sudoku = solveSudoku([
    [5, 3, 0, 0, 7, 0, 0, 0, 0],
    [6, 0, 0, 1, 9, 5, 0, 0, 0],
    [0, 9, 8, 0, 0, 0, 0, 6, 0],
    [8, 0, 0, 0, 6, 0, 0, 0, 3],
    [4, 0, 0, 8, 0, 3, 0, 0, 1],
    [7, 0, 0, 0, 2, 0, 0, 0, 6],
    [0, 6, 0, 0, 0, 0, 2, 8, 0],
    [0, 0, 0, 4, 1, 9, 0, 0, 5],
    [0, 0, 0, 0, 8, 0, 0, 7, 9],
  ]);
  assert.equal(sudoku.ok, true);
  assert.equal(sudoku.solution?.[0]?.[2], 4);

  const csp = solveFiniteCsp(
    ['A', 'B', 'C'],
    { A: [1, 2, 3], B: [1, 2, 3], C: [1, 2, 3] },
    [
      { vars: ['A', 'B'], predicate: (a) => a.A !== a.B },
      { vars: ['B', 'C'], predicate: (a) => a.B !== a.C },
      { vars: ['A', 'B', 'C'], predicate: (a) => a.A + a.B + a.C === 6 && a.A < a.C },
    ],
  );
  assert.equal(csp.ok, true);
  assert.equal(csp.assignment!.A + csp.assignment!.B + csp.assignment!.C, 6);
  assert.ok(csp.assignment!.A < csp.assignment!.C);

  const space = estimateSearchSpaceSize(10, 20);
  assert.equal(space.withinBudget, false);
  assert.ok(space.states > 1_000_000);
});

test('Universal engine covers all 24 domains -> 11 specialist engines and resolves disagreement by evidence', () => {
  assert.equal(SUPPORTED_DOMAINS.length, 24);
  const engines = new Set(SUPPORTED_DOMAINS.map((d) => mapDomainToSpecialist(d)));
  assert.equal(engines.size, 11);

  const cpClass = classifyProblemDeterministic(
    'Given an array of N integers, find maximum subarray sum in O(N) time for Codeforces.',
  );
  assert.equal(cpClass.specialistEngine, 'coding_algorithm');

  const mathClass = classifyProblemDeterministic(
    'Prove that the derivative of x^3 + 5x is 3x^2 + 5 by mathematical induction.',
  );
  assert.equal(mathClass.specialistEngine, 'math_proof');

  const resolution = resolveCandidateDisagreement([
    {
      id: 'heuristic',
      agentLabel: 'Guessing Agent',
      strategy: 'shortcut',
      answerMarkdown: 'The value is 42.',
      keyClaims: [],
      verifiedToolResults: [{ tool: 'math', input: 'x', passed: false, output: 'mismatch' }],
      evidenceScore: 0,
      criticIssues: ['Failed unit check'],
    },
    {
      id: 'verified',
      agentLabel: 'Verified Agent',
      strategy: 'exact_proof',
      answerMarkdown: 'The value is 99.',
      keyClaims: ['Derived and verified'],
      verifiedToolResults: [{ tool: 'math', input: 'x', passed: true, output: '99' }],
      evidenceScore: 2,
      criticIssues: [],
    },
  ]);
  assert.equal(resolution.disagreementDetected, true);
  assert.equal(resolution.winner.id, 'verified');
});

test('Extreme coding solver sandbox guards infinite loops, blocks fs/require, and catches subtle bugs via differential fuzzing', async () => {
  const caps = detectSandboxCapabilities();
  assert.equal(caps.nodeWorkerIsolated, true);
  assert.equal(caps.esbuildTs, true);

  const loopGuard = await runJsSnippetInWorker('function f(){ while(true){} }', 'f()', 250);
  assert.equal(loopGuard.ok, false);

  const requireBlocked = await runJsBatchInWorker('function f(){ return typeof require; }', ['f()'], 1000);
  assert.equal(requireBlocked.results[0]?.ok, true);
  assert.equal(requireBlocked.results[0]?.value, 'undefined');

  const brute = `function maxSub(nums: number[]): number { let best = -Infinity; for (let i = 0; i < nums.length; i++) { let s = 0; for (let j = i; j < nums.length; j++) { s += nums[j]; if (s > best) best = s; } } return best; }`;
  const buggyOpt = `function maxSub(nums: number[]): number { let best = 0, cur = 0; for (const x of nums) { cur = Math.max(0, cur + x); best = Math.max(best, cur); } return best; }`;
  const goodOpt = `function maxSub(nums: number[]): number { let best = nums[0], cur = nums[0]; for (let i = 1; i < nums.length; i++) { cur = Math.max(nums[i], cur + nums[i]); best = Math.max(best, cur); } return best; }`;
  const fuzz = ['maxSub([1, -2, 3, 4])', 'maxSub([-5, -2, -9])', 'maxSub([0, 0, 0])'];

  const caught = await runDifferentialTsJsVerification({
    language: 'typescript',
    optimizedCode: buggyOpt,
    bruteForceCode: brute,
    unitCases: [{ name: 'Positive', callExpression: 'maxSub([1,-2,3,4])', expected: 7 }],
    fuzzCalls: fuzz,
  });
  assert.equal(caught.unitResults[0]?.passed, true);
  assert.equal(caught.differentialReport.matchedCases, 2);
  assert.ok(caught.differentialReport.firstMismatch?.callExpression.includes('maxSub([-5, -2, -9])'));

  const clean = await runDifferentialTsJsVerification({
    language: 'typescript',
    optimizedCode: goodOpt,
    bruteForceCode: brute,
    unitCases: [{ name: 'Negative', callExpression: 'maxSub([-5,-2,-9])', expected: -2 }],
    fuzzCalls: fuzz,
    largeStressExpression: 'maxSub(Array.from({length: 5000}, (_, i) => (i % 7) - 3))',
  });
  assert.equal(clean.compiledOk, true);
  assert.equal(clean.unitResults.every((u) => u.passed), true);
  assert.equal(clean.differentialReport.matchedCases, 3);
  assert.equal(clean.differentialReport.largeStressOk, true);
});

test('PDF creator renders real verifiable %PDF binary documents from structured schemas and markdown', async () => {
  const mdDoc = markdownToPdfDocument(
    'Architecture Brief',
    `## Summary\n\nNEXUS AI V3 runs real verification.\n\n- Math engine\n- Isolated sandbox\n\n| Module | Status |\n| --- | --- |\n| PDFKit | Verified |`,
    'technical_doc',
  );
  assert.ok(mdDoc.sections[0]?.table);

  const buf = await renderStructuredPdfBuffer(mdDoc);
  assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-');
  const validated = await validatePdfBuffer(buf);
  assert.equal(validated.valid, true);
  assert.ok(validated.pageCount >= 1);
  assert.ok(validated.extractedChars > 50);

  const invBuf = await renderStructuredPdfBuffer({
    title: 'Invoice #2026-01',
    subtitle: 'Enterprise Compute',
    template: 'invoice',
    author: 'NEXUS AI',
    executiveSummary: 'Monthly engineering services.',
    invoiceMeta: {
      invoiceNumber: 'INV-2026-01',
      billTo: 'Acme Labs',
      dueDate: '2026-12-31',
      currency: '$',
      taxRatePercent: 10,
      lineItems: [{ description: 'Verification Engine License', qty: 2, unitPrice: 500 }],
    },
    sections: [{ heading: 'Payment Terms', paragraphs: ['Net 30'], bullets: ['ACH preferred'] }],
  });
  const invVal = await validatePdfBuffer(invBuf);
  assert.equal(invVal.valid, true);
});

test('Prompt Studio validates 12 categories and compiles structured 8-field prompts', () => {
  assert.equal(PROMPT_CATEGORIES.length, 12);
  const parsed = StructuredPromptSchema.parse({
    title: 'Code Verifier',
    category: 'Coding & Algorithms',
    objective: 'Verify solution edge cases.',
    role: 'Principal Algorithms Engineer',
    context: 'Competitive coding.',
    requirements: '1. Prove invariant\n2. Fuzz test',
    constraints: 'Never skip boundary conditions.',
    expectedOutput: 'Verified report',
    verificationInstructions: 'Compare brute force vs optimized.',
  });
  const compiled = compileStructuredPromptText(parsed);
  assert.ok(compiled.includes('# Code Verifier'));
  assert.ok(compiled.includes('## Verification Instructions'));
});

test('All V3 deterministic evaluation cases pass in adminAndEvals', async () => {
  const v3Cases = [
    'math_symbolic_deterministic',
    'universal_routing_deterministic',
    'puzzle_csp_deterministic',
    'differential_coding_deterministic',
    'pdf_creation_deterministic',
    'prompt_studio_deterministic',
  ] as const;

  for (const c of v3Cases) {
    const result = await executeDeterministicCase(1, c);
    assert.equal(result.passed, true, `Eval case ${c} failed: ${result.output}`);
  }
});

test('Cinematic floating media catalog has 8 real MP4 videos, adaptive LQ streams, JPG posters, and 8 dashboard cards', () => {
  assert.equal(SHOWCASE_MEDIA_ITEMS.length, 8);
  assert.equal(DASHBOARD_FEATURE_CARDS.length, 8);

  for (const item of SHOWCASE_MEDIA_ITEMS) {
    const vidPath = path.resolve(process.cwd(), 'public', item.videoUrl.replace(/^\//, ''));
    const lqPath = path.resolve(process.cwd(), 'public', item.lowResVideoUrl.replace(/^\//, ''));
    const posterPath = path.resolve(process.cwd(), 'public', item.posterUrl.replace(/^\//, ''));

    assert.equal(fs.existsSync(vidPath), true, `Missing video ${vidPath}`);
    assert.equal(fs.existsSync(lqPath), true, `Missing low-res video ${lqPath}`);
    assert.equal(fs.existsSync(posterPath), true, `Missing poster ${posterPath}`);

    const vidBuf = fs.readFileSync(vidPath);
    assert.ok(vidBuf.length > 4000, `Video ${item.id} too small`);
    assert.equal(vidBuf.subarray(4, 8).toString('utf8'), 'ftyp', `Video ${item.id} missing ISO-BMFF ftyp box`);

    const posterBuf = fs.readFileSync(posterPath);
    assert.equal(posterBuf[0], 0xff);
    assert.equal(posterBuf[1], 0xd8);
  }

  for (const card of DASHBOARD_FEATURE_CARDS) {
    assert.ok(
      SHOWCASE_MEDIA_ITEMS.some((m) => m.id === card.mediaId),
      `Dashboard card ${card.id} references unknown mediaId ${card.mediaId}`,
    );
  }
});
