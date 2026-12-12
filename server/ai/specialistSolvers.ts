import { execFileSync } from 'node:child_process';
import { all, create, type MathJsInstance } from 'mathjs';

const math: MathJsInstance = create(all, {});
const limitedEvaluate = math.evaluate;

// Disable unsafe meta-programming functions inside mathjs
math.import(
  {
    import: () => {
      throw new Error('Function import is disabled in sandbox.');
    },
    createUnit: () => {
      throw new Error('Function createUnit is disabled in sandbox.');
    },
    reviver: () => {
      throw new Error('Function reviver is disabled in sandbox.');
    },
  },
  { override: true },
);

export interface MathVerificationResult {
  ok: boolean;
  expression: string;
  formattedResult: string;
  numericValue?: number;
  error?: string;
}

export function verifyMathExpression(
  expression: string,
  scope: Record<string, unknown> = {},
): MathVerificationResult {
  const clean = (expression || '').trim();
  if (!clean || clean.length > 600) {
    return {
      ok: false,
      expression: clean,
      formattedResult: '',
      error: 'Math expression must be between 1 and 600 characters.',
    };
  }
  if (/(process|require|global|window|__proto__|constructor|prototype)/i.test(clean)) {
    return {
      ok: false,
      expression: clean,
      formattedResult: '',
      error: 'Blocked unsafe identifier in math expression.',
    };
  }
  try {
    const val = limitedEvaluate(clean, { ...scope });
    const formattedResult = math.format(val, { precision: 14 });
    const numericValue =
      typeof val === 'number' && Number.isFinite(val) ? val : undefined;
    return {
      ok: true,
      expression: clean,
      formattedResult,
      numericValue,
    };
  } catch (err) {
    return {
      ok: false,
      expression: clean,
      formattedResult: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function symbolicSimplify(expression: string): MathVerificationResult {
  const clean = (expression || '').trim();
  try {
    const node = math.simplify(clean);
    return {
      ok: true,
      expression: clean,
      formattedResult: node.toString(),
    };
  } catch (err) {
    return {
      ok: false,
      expression: clean,
      formattedResult: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function symbolicDerivative(
  expression: string,
  variable = 'x',
): MathVerificationResult {
  const clean = (expression || '').trim();
  const cleanVar = variable.replace(/[^a-zA-Z0-9_]/g, '') || 'x';
  try {
    const node = math.derivative(clean, cleanVar);
    return {
      ok: true,
      expression: `d/d${cleanVar}(${clean})`,
      formattedResult: node.toString(),
    };
  } catch (err) {
    return {
      ok: false,
      expression: clean,
      formattedResult: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function solveLinearSystemNumeric(
  matrixA: number[][],
  vectorB: number[],
): { ok: boolean; solution?: number[]; residualNorm?: number; error?: string } {
  try {
    if (!matrixA.length || matrixA.length !== vectorB.length) {
      return { ok: false, error: 'Matrix dimensions do not match vector b.' };
    }
    const sol = math.lusolve(matrixA, vectorB) as number[][];
    const flat = sol.map((r) => Number(r[0]));
    if (flat.some((v) => !Number.isFinite(v))) {
      return { ok: false, error: 'Linear system is singular or has non-finite values.' };
    }
    // Verify residual ||Ax - b||_inf
    let maxErr = 0;
    for (let i = 0; i < matrixA.length; i++) {
      let rowSum = 0;
      for (let j = 0; j < matrixA[i].length; j++) {
        rowSum += matrixA[i][j] * flat[j];
      }
      maxErr = Math.max(maxErr, Math.abs(rowSum - vectorB[i]));
    }
    return {
      ok: maxErr < 1e-6,
      solution: flat.map((v) => Number(v.toFixed(10))),
      residualNorm: maxErr,
      ...(maxErr >= 1e-6 ? { error: `Residual norm too high (${maxErr})` } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function checkUnitEquivalence(
  lhsExpr: string,
  rhsExpr: string,
): { ok: boolean; equivalent: boolean; lhs: string; rhs: string; detail: string } {
  try {
    const lhsVal = limitedEvaluate(lhsExpr);
    const rhsVal = limitedEvaluate(rhsExpr);
    const eqResult = math.equal(lhsVal, rhsVal);
    const equivalent = Boolean(eqResult);
    return {
      ok: true,
      equivalent,
      lhs: math.format(lhsVal, { precision: 10 }),
      rhs: math.format(rhsVal, { precision: 10 }),
      detail: equivalent
        ? 'Dimensional units and magnitudes are verified equal.'
        : 'Values or units are not equal.',
    };
  } catch (err) {
    return {
      ok: false,
      equivalent: false,
      lhs: lhsExpr,
      rhs: rhsExpr,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

// ============================================================================
// Logic & Puzzle Deterministic Solvers (with Search-Space Budget Guard)
// ============================================================================

export function estimateSearchSpaceSize(
  branchingFactor: number,
  depth: number,
  maxBudget = 500_000,
): { states: number; withinBudget: boolean; reason: string } {
  if (branchingFactor <= 0 || depth <= 0) {
    return { states: 1, withinBudget: true, reason: 'Trivial search space.' };
  }
  const logStates = depth * Math.log10(branchingFactor);
  if (logStates > 9) {
    return {
      states: Number.POSITIVE_INFINITY,
      withinBudget: false,
      reason: `Estimated search space (~10^${logStates.toFixed(1)}) exceeds deterministic budget (${maxBudget.toLocaleString()} states). Use constraint propagation, DP, or mathematical reduction instead of brute force.`,
    };
  }
  const states = Math.round(Math.pow(branchingFactor, depth));
  return {
    states,
    withinBudget: states <= maxBudget,
    reason:
      states <= maxBudget
        ? `Search space (${states.toLocaleString()} states) is within budget.`
        : `Search space (${states.toLocaleString()} states) exceeds budget (${maxBudget.toLocaleString()}).`,
  };
}

export function solveNQueens(n: number): {
  ok: boolean;
  n: number;
  board?: number[];
  nodesExplored: number;
  error?: string;
} {
  if (!Number.isInteger(n) || n < 1 || n > 14) {
    return {
      ok: false,
      n,
      nodesExplored: 0,
      error:
        n > 14
          ? `N=${n} exceeds bounded backtracking demo cap (N<=14); use explicit modular construction for large N.`
          : 'N must be a positive integer.',
    };
  }
  const cols = new Set<number>();
  const diag1 = new Set<number>();
  const diag2 = new Set<number>();
  const board = new Array<number>(n).fill(-1);
  let nodes = 0;

  const dfs = (row: number): boolean => {
    nodes++;
    if (nodes > 250_000) return false;
    if (row === n) return true;
    for (let col = 0; col < n; col++) {
      if (cols.has(col) || diag1.has(row - col) || diag2.has(row + col)) continue;
      cols.add(col);
      diag1.add(row - col);
      diag2.add(row + col);
      board[row] = col;
      if (dfs(row + 1)) return true;
      cols.delete(col);
      diag1.delete(row - col);
      diag2.delete(row + col);
      board[row] = -1;
    }
    return false;
  };

  const found = dfs(0);
  return {
    ok: found,
    n,
    board: found ? board : undefined,
    nodesExplored: nodes,
    ...(found ? {} : { error: `No valid placement exists for N=${n}.` }),
  };
}

export function solveSudoku(grid: number[][]): {
  ok: boolean;
  solution?: number[][];
  nodesExplored: number;
  error?: string;
} {
  if (
    !Array.isArray(grid) ||
    grid.length !== 9 ||
    grid.some((row) => !Array.isArray(row) || row.length !== 9)
  ) {
    return { ok: false, nodesExplored: 0, error: 'Sudoku grid must be 9x9.' };
  }

  const board = grid.map((r) => [...r]);
  const isValid = (r: number, c: number, val: number): boolean => {
    for (let i = 0; i < 9; i++) {
      if (board[r][i] === val || board[i][c] === val) return false;
    }
    const br = Math.floor(r / 3) * 3;
    const bc = Math.floor(c / 3) * 3;
    for (let dr = 0; dr < 3; dr++) {
      for (let dc = 0; dc < 3; dc++) {
        if (board[br + dr][bc + dc] === val) return false;
      }
    }
    return true;
  };

  // Validate initial clues
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = board[r][c];
      if (v !== 0) {
        if (v < 1 || v > 9) {
          return { ok: false, nodesExplored: 0, error: `Invalid digit ${v} at (${r},${c}).` };
        }
        board[r][c] = 0;
        const valid = isValid(r, c, v);
        board[r][c] = v;
        if (!valid) {
          return { ok: false, nodesExplored: 0, error: `Initial board violates Sudoku constraint at (${r},${c}).` };
        }
      }
    }
  }

  let nodes = 0;
  const maxNodes = 250_000;

  const solve = (): boolean => {
    nodes++;
    if (nodes > maxNodes) return false;

    // MRV heuristic: pick empty cell with fewest valid candidates
    let bestR = -1;
    let bestC = -1;
    let bestCandidates: number[] = [];

    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (board[r][c] === 0) {
          const cands: number[] = [];
          for (let v = 1; v <= 9; v++) {
            if (isValid(r, c, v)) cands.push(v);
          }
          if (cands.length === 0) return false;
          if (bestR === -1 || cands.length < bestCandidates.length) {
            bestR = r;
            bestC = c;
            bestCandidates = cands;
            if (cands.length === 1) break;
          }
        }
      }
      if (bestR !== -1 && bestCandidates.length === 1) break;
    }

    if (bestR === -1) return true; // all cells filled

    for (const v of bestCandidates) {
      board[bestR][bestC] = v;
      if (solve()) return true;
      board[bestR][bestC] = 0;
    }
    return false;
  };

  const solved = solve();
  return {
    ok: solved,
    solution: solved ? board : undefined,
    nodesExplored: nodes,
    ...(solved ? {} : { error: 'No Sudoku solution found within node budget.' }),
  };
}

export interface CspConstraint<T> {
  vars: string[];
  predicate: (assignment: Record<string, T>) => boolean;
}

export function solveFiniteCsp<T>(
  variables: string[],
  domains: Record<string, T[]>,
  constraints: CspConstraint<T>[],
  maxNodes = 150_000,
): {
  ok: boolean;
  assignment?: Record<string, T>;
  nodesExplored: number;
  error?: string;
} {
  let estStates = 1;
  for (const v of variables) {
    const len = domains[v]?.length ?? 0;
    if (len === 0) {
      return { ok: false, nodesExplored: 0, error: `Empty domain for variable "${v}".` };
    }
    estStates = Math.min(10_000_000, estStates * len);
  }

  let nodes = 0;
  const assignment: Record<string, T> = {};
  const assigned = new Set<string>();

  const isConsistentWithAssigned = (): boolean => {
    for (const c of constraints) {
      if (c.vars.every((v) => assigned.has(v))) {
        if (!c.predicate(assignment)) return false;
      }
    }
    return true;
  };

  // Order variables by smallest domain first
  const orderedVars = [...variables].sort(
    (a, b) => (domains[a]?.length || 0) - (domains[b]?.length || 0),
  );

  const dfs = (idx: number): boolean => {
    nodes++;
    if (nodes > maxNodes) return false;
    if (idx === orderedVars.length) return true;
    const v = orderedVars[idx];
    for (const val of domains[v]) {
      assignment[v] = val;
      assigned.add(v);
      if (isConsistentWithAssigned() && dfs(idx + 1)) {
        return true;
      }
      assigned.delete(v);
      delete assignment[v];
    }
    return false;
  };

  const ok = dfs(0);
  return {
    ok,
    assignment: ok ? { ...assignment } : undefined,
    nodesExplored: nodes,
    ...(ok
      ? {}
      : {
          error:
            nodes > maxNodes
              ? `Search aborted at node cap (${maxNodes.toLocaleString()}, naive space ~${estStates.toLocaleString()}).`
              : 'No assignment satisfies all constraints.',
        }),
  };
}

export interface SandboxCapabilities {
  nodeWorkerIsolated: boolean;
  esbuildTs: boolean;
  python3Available: boolean;
  cppAvailable: boolean;
  mathEngine: boolean;
  cspSolver: boolean;
}

let cachedCaps: SandboxCapabilities | null = null;

export function detectSandboxCapabilities(): SandboxCapabilities {
  if (cachedCaps) return cachedCaps;
  const hasBinary = (cmd: string): boolean => {
    try {
      execFileSync('which', [cmd], { stdio: 'ignore', timeout: 1000 });
      return true;
    } catch {
      return false;
    }
  };
  cachedCaps = {
    nodeWorkerIsolated: true,
    esbuildTs: true,
    python3Available: hasBinary('python3'),
    cppAvailable: hasBinary('g++'),
    mathEngine: true,
    cspSolver: true,
  };
  return cachedCaps;
}
