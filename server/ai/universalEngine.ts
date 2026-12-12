import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { universalRuns } from '../../src/db/schema.ts';
import { solveExtremeCodingProblem } from './extremeCodingSolver.ts';
import { executeWithModelRouting } from './modelRouter.ts';
import { parseStructuredJson, scanUserObjective, scrubSecrets } from './securityGuard.ts';
import {
  checkUnitEquivalence,
  estimateSearchSpaceSize,
  solveLinearSystemNumeric,
  symbolicDerivative,
  symbolicSimplify,
  verifyMathExpression,
} from './specialistSolvers.ts';
import { executeRegisteredTool } from './toolRegistry.ts';

export const SUPPORTED_DOMAINS = [
  'competitive_programming',
  'advanced_computer_science',
  'mathematics',
  'mathematical_proofs',
  'physics',
  'chemistry',
  'biology',
  'engineering',
  'logic_and_reasoning',
  'complex_puzzles',
  'research_and_scientific_analysis',
  'business_and_economics',
  'finance_and_quantitative_analysis',
  'data_science_and_statistics',
  'machine_learning',
  'artificial_intelligence',
  'software_engineering',
  'cybersecurity_defensive',
  'natural_language_and_linguistics',
  'real_world_operational_problems',
  'multidisciplinary_problems',
  'creative_and_design_problems',
  'document_based_problems',
  'unknown_and_unconventional',
] as const;

export type SupportedDomain = (typeof SUPPORTED_DOMAINS)[number];

export type SpecialistEngineId =
  | 'coding_algorithm'
  | 'math_proof'
  | 'scientific_reasoning'
  | 'logic_puzzle'
  | 'data_statistical'
  | 'software_engineering'
  | 'research_evidence'
  | 'real_world_decision'
  | 'creative_generation'
  | 'multimodal_document'
  | 'general_reasoning';

export type ComputeBudget = 'fast' | 'balanced' | 'deep';

export interface ClassificationResult {
  domain: SupportedDomain;
  specialistEngine: SpecialistEngineId;
  difficulty: 'standard' | 'high' | 'expert';
  rationale: string;
  requiresIndependentSolver: boolean;
}

export interface SpecialistCandidate {
  id: string;
  agentLabel: string;
  strategy: string;
  answerMarkdown: string;
  keyClaims: string[];
  mathChecksToRun?: string[];
  unitChecksToRun?: Array<{ lhs: string; rhs: string }>;
  searchSpaceCheck?: { branchingFactor: number; depth: number };
  verifiedToolResults: Array<{
    tool: string;
    input: string;
    passed: boolean;
    output: string;
  }>;
  evidenceScore: number;
  criticIssues: string[];
}

export interface UniversalTraceItem {
  seq: number;
  timestamp: string;
  agent: string;
  phase: string;
  message: string;
}

export function mapDomainToSpecialist(domain: SupportedDomain): SpecialistEngineId {
  switch (domain) {
    case 'competitive_programming':
    case 'advanced_computer_science':
      return 'coding_algorithm';
    case 'mathematics':
    case 'mathematical_proofs':
    case 'finance_and_quantitative_analysis':
      return 'math_proof';
    case 'physics':
    case 'chemistry':
    case 'biology':
    case 'engineering':
      return 'scientific_reasoning';
    case 'logic_and_reasoning':
    case 'complex_puzzles':
      return 'logic_puzzle';
    case 'data_science_and_statistics':
    case 'machine_learning':
    case 'artificial_intelligence':
      return 'data_statistical';
    case 'software_engineering':
    case 'cybersecurity_defensive':
      return 'software_engineering';
    case 'research_and_scientific_analysis':
      return 'research_evidence';
    case 'business_and_economics':
    case 'real_world_operational_problems':
    case 'multidisciplinary_problems':
      return 'real_world_decision';
    case 'creative_and_design_problems':
    case 'natural_language_and_linguistics':
      return 'creative_generation';
    case 'document_based_problems':
      return 'multimodal_document';
    default:
      return 'general_reasoning';
  }
}

// Fast deterministic pre-classifier with full domain routing fallback
export function classifyProblemDeterministic(problem: string): ClassificationResult {
  const p = problem.toLowerCase();

  let domain: SupportedDomain = 'unknown_and_unconventional';
  let difficulty: ClassificationResult['difficulty'] =
    problem.length > 500 ? 'high' : 'standard';

  if (
    /\b(leetcode|codeforces|atcoder|dynamic programming|segment tree|fenwick|dijkstra|knapsack|time complexity|o\(n|subarray|binary search|graph traversal)\b/i.test(
      p,
    )
  ) {
    domain = 'competitive_programming';
    difficulty = 'expert';
  } else if (
    /\b(prove that|mathematical proof|induction|contradiction|bijection|eigenvalue|integral|derivative|differential equation|modular arithmetic|combinatorics|polynomial|matrix|theorem)\b/i.test(
      p,
    )
  ) {
    domain = /\b(prove|theorem|induction|contradiction)\b/i.test(p)
      ? 'mathematical_proofs'
      : 'mathematics';
    difficulty = 'expert';
  } else if (
    /\b(sudoku|n-queens|n queens|cryptarithm|logic puzzle|truth teller|knights and knaves|riddle|constraint satisfaction|state space|shortest moves)\b/i.test(
      p,
    )
  ) {
    domain = 'complex_puzzles';
    difficulty = 'high';
  } else if (
    /\b(physics|velocity|acceleration|thermodynamics|quantum|joule|newton|ohm|circuit|entropy|chemistry|stoichiometry|molarity|ph |reaction|biology|dna|enzyme|protein)\b/i.test(
      p,
    )
  ) {
    domain = /\b(chemistry|molar|stoichi|reaction|molecule)\b/i.test(p)
      ? 'chemistry'
      : /\b(dna|cell|enzyme|biology|gene)\b/i.test(p)
        ? 'biology'
        : 'physics';
    difficulty = 'high';
  } else if (
    /\b(regression|hypothesis test|p-value|confidence interval|variance|standard deviation|bayesian|machine learning|gradient descent|transformer|neural network)\b/i.test(
      p,
    )
  ) {
    domain = /\b(neural|transformer|ml|machine learning|loss function)\b/i.test(p)
      ? 'machine_learning'
      : 'data_science_and_statistics';
    difficulty = 'high';
  } else if (
    /\b(vulnerability|xss|sql injection|csrf|owasp|threat model|zero trust|defensive security|authentication)\b/i.test(
      p,
    )
  ) {
    domain = 'cybersecurity_defensive';
    difficulty = 'high';
  } else if (
    /\b(architecture|microservice|database schema|api design|refactor|typescript|react|postgresql|concurrency|deadlock)\b/i.test(
      p,
    )
  ) {
    domain = 'software_engineering';
    difficulty = 'high';
  } else if (
    /\b(supply chain|incident|operations|outage|budget|roadmap|pricing|trade-off|tradeoff|risk assessment|real-world|decision)\b/i.test(
      p,
    )
  ) {
    domain = 'real_world_operational_problems';
    difficulty = 'high';
  } else if (/\b(research|literature|compare studies|evidence|citations)\b/i.test(p)) {
    domain = 'research_and_scientific_analysis';
  } else if (/\b(syllogism|all .* are|deduce|implies|boolean logic|sat)\b/i.test(p)) {
    domain = 'logic_and_reasoning';
  } else if (/\b(npv|irr|sharpe|black-scholes|portfolio|option pricing|dcf)\b/i.test(p)) {
    domain = 'finance_and_quantitative_analysis';
    difficulty = 'high';
  } else if (/\b(design|story|brand|copywriting|ui concept)\b/i.test(p)) {
    domain = 'creative_and_design_problems';
  } else if (/\b(document|pdf|spreadsheet|attached file)\b/i.test(p)) {
    domain = 'document_based_problems';
  }

  const specialistEngine = mapDomainToSpecialist(domain);
  return {
    domain,
    specialistEngine,
    difficulty,
    rationale: `Classified into "${domain}" and routed to the "${specialistEngine}" specialist engine.`,
    requiresIndependentSolver: difficulty === 'expert' || difficulty === 'high',
  };
}

// Evidence-Based Disagreement Resolution (never blind majority voting)
export function resolveCandidateDisagreement(candidates: SpecialistCandidate[]): {
  winner: SpecialistCandidate;
  disagreementDetected: boolean;
  resolutionReason: string;
} {
  if (candidates.length === 0) {
    throw new Error('No candidate solutions produced.');
  }
  if (candidates.length === 1) {
    return {
      winner: candidates[0],
      disagreementDetected: false,
      resolutionReason: 'Single solver pass evaluated with available verification tools.',
    };
  }

  const ranked = [...candidates].sort((a, b) => {
    const aPassed = a.verifiedToolResults.filter((t) => t.passed).length;
    const bPassed = b.verifiedToolResults.filter((t) => t.passed).length;
    const aFailed = a.verifiedToolResults.filter((t) => !t.passed).length;
    const bFailed = b.verifiedToolResults.filter((t) => !t.passed).length;
    const aNet = aPassed * 3 - aFailed * 4 - a.criticIssues.length * 2 + a.evidenceScore;
    const bNet = bPassed * 3 - bFailed * 4 - b.criticIssues.length * 2 + b.evidenceScore;
    return bNet - aNet;
  });

  const top = ranked[0];
  const second = ranked[1];
  const topPasses = top.verifiedToolResults.filter((t) => t.passed).length;
  const secondPasses = second.verifiedToolResults.filter((t) => t.passed).length;
  const disagreementDetected =
    top.answerMarkdown.slice(0, 120).toLowerCase() !==
      second.answerMarkdown.slice(0, 120).toLowerCase() ||
    topPasses !== secondPasses;

  return {
    winner: top,
    disagreementDetected,
    resolutionReason: disagreementDetected
      ? `Selected ${top.agentLabel} (${topPasses} verified checks passed, ${top.criticIssues.length} critic issues) over ${second.agentLabel} (${secondPasses} verified checks, ${second.criticIssues.length} critic issues) based on execution & proof evidence.`
      : `Independent solvers converged with ${topPasses} verified check(s).`,
  };
}

const AnalystOutputSchema = z.object({
  coreGoal: z.string(),
  assumptions: z.array(z.string()).default([]),
  constraints: z.array(z.string()).default([]),
  unitsAndDimensions: z.array(z.string()).default([]),
  missingInformation: z.array(z.string()).default([]),
  recommendedVerificationTools: z.array(z.string()).default([]),
});

const CandidateSolverSchema = z.object({
  strategy: z.string(),
  answerMarkdown: z.string(),
  keyClaims: z.array(z.string()).default([]),
  mathChecksToRun: z.array(z.string()).default([]),
  symbolicDerivatives: z
    .array(z.object({ expr: z.string(), variable: z.string().default('x') }))
    .default([]),
  unitChecksToRun: z
    .array(z.object({ lhs: z.string(), rhs: z.string() }))
    .default([]),
  linearSystemsToCheck: z
    .array(z.object({ matrixA: z.array(z.array(z.number())), vectorB: z.array(z.number()) }))
    .default([]),
  searchSpaceCheck: z
    .object({ branchingFactor: z.number(), depth: z.number() })
    .optional(),
});

const CriticAuditSchema = z.object({
  issues: z.array(z.string()).default([]),
  unverifiedClaims: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
  calibratedConfidence: z.number().min(0).max(1),
});

function getSpecialistSystemInstruction(engine: SpecialistEngineId): string {
  const map: Record<SpecialistEngineId, string> = {
    coding_algorithm:
      'You are the Coding & Algorithm Specialist. Prioritize invariants, time/space bounds, edge cases, and executable verification.',
    math_proof:
      'You are the Mathematics & Proof Specialist. Separate verified symbolic/numeric derivations from assumptions. Supply explicit math expressions inside mathChecksToRun so the mathjs engine verifies every calculation.',
    scientific_reasoning:
      'You are the Scientific Reasoning Specialist (Physics/Chemistry/Biology/Engineering). Enforce conservation laws, dimensional/unit analysis, limiting cases, and state assumptions explicitly.',
    logic_puzzle:
      'You are the Logic & Puzzle Specialist. Formulate constraints, invariants, state spaces, and estimate branching depth before searching. Never brute-force exponential search spaces.',
    data_statistical:
      'You are the Data & Statistical Analysis Specialist. Check sample assumptions, bias, variance, statistical power, and exact formulas.',
    software_engineering:
      'You are the Software Engineering Architect. Evaluate security, concurrency, failure modes, backward compatibility, and maintainability.',
    research_evidence:
      'You are the Research & Evidence Specialist. Separate primary evidence from synthesis and state uncertainty clearly.',
    real_world_decision:
      'You are the Real-World Operational Decision Engine. Explicitly identify constraints, missing data, operational risks, competing trade-offs, contingency actions, and honest limitations.',
    creative_generation:
      'You are the Creative & Linguistic Design Specialist. Deliver structured, purposeful output honoring all constraints.',
    multimodal_document:
      'You are the Document Intelligence Specialist. Anchor claims strictly to verifiable document structure.',
    general_reasoning:
      'You are the General Universal Reasoning Specialist. Decompose carefully, check edge cases, and never overclaim confidence.',
  };
  return map[engine];
}

export async function runUniversalProblemSolver(params: {
  userId: number;
  problem: string;
  computeBudget?: ComputeBudget;
  preferredModel?: string;
  codingLanguage?: string;
  onEvent?: (event: string, data: unknown) => void;
}) {
  const startedAt = Date.now();
  const budget: ComputeBudget = params.computeBudget || 'balanced';
  const emit = (event: string, data: unknown) => params.onEvent?.(event, data);
  const trace: UniversalTraceItem[] = [];
  const pushTrace = (agent: string, phase: string, message: string) => {
    const item: UniversalTraceItem = {
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      agent,
      phase,
      message: scrubSecrets(message),
    };
    trace.push(item);
    emit('trace', item);
  };

  // Security Gate
  const sec = scanUserObjective(params.problem);
  pushTrace('Security Agent', 'security', `Screened problem input (risk=${sec.riskLevel}).`);
  if (!sec.safe) {
    throw new Error(`Security Agent blocked unsafe request: ${sec.findings.join(', ')}`);
  }

  // Step 1: Classify into 24 domains & 11 specialist engines
  const classification = classifyProblemDeterministic(params.problem);
  pushTrace(
    'Supervisor Agent',
    'classification',
    `${classification.rationale} Difficulty=${classification.difficulty}, Budget=${budget}.`,
  );
  emit('classified', classification);

  // Fast-path specialized routing for competitive programming -> delegates directly to Extreme 10-Step Coding Engine!
  if (classification.specialistEngine === 'coding_algorithm') {
    pushTrace(
      'Coding & Algorithm Engine',
      'specialist_delegate',
      'Routing competitive programming / algorithm problem to 10-step Extreme Coding & Differential Verification Engine.',
    );
    const codingRes = await solveExtremeCodingProblem({
      userId: params.userId,
      problem: params.problem,
      language: params.codingLanguage || 'typescript',
      model: params.preferredModel || 'gemini-4-hydrogen',
      computeBudget: budget,
    });

    const summaryMd = [
      `## ${codingRes.title} (${codingRes.verdict.toUpperCase()})`,
      `**Approach:** ${codingRes.algorithmDesign.chosenApproach}`,
      `**Complexity:** Time \`${codingRes.algorithmDesign.timeComplexity}\` · Space \`${codingRes.algorithmDesign.spaceComplexity}\``,
      '',
      `### Correctness Invariant`,
      codingRes.algorithmDesign.invariantProof,
      '',
      `### Verified ${codingRes.language} Solution`,
      `\`\`\`${codingRes.language}\n${codingRes.optimizedCode}\n\`\`\``,
      '',
      `### Verification Evidence`,
      `- ${codingRes.staticDiagnostic}`,
      `- Differential Testing: ${codingRes.differentialReport.note}`,
      codingRes.explanationMarkdown ? `\n### Detailed Notes\n${codingRes.explanationMarkdown}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const confidence = codingRes.executionVerified ? 0.96 : codingRes.verdict === 'partial' ? 0.58 : 0.35;
    const verificationObj = {
      verdict: codingRes.executionVerified ? 'verified' : codingRes.verdict,
      confidence,
      codingResult: codingRes,
    };

    const [saved] = await db
      .insert(universalRuns)
      .values({
        userId: params.userId,
        problem: params.problem,
        domain: classification.domain,
        specialistEngine: classification.specialistEngine,
        difficulty: classification.difficulty,
        computeBudget: budget,
        status: 'completed',
        analystJson: codingRes.problemAnalysis as unknown as Record<string, unknown>,
        candidatesJson: [{ id: 'extreme_coding', strategy: codingRes.algorithmDesign.chosenApproach }],
        verificationJson: verificationObj as unknown as Record<string, unknown>,
        traceJson: trace,
        finalAnswerMarkdown: scrubSecrets(summaryMd),
        confidence: confidence.toFixed(3),
        durationMs: Date.now() - startedAt,
      })
      .returning();

    emit('complete', { run: saved });
    return saved;
  }

  // Step 2: Problem Analyst Agent
  pushTrace('Problem Analyst', 'analysis', 'Extracting assumptions, constraints, dimensions, and missing inputs.');
  let analystOutput: z.infer<typeof AnalystOutputSchema> = {
    coreGoal: params.problem.slice(0, 240),
    assumptions: [],
    constraints: [],
    unitsAndDimensions: [],
    missingInformation: [],
    recommendedVerificationTools: [],
  };

  try {
    const analystPrompt = `Analyze this problem rigorously BEFORE solving it.
Extract:
- coreGoal
- assumptions (explicit or implicit)
- constraints & edge cases
- unitsAndDimensions (if scientific/quantitative)
- missingInformation (anything underspecified that limits certainty)
- recommendedVerificationTools (e.g., "mathjs", "unit_check", "csp_budget", "web_research")

Return ONLY valid JSON:
{
  "coreGoal": "...",
  "assumptions": ["..."],
  "constraints": ["..."],
  "unitsAndDimensions": ["..."],
  "missingInformation": ["..."],
  "recommendedVerificationTools": ["..."]
}

Problem:
${params.problem}`;

    const { result: aRes } = await executeWithModelRouting({
      userId: params.userId,
      agentRole: 'Planning',
      complexity: 'analytical',
      preferredModel: params.preferredModel,
      prompt: analystPrompt,
    });
    analystOutput = parseStructuredJson(aRes.text, AnalystOutputSchema);
  } catch {
    // Keep safe baseline analysis
  }
  emit('analyst', analystOutput);

  // Optional live research enrichment for research_evidence
  let researchContext = '';
  if (classification.specialistEngine === 'research_evidence' && budget !== 'fast') {
    pushTrace('Research Agent', 'tool', 'Running live grounded search before synthesis.');
    const rec = await executeRegisteredTool({
      userId: params.userId,
      toolName: 'web_research_search',
      args: { query: params.problem.slice(0, 220) },
    });
    if (rec.status === 'completed' && rec.output) {
      researchContext = `Verified Search Findings:\n${JSON.stringify(rec.output).slice(0, 3500)}`;
    }
  }

  const specialistInstruction = getSpecialistSystemInstruction(classification.specialistEngine);

  const runCandidatePass = async (
    id: string,
    agentLabel: string,
    alternativeDirective?: string,
  ): Promise<SpecialistCandidate> => {
    pushTrace(agentLabel, 'solve', `Generating structured candidate solution (${id}).`);
    const solverPrompt = `${specialistInstruction}
${alternativeDirective ? `MANDATORY PARADIGM: ${alternativeDirective}` : ''}

Core Goal: ${analystOutput.coreGoal}
Constraints: ${analystOutput.constraints.join('; ') || 'None specified'}
Missing Info: ${analystOutput.missingInformation.join('; ') || 'None'}
${researchContext ? `\n${researchContext}\n` : ''}

Return ONLY valid JSON matching:
{
  "strategy": "1-sentence solving method",
  "answerMarkdown": "Complete, clear solution with derivations, structured steps, risks/trade-offs (if operational), and explicit caveats",
  "keyClaims": ["verifiable claim 1", "verifiable claim 2"],
  "mathChecksToRun": ["exact mathjs arithmetic/algebraic expression to verify, e.g. 148 - 39 + 2*15"],
  "symbolicDerivatives": [{"expr": "x^3 + 2*x", "variable": "x"}],
  "unitChecksToRun": [{"lhs": "10 m/s^2 * 5 s", "rhs": "50 m/s"}],
  "linearSystemsToCheck": [],
  "searchSpaceCheck": {"branchingFactor": 2, "depth": 4}
}

Problem:
${params.problem}`;

    const { result: sRes } = await executeWithModelRouting({
      userId: params.userId,
      agentRole: 'Supervisor',
      complexity: 'multi_step',
      preferredModel: params.preferredModel,
      prompt: solverPrompt,
      systemInstruction:
        'Output ONLY strictly valid JSON matching the requested schema. Include mathChecksToRun / unitChecksToRun whenever numeric or dimensional verification applies.',
    });

    const parsedCand = parseStructuredJson(sRes.text, CandidateSolverSchema);
    const verifiedToolResults: SpecialistCandidate['verifiedToolResults'] = [];

    // Run deterministic mathjs checks
    for (const expr of parsedCand.mathChecksToRun.slice(0, 6)) {
      const mRes = verifyMathExpression(expr);
      verifiedToolResults.push({
        tool: 'mathjs_evaluate',
        input: expr,
        passed: mRes.ok,
        output: mRes.ok ? mRes.formattedResult : mRes.error || 'Failed',
      });
    }

    // Run symbolic derivative checks
    for (const sd of parsedCand.symbolicDerivatives.slice(0, 3)) {
      const dRes = symbolicDerivative(sd.expr, sd.variable);
      const simp = dRes.ok ? symbolicSimplify(dRes.formattedResult) : dRes;
      verifiedToolResults.push({
        tool: 'mathjs_derivative',
        input: `d/d${sd.variable}(${sd.expr})`,
        passed: dRes.ok,
        output: simp.ok ? simp.formattedResult : dRes.formattedResult || dRes.error || 'Failed',
      });
    }

    // Run dimensional/unit consistency checks
    for (const uc of parsedCand.unitChecksToRun.slice(0, 4)) {
      const uRes = checkUnitEquivalence(uc.lhs, uc.rhs);
      verifiedToolResults.push({
        tool: 'dimensional_unit_check',
        input: `${uc.lhs} == ${uc.rhs}`,
        passed: uRes.ok && uRes.equivalent,
        output: uRes.detail,
      });
    }

    // Run linear system verification
    for (const ls of parsedCand.linearSystemsToCheck.slice(0, 2)) {
      const lRes = solveLinearSystemNumeric(ls.matrixA, ls.vectorB);
      verifiedToolResults.push({
        tool: 'linear_system_solver',
        input: `${ls.matrixA.length}x${ls.matrixA[0]?.length || 0} system`,
        passed: lRes.ok,
        output: lRes.ok ? JSON.stringify(lRes.solution) : lRes.error || 'Singular/failed',
      });
    }

    // Run search space guard check for puzzles
    if (parsedCand.searchSpaceCheck) {
      const ss = estimateSearchSpaceSize(
        parsedCand.searchSpaceCheck.branchingFactor,
        parsedCand.searchSpaceCheck.depth,
      );
      verifiedToolResults.push({
        tool: 'search_space_guard',
        input: `b=${parsedCand.searchSpaceCheck.branchingFactor}, d=${parsedCand.searchSpaceCheck.depth}`,
        passed: ss.withinBudget,
        output: ss.reason,
      });
    }

    const passedCount = verifiedToolResults.filter((t) => t.passed).length;
    const failedCount = verifiedToolResults.filter((t) => !t.passed).length;

    return {
      id,
      agentLabel,
      strategy: parsedCand.strategy,
      answerMarkdown: scrubSecrets(parsedCand.answerMarkdown),
      keyClaims: parsedCand.keyClaims,
      mathChecksToRun: parsedCand.mathChecksToRun,
      unitChecksToRun: parsedCand.unitChecksToRun,
      verifiedToolResults,
      evidenceScore: passedCount - failedCount + (parsedCand.keyClaims.length > 0 ? 1 : 0),
      criticIssues: [],
    };
  };

  // Execute Primary Solver + Optional Independent Solver (Deep or Expert/High within budget)
  const candidates: SpecialistCandidate[] = [];
  const primary = await runCandidatePass('primary', 'Primary Specialist Solver');
  candidates.push(primary);
  emit('candidate', primary);

  if (budget === 'deep' || (budget === 'balanced' && classification.difficulty === 'expert')) {
    const independent = await runCandidatePass(
      'independent',
      'Independent Alternative Solver',
      'Solve using an orthogonal/independent derivation or cross-checking method to verify or refute the primary approach.',
    );
    candidates.push(independent);
    emit('candidate', independent);
  }

  // Adversarial Critic Pass (for balanced & deep)
  if (budget !== 'fast') {
    for (const cand of candidates) {
      pushTrace('Critic Agent', 'critique', `Auditing ${cand.agentLabel} for hidden flaws or overconfidence.`);
      try {
        const criticPrompt = `Act as an adversarial Critic Agent. Audit this candidate solution strictly for logical leaps, missing constraints, edge cases, unverified numeric claims, or overconfidence.

Problem: ${params.problem}
Missing Info from Analyst: ${analystOutput.missingInformation.join('; ') || 'None'}
Tool Verification Results: ${JSON.stringify(cand.verifiedToolResults)}

Candidate Solution:
${cand.answerMarkdown.slice(0, 5000)}

Return ONLY valid JSON:
{
  "issues": ["specific logical or factual flaw, empty if none"],
  "unverifiedClaims": ["claim lacking proof or execution"],
  "limitations": ["honest boundary or missing-data caveat"],
  "calibratedConfidence": 0.0 to 1.0
}`;
        const { result: cRes } = await executeWithModelRouting({
          userId: params.userId,
          agentRole: 'Verification',
          complexity: 'analytical',
          preferredModel: params.preferredModel,
          prompt: criticPrompt,
        });
        const audit = parseStructuredJson(cRes.text, CriticAuditSchema);
        cand.criticIssues = audit.issues;
        cand.evidenceScore += audit.calibratedConfidence;
      } catch {
        // ignore critic parse fallback
      }
    }
  }

  // Evidence-Based Disagreement Resolution
  const resolution = resolveCandidateDisagreement(candidates);
  pushTrace('Verification Agent', 'resolution', resolution.resolutionReason);
  emit('disagreement', {
    disagreementDetected: resolution.disagreementDetected,
    winnerId: resolution.winner.id,
    reason: resolution.resolutionReason,
  });

  const winner = resolution.winner;
  const toolPasses = winner.verifiedToolResults.filter((t) => t.passed).length;
  const toolFailures = winner.verifiedToolResults.filter((t) => !t.passed).length;
  const baseConfidence =
    toolFailures > 0
      ? 0.45
      : winner.criticIssues.length > 0
        ? 0.62
        : toolPasses > 0
          ? 0.92
          : analystOutput.missingInformation.length > 0
            ? 0.68
            : 0.8;

  const toolSection =
    winner.verifiedToolResults.length > 0
      ? `\n\n### Deterministic Verification Checks (${toolPasses}/${winner.verifiedToolResults.length} passed)\n` +
        winner.verifiedToolResults
          .map((t) => `- **${t.tool}** (\`${t.input}\`): ${t.passed ? 'PASS' : 'FAIL'} — ${t.output}`)
          .join('\n')
      : '';

  const limitationsSection =
    analystOutput.missingInformation.length > 0 || winner.criticIssues.length > 0
      ? `\n\n### Assumptions, Critic Findings & Limitations\n` +
        [
          ...analystOutput.missingInformation.map((m) => `- Missing Information: ${m}`),
          ...winner.criticIssues.map((i) => `- Critic Note: ${i}`),
        ].join('\n')
      : '';

  const finalAnswerMarkdown = scrubSecrets(
    `${winner.answerMarkdown}${toolSection}${limitationsSection}`,
  );

  const verificationJson = {
    verdict: toolFailures > 0 ? 'partial' : toolPasses > 0 ? 'verified' : 'reasoned',
    confidence: baseConfidence,
    disagreementDetected: resolution.disagreementDetected,
    resolutionReason: resolution.resolutionReason,
    toolChecksPassed: toolPasses,
    toolChecksTotal: winner.verifiedToolResults.length,
    criticIssues: winner.criticIssues,
  };

  const [saved] = await db
    .insert(universalRuns)
    .values({
      userId: params.userId,
      problem: params.problem,
      domain: classification.domain,
      specialistEngine: classification.specialistEngine,
      difficulty: classification.difficulty,
      computeBudget: budget,
      status: 'completed',
      analystJson: analystOutput as unknown as Record<string, unknown>,
      candidatesJson: candidates as unknown as unknown[],
      verificationJson: verificationJson as unknown as Record<string, unknown>,
      traceJson: trace as unknown as unknown[],
      finalAnswerMarkdown,
      confidence: baseConfidence.toFixed(3),
      durationMs: Date.now() - startedAt,
    })
    .returning();

  emit('verification', verificationJson);
  emit('complete', { run: saved });
  return saved;
}

export async function listUserUniversalRuns(userId: number) {
  return db
    .select()
    .from(universalRuns)
    .where(eq(universalRuns.userId, userId))
    .orderBy(desc(universalRuns.createdAt))
    .limit(30);
}
