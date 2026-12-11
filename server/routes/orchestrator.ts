import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { agentRuns, challengeSpecs, conversations, messages } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import {
  createOrchestratorPlan,
  executeOrchestratorRun,
  ExecutionPlanSchema,
  PlanStepSchema,
  setRunControlState,
  validatePlanDag,
} from '../ai/orchestrator.ts';
import { listRegisteredTools } from '../ai/toolRegistry.ts';
import { recordAuditLog } from '../utils/security.ts';

const router = Router();

router.get('/orchestrator/tools', requireAuth, (_req, res) => {
  res.json({ tools: listRegisteredTools() });
});

router.get('/orchestrator/runs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const runs = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.userId, u.id))
      .orderBy(desc(agentRuns.updatedAt))
      .limit(40);
    res.json({ runs });
  } catch (err) {
    console.error('Failed to list orchestrator runs:', err);
    res.status(500).json({ error: 'Failed to load orchestration runs.' });
  }
});

router.get('/orchestrator/runs/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.id, id), eq(agentRuns.userId, u.id)))
      .limit(1);
    if (!run) {
      res.status(404).json({ error: 'Orchestration run not found.' });
      return;
    }
    res.json({ run });
  } catch {
    res.status(500).json({ error: 'Failed to load orchestration run.' });
  }
});

const createRunSchema = z.object({
  objective: z.string().min(3).max(8000),
  projectId: z.number().int().positive().nullable().optional(),
  mode: z.enum(['orchestrator', 'challenge']).optional().default('orchestrator'),
  preferredModel: z.string().max(120).optional(),
  attachedFileIds: z.array(z.number().int().positive()).max(10).optional(),
  additionalContext: z.string().max(4000).optional(),
});

router.post('/orchestrator/runs', requireAuth, async (req: AuthRequest, res) => {
  const parsed = createRunSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a clear task objective (minimum 3 characters).' });
    return;
  }

  try {
    const u = req.dbUser!;
    const { run, securityBlocked } = await createOrchestratorPlan({
      userId: u.id,
      objective: parsed.data.objective,
      projectId: parsed.data.projectId ?? null,
      mode: parsed.data.mode,
      preferredModel: parsed.data.preferredModel || u.preferredModel,
      attachedFileIds: parsed.data.attachedFileIds,
      additionalContext: parsed.data.additionalContext,
    });

    await recordAuditLog({
      userId: u.id,
      action: securityBlocked ? 'orchestrator_blocked' : 'orchestrator_planned',
      resourceType: 'agent_run',
      resourceId: run.id,
      ipAddress: req.ip,
    });

    res.status(securityBlocked ? 403 : 201).json({ run, securityBlocked });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create execution plan.',
    });
  }
});

router.post('/orchestrator/runs/:id/execute', requireAuth, async (req: AuthRequest, res) => {
  const u = req.dbUser!;
  const runId = Number(req.params.id);

  const [existing] = await db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, u.id)))
    .limit(1);

  if (!existing) {
    res.status(404).json({ error: 'Orchestration run not found.' });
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

  req.on('close', () => {
    // Allow pause/cancel to persist cleanly without crashing stream
  });

  try {
    const finalRun = await executeOrchestratorRun({
      runId,
      userId: u.id,
      preferredModel: req.body?.preferredModel || u.preferredModel,
      onEvent: sendEvent,
    });
    if (!res.writableEnded) {
      sendEvent('complete', { run: finalRun });
      res.end();
    }
  } catch (err) {
    sendEvent('error', {
      message: err instanceof Error ? err.message : 'Orchestrator execution failed.',
    });
    if (!res.writableEnded) res.end();
  }
});

const controlSchema = z.object({
  action: z.enum(['approve_step', 'reject_step', 'pause', 'resume', 'cancel', 'update_plan']),
  stepId: z.string().optional(),
  reason: z.string().max(400).optional(),
  steps: z.array(PlanStepSchema).optional(),
});

router.post('/orchestrator/runs/:id/control', requireAuth, async (req: AuthRequest, res) => {
  const parsed = controlSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid human-in-the-loop control command.' });
    return;
  }

  const u = req.dbUser!;
  const runId = Number(req.params.id);
  const [run] = await db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, u.id)))
    .limit(1);

  if (!run) {
    res.status(404).json({ error: 'Orchestration run not found.' });
    return;
  }

  const plan = ExecutionPlanSchema.parse(run.planJson);
  const trace = [...((run.traceJson as unknown[]) || [])];
  let nextStatus = run.status;
  const { action, stepId, reason, steps } = parsed.data;

  if (action === 'approve_step') {
    if (!stepId) {
      res.status(400).json({ error: 'stepId is required to approve a step.' });
      return;
    }
    const target = plan.steps.find((s) => s.id === stepId);
    if (!target) {
      res.status(404).json({ error: `Step "${stepId}" not found.` });
      return;
    }
    target.approved = true;
    if (target.status === 'awaiting_approval') {
      target.status = 'pending';
    }
    nextStatus = 'running';
    trace.push({
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      phase: 'control',
      agent: 'Supervisor',
      stepId,
      message: `Human approved sensitive step "${target.title}".`,
    });
  } else if (action === 'reject_step') {
    if (!stepId) {
      res.status(400).json({ error: 'stepId is required to reject a step.' });
      return;
    }
    const target = plan.steps.find((s) => s.id === stepId);
    if (!target) {
      res.status(404).json({ error: `Step "${stepId}" not found.` });
      return;
    }
    target.approved = false;
    target.status = 'rejected';
    target.error = reason || 'Rejected by human operator.';
    nextStatus = 'running';
    trace.push({
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      phase: 'control',
      agent: 'Supervisor',
      stepId,
      message: `Human rejected step "${target.title}": ${target.error}`,
    });
  } else if (action === 'pause') {
    setRunControlState(runId, { paused: true });
    nextStatus = 'paused';
    trace.push({
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      phase: 'control',
      agent: 'Supervisor',
      message: 'Pause requested by operator.',
    });
  } else if (action === 'resume') {
    setRunControlState(runId, { paused: false, cancelled: false });
    nextStatus = 'running';
    trace.push({
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      phase: 'control',
      agent: 'Supervisor',
      message: 'Resume requested by operator.',
    });
  } else if (action === 'cancel') {
    setRunControlState(runId, { cancelled: true });
    nextStatus = 'cancelled';
    trace.push({
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      phase: 'control',
      agent: 'Supervisor',
      message: 'Run cancelled by operator.',
    });
  } else if (action === 'update_plan') {
    if (!steps || steps.length === 0) {
      res.status(400).json({ error: 'Updated steps array is required.' });
      return;
    }
    const updatedPlan = { ...plan, steps };
    const dag = validatePlanDag(updatedPlan);
    if (!dag.valid) {
      res.status(400).json({ error: dag.error });
      return;
    }
    plan.steps = steps;
    trace.push({
      seq: trace.length + 1,
      timestamp: new Date().toISOString(),
      phase: 'control',
      agent: 'Planning',
      message: `Execution plan edited by operator (${steps.length} steps).`,
    });
  }

  const [updated] = await db
    .update(agentRuns)
    .set({
      status: nextStatus,
      planJson: plan as unknown as Record<string, unknown>,
      traceJson: trace,
      updatedAt: new Date(),
    })
    .where(eq(agentRuns.id, runId))
    .returning();

  await recordAuditLog({
    userId: u.id,
    action: `orchestrator_control_${action}`,
    resourceType: 'agent_run',
    resourceId: runId,
    ipAddress: req.ip,
  });

  res.json({ run: updated });
});

router.get('/orchestrator/runs/:id/trace', requireAuth, async (req: AuthRequest, res) => {
  const u = req.dbUser!;
  const runId = Number(req.params.id);
  const [run] = await db
    .select()
    .from(agentRuns)
    .where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, u.id)))
    .limit(1);

  if (!run) {
    res.status(404).json({ error: 'Orchestration run not found.' });
    return;
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="nexus-ai-trace-run-${run.id}.json"`,
  );
  res.json({
    exportedAt: new Date().toISOString(),
    runId: run.id,
    mode: run.mode,
    objective: run.objective,
    status: run.status,
    plan: run.planJson,
    routingDecisions: run.routingDecisionsJson,
    verification: run.verificationJson,
    metrics: run.metricsJson,
    checkpoints: run.checkpointsJson,
    trace: run.traceJson,
    deliverableMarkdown: run.deliverableMarkdown,
  });
});

router.delete('/orchestrator/runs/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const runId = Number(req.params.id);
    await db
      .delete(agentRuns)
      .where(and(eq(agentRuns.id, runId), eq(agentRuns.userId, u.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete orchestration run.' });
  }
});

// Challenge Workspace Endpoints
router.get('/challenges', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const list = await db
      .select()
      .from(challengeSpecs)
      .where(eq(challengeSpecs.userId, u.id))
      .orderBy(desc(challengeSpecs.updatedAt))
      .limit(30);
    res.json({ challenges: list });
  } catch {
    res.status(500).json({ error: 'Failed to load challenge specifications.' });
  }
});

const createChallengeSchema = z.object({
  title: z.string().min(2).max(160),
  problemStatement: z.string().min(5).max(12000),
  inputFileIds: z.array(z.number().int().positive()).max(10).optional().default([]),
  expectedOutputFormat: z.string().max(4000).optional().default(''),
  constraints: z.string().max(4000).optional().default(''),
  evaluationRequirements: z.string().max(4000).optional().default(''),
});

router.post('/challenges', requireAuth, async (req: AuthRequest, res) => {
  const parsed = createChallengeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a challenge title and problem statement.' });
    return;
  }

  try {
    const u = req.dbUser!;
    const additionalContext = [
      parsed.data.expectedOutputFormat && `Expected Output Format:\n${parsed.data.expectedOutputFormat}`,
      parsed.data.constraints && `Constraints:\n${parsed.data.constraints}`,
      parsed.data.evaluationRequirements && `Evaluation Requirements:\n${parsed.data.evaluationRequirements}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { run, securityBlocked } = await createOrchestratorPlan({
      userId: u.id,
      objective: `${parsed.data.title}\n\n${parsed.data.problemStatement}`,
      mode: 'challenge',
      preferredModel: u.preferredModel,
      attachedFileIds: parsed.data.inputFileIds,
      additionalContext,
    });

    const [challenge] = await db
      .insert(challengeSpecs)
      .values({
        userId: u.id,
        agentRunId: run.id,
        title: parsed.data.title,
        problemStatement: parsed.data.problemStatement,
        inputFilesJson: parsed.data.inputFileIds,
        expectedOutputFormat: parsed.data.expectedOutputFormat,
        constraints: parsed.data.constraints,
        evaluationRequirements: parsed.data.evaluationRequirements,
      })
      .returning();

    res.status(securityBlocked ? 403 : 201).json({ challenge, run, securityBlocked });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create challenge.',
    });
  }
});

export interface FormatValidationCheck {
  check: string;
  passed: boolean;
  detail: string;
}

export function validateChallengeOutput(
  content: string,
  expectedOutputFormat: string,
): {
  valid: boolean;
  formatDetected: string;
  checks: FormatValidationCheck[];
} {
  const checks: FormatValidationCheck[] = [];
  const trimmed = (content || '').trim();
  const fmt = (expectedOutputFormat || '').toLowerCase();

  checks.push({
    check: 'Non-empty deliverable',
    passed: trimmed.length >= 20,
    detail: trimmed.length >= 20 ? `${trimmed.length} chars generated` : 'Deliverable is empty or too short',
  });

  const hasSecretLeak = /(GEMINI_API_KEY\s*=|AIza[0-9A-Za-z\-_]{20,}|SQL_PASSWORD\s*=)/.test(trimmed);
  checks.push({
    check: 'No leaked secrets',
    passed: !hasSecretLeak,
    detail: hasSecretLeak ? 'Potential credential literal detected in output' : 'Clean of credential literals',
  });

  let formatDetected = 'markdown';
  if (/json/.test(fmt)) {
    formatDetected = 'json';
    const jsonFence = trimmed.match(/```json\s*([\s\S]*?)```/i)?.[1] ?? trimmed;
    const startIdx = Math.min(
      jsonFence.indexOf('{') === -1 ? Number.MAX_SAFE_INTEGER : jsonFence.indexOf('{'),
      jsonFence.indexOf('[') === -1 ? Number.MAX_SAFE_INTEGER : jsonFence.indexOf('['),
    );
    const endIdx = Math.max(jsonFence.lastIndexOf('}'), jsonFence.lastIndexOf(']'));
    if (startIdx < Number.MAX_SAFE_INTEGER && endIdx > startIdx) {
      try {
        const parsed = JSON.parse(jsonFence.slice(startIdx, endIdx + 1));
        const itemCount = Array.isArray(parsed)
          ? parsed.length
          : typeof parsed === 'object' && parsed !== null
            ? Object.keys(parsed).length
            : 0;
        checks.push({
          check: 'Valid JSON syntax',
          passed: itemCount > 0,
          detail: itemCount > 0 ? `Parsed valid JSON (${itemCount} top-level entries)` : 'JSON object/array is empty',
        });
      } catch (err) {
        checks.push({
          check: 'Valid JSON syntax',
          passed: false,
          detail: err instanceof Error ? err.message : 'JSON parse failed',
        });
      }
    } else {
      checks.push({
        check: 'Valid JSON syntax',
        passed: false,
        detail: 'No valid JSON object or array block found in output',
      });
    }
  } else if (/csv/.test(fmt)) {
    formatDetected = 'csv';
    const csvFence = trimmed.match(/```csv\s*([\s\S]*?)```/i)?.[1] ?? trimmed;
    const lines = csvFence
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.includes(','));
    if (lines.length >= 2) {
      const headerCols = lines[0].split(',').length;
      const consistent = lines.slice(1).every((l) => l.split(',').length === headerCols);
      const uniqueRows = new Set(lines.slice(1)).size;
      checks.push({
        check: 'CSV header & column consistency',
        passed: consistent && headerCols >= 2,
        detail: `${lines.length - 1} data rows, ${headerCols} columns, consistent=${consistent}`,
      });
      checks.push({
        check: 'No duplicate CSV rows',
        passed: uniqueRows === lines.length - 1,
        detail: `${uniqueRows}/${lines.length - 1} unique rows`,
      });
    } else {
      checks.push({
        check: 'CSV structure present',
        passed: false,
        detail: 'Expected header + at least 1 comma-separated data row',
      });
    }
  } else if (/(code|typescript|python|sql|script)/.test(fmt)) {
    formatDetected = 'code';
    const hasFence = /```[a-z]*\n[\s\S]+?```/i.test(trimmed);
    checks.push({
      check: 'Executable code block present',
      passed: hasFence,
      detail: hasFence ? 'Structured code block included' : 'Missing fenced code block',
    });
  }

  return {
    valid: checks.every((c) => c.passed),
    formatDetected,
    checks,
  };
}

router.post('/challenges/:id/sync', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    const [challenge] = await db
      .select()
      .from(challengeSpecs)
      .where(and(eq(challengeSpecs.id, id), eq(challengeSpecs.userId, u.id)))
      .limit(1);
    if (!challenge || !challenge.agentRunId) {
      res.status(404).json({ error: 'Challenge or linked run not found.' });
      return;
    }
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, challenge.agentRunId))
      .limit(1);
    if (!run) {
      res.status(404).json({ error: 'Linked orchestration run not found.' });
      return;
    }
    const formatValidation = validateChallengeOutput(
      run.deliverableMarkdown || '',
      challenge.expectedOutputFormat || '',
    );
    const baseReport = (run.verificationJson as Record<string, unknown>) || {};
    const existingChecks = Array.isArray(baseReport.checks) ? baseReport.checks : [];
    const mergedReport = {
      ...baseReport,
      formatValidation,
      checks: [
        ...existingChecks,
        ...formatValidation.checks.map((fc) => ({
          requirement: `[Format] ${fc.check}`,
          satisfied: fc.passed,
          evidence: fc.detail,
        })),
      ],
    };

    const [updated] = await db
      .update(challengeSpecs)
      .set({
        solutionMarkdown: run.deliverableMarkdown,
        validationReportJson: mergedReport,
        updatedAt: new Date(),
      })
      .where(eq(challengeSpecs.id, id))
      .returning();

    res.json({ challenge: updated, run });
  } catch {
    res.status(500).json({ error: 'Failed to sync challenge results.' });
  }
});

router.delete('/challenges/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    await db
      .delete(challengeSpecs)
      .where(and(eq(challengeSpecs.id, id), eq(challengeSpecs.userId, u.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete challenge.' });
  }
});

// Clean Submission Source Code ZIP Export (strictly excludes node_modules, dist, .env, secrets, storage, .git)
export function getCleanSourceFileList(rootDir: string): string[] {
  const excludedDirs = new Set([
    'node_modules',
    'dist',
    '.git',
    'storage',
    '.aistudio',
    '.gmp_cache',
    'drizzle',
  ]);
  const excludedFilePatterns = [
    /^\.env/i,
    /\.zip$/i,
    /\.log$/i,
    /\.DS_Store$/,
    /firebase-adminsdk.*\.json$/i,
    /service[-_]?account.*\.json$/i,
  ];

  const files: string[] = [];

  const walk = (relDir: string) => {
    const absDir = path.join(rootDir, relDir);
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const relPath = relDir ? path.posix.join(relDir, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (!excludedDirs.has(entry.name)) {
          walk(relPath);
        }
      } else if (entry.isFile()) {
        if (!excludedFilePatterns.some((pat) => pat.test(entry.name))) {
          files.push(relPath);
        }
      }
    }
  };

  walk('');
  return files.sort();
}

router.get('/submission/source-zip', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const rootDir = process.cwd();
    const files = getCleanSourceFileList(rootDir);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="nexus-ai-source-submission.zip"');

    const zip = new JSZip();
    for (const relPath of files) {
      zip.file(relPath, fs.readFileSync(path.join(rootDir, relPath)));
    }
    const buffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    res.send(buffer);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build source archive.',
      });
    }
  }
});

router.get('/submission/checklist', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const rootDir = process.cwd();
    const cleanFiles = getCleanSourceFileList(rootDir);
    const requiredDocs = [
      'README.md',
      'ARCHITECTURE.md',
      'TESTING.md',
      'SECURITY.md',
      'INTERVIEW_PREP.md',
      '.env.example',
    ];
    const docChecks = requiredDocs.map((docName) => ({
      name: docName,
      present: fs.existsSync(path.join(rootDir, docName)),
    }));
    const [recentRuns, recentChallenges] = await Promise.all([
      db.select().from(agentRuns).where(eq(agentRuns.userId, u.id)).limit(10),
      db.select().from(challengeSpecs).where(eq(challengeSpecs.userId, u.id)).limit(10),
    ]);
    const hasNoExcludedJunk = !cleanFiles.some(
      (f) => f.startsWith('node_modules/') || f.startsWith('.env') || f.endsWith('.zip'),
    );

    res.json({
      cleanFileCount: cleanFiles.length,
      hasNoExcludedJunk,
      docs: docChecks,
      agentRunsRecorded: recentRuns.length,
      challengesRecorded: recentChallenges.length,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to inspect submission checklist.',
    });
  }
});

router.get('/submission/transcript', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const convId = req.query.conversationId ? Number(req.query.conversationId) : null;
    const format = req.query.format === 'json' ? 'json' : 'md';

    const runs = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.userId, u.id))
      .orderBy(desc(agentRuns.createdAt))
      .limit(10);

    let convData: { title: string; messages: Array<{ role: string; content: string; model: string }> } | null =
      null;
    if (convId && Number.isFinite(convId)) {
      const [conv] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.id, convId), eq(conversations.userId, u.id)))
        .limit(1);
      if (conv) {
        const msgs = await db
          .select()
          .from(messages)
          .where(eq(messages.conversationId, conv.id))
          .orderBy(asc(messages.createdAt), asc(messages.id));
        convData = {
          title: conv.title,
          messages: msgs.map((m) => ({ role: m.role, content: m.content, model: m.model })),
        };
      }
    } else {
      const [latestConv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.userId, u.id))
        .orderBy(desc(conversations.updatedAt))
        .limit(1);
      if (latestConv) {
        const msgs = await db
          .select()
          .from(messages)
          .where(eq(messages.conversationId, latestConv.id))
          .orderBy(asc(messages.createdAt), asc(messages.id));
        convData = {
          title: latestConv.title,
          messages: msgs.map((m) => ({ role: m.role, content: m.content, model: m.model })),
        };
      }
    }

    if (format === 'json') {
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="nexus-ai-hackathon-transcript.json"',
      );
      res.json({
        exportedAt: new Date().toISOString(),
        conversation: convData,
        orchestrationRuns: runs.map((r) => ({
          id: r.id,
          mode: r.mode,
          objective: r.objective,
          status: r.status,
          metrics: r.metricsJson,
          verification: r.verificationJson,
          trace: r.traceJson,
        })),
      });
      return;
    }

    const mdLines = [
      '# NEXUS AI — AI Coding & Agent Orchestration Transcript',
      `Exported: ${new Date().toISOString()}`,
      '',
      ...(convData
        ? [
            `## Conversation: ${convData.title}`,
            '',
            ...convData.messages.map(
              (m) => `### ${m.role.toUpperCase()}${m.model ? ` (${m.model})` : ''}\n\n${m.content}\n`,
            ),
          ]
        : ['## Conversations', 'No recorded chat transcript yet.', '']),
      `## Agent Orchestration Runs (${runs.length})`,
      '',
      ...runs.map(
        (r) =>
          `### Run #${r.id} [${r.mode}] — ${r.status}\n**Objective:** ${r.objective}\n\n${
            r.deliverableMarkdown ? `${r.deliverableMarkdown.slice(0, 2500)}\n` : '_No deliverable yet._\n'
          }`,
      ),
    ];

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="nexus-ai-hackathon-transcript.md"',
    );
    res.send(mdLines.join('\n'));
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to export transcript.',
    });
  }
});

export default router;
