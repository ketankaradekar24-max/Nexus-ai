import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { universalRuns } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import {
  detectSandboxCapabilities,
  solveNQueens,
  solveSudoku,
  symbolicDerivative,
  verifyMathExpression,
} from '../ai/specialistSolvers.ts';
import {
  listUserUniversalRuns,
  runUniversalProblemSolver,
  SUPPORTED_DOMAINS,
} from '../ai/universalEngine.ts';

const router = Router();

router.get('/universal/capabilities', requireAuth, (_req, res) => {
  res.json({
    domains: SUPPORTED_DOMAINS,
    specialists: [
      'coding_algorithm',
      'math_proof',
      'scientific_reasoning',
      'logic_puzzle',
      'data_statistical',
      'software_engineering',
      'research_evidence',
      'real_world_decision',
      'creative_generation',
      'multimodal_document',
      'general_reasoning',
    ],
    sandbox: detectSandboxCapabilities(),
  });
});

router.get('/universal/runs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const runs = await listUserUniversalRuns(req.dbUser!.id);
    res.json({ runs });
  } catch {
    res.status(500).json({ error: 'Failed to load universal solver runs.' });
  }
});

const universalSolveSchema = z.object({
  problem: z.string().min(3).max(20000),
  computeBudget: z.enum(['fast', 'balanced', 'deep']).optional().default('balanced'),
  model: z.string().max(120).optional(),
  codingLanguage: z.string().max(40).optional().default('typescript'),
  stream: z.boolean().optional().default(true),
});

router.post('/universal/solve', requireAuth, async (req: AuthRequest, res) => {
  const parsed = universalSolveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a clear problem statement (at least 3 characters).' });
    return;
  }

  const u = req.dbUser!;

  if (!parsed.data.stream) {
    try {
      const run = await runUniversalProblemSolver({
        userId: u.id,
        problem: parsed.data.problem,
        computeBudget: parsed.data.computeBudget,
        preferredModel: parsed.data.model || u.preferredModel,
        codingLanguage: parsed.data.codingLanguage,
      });
      res.json({ run });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Universal solver failed.',
      });
    }
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    const run = await runUniversalProblemSolver({
      userId: u.id,
      problem: parsed.data.problem,
      computeBudget: parsed.data.computeBudget,
      preferredModel: parsed.data.model || u.preferredModel,
      codingLanguage: parsed.data.codingLanguage,
      onEvent: sendEvent,
    });
    if (!res.writableEnded) {
      sendEvent('done', { run });
      res.end();
    }
  } catch (err) {
    sendEvent('error', {
      message: err instanceof Error ? err.message : 'Universal solver failed.',
    });
    if (!res.writableEnded) res.end();
  }
});

router.delete('/universal/runs/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db
      .delete(universalRuns)
      .where(and(eq(universalRuns.id, id), eq(universalRuns.userId, req.dbUser!.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete universal run.' });
  }
});

router.post('/universal/tools/math', requireAuth, (req, res) => {
  const mode = req.body?.mode === 'derivative' ? 'derivative' : 'evaluate';
  const expression = String(req.body?.expression || '');
  const variable = String(req.body?.variable || 'x');
  const out =
    mode === 'derivative'
      ? symbolicDerivative(expression, variable)
      : verifyMathExpression(expression);
  res.status(out.ok ? 200 : 400).json(out);
});

router.post('/universal/tools/puzzle', requireAuth, (req, res) => {
  const type = req.body?.type;
  if (type === 'nqueens') {
    const out = solveNQueens(Number(req.body?.n || 8));
    res.status(out.ok ? 200 : 400).json(out);
    return;
  }
  if (type === 'sudoku') {
    const out = solveSudoku(req.body?.grid);
    res.status(out.ok ? 200 : 400).json(out);
    return;
  }
  res.status(400).json({ error: 'Supported puzzle tools: nqueens, sudoku.' });
});

export default router;
