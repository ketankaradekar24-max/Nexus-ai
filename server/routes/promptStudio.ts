import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { savedPrompts } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { executeWithModelRouting } from '../ai/modelRouter.ts';
import { parseStructuredJson } from '../ai/securityGuard.ts';

const router = Router();

export const PROMPT_CATEGORIES = [
  'Website Generation',
  'Application Development',
  'Coding & Algorithms',
  'Research & Evidence Synthesis',
  'Data & Statistical Analysis',
  'Image Generation',
  'Video Production',
  'Business & Operations Workflows',
  'Education & Study Design',
  'Scientific Reasoning',
  'AI Agent Systems',
  'Complex Reasoning & Logic',
] as const;

export const StructuredPromptSchema = z.object({
  title: z.string().min(2).max(180),
  category: z.string().min(2).max(120),
  objective: z.string().min(2).max(2000),
  role: z.string().min(2).max(1000),
  context: z.string().max(4000).default(''),
  requirements: z.string().min(2).max(4000),
  constraints: z.string().max(3000).default(''),
  expectedOutput: z.string().min(2).max(3000),
  verificationInstructions: z.string().min(2).max(3000),
});

export type StructuredPrompt = z.infer<typeof StructuredPromptSchema>;

export function compileStructuredPromptText(p: StructuredPrompt): string {
  return [
    `# ${p.title}`,
    `Category: ${p.category}`,
    '',
    `## Objective`,
    p.objective,
    '',
    `## Role`,
    p.role,
    '',
    p.context ? `## Context\n${p.context}\n` : '',
    `## Requirements`,
    p.requirements,
    '',
    p.constraints ? `## Constraints\n${p.constraints}\n` : '',
    `## Expected Output Format`,
    p.expectedOutput,
    '',
    `## Verification Instructions`,
    p.verificationInstructions,
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .trim();
}

router.get('/prompts/categories', requireAuth, (_req, res) => {
  res.json({ categories: PROMPT_CATEGORIES });
});

router.get('/prompts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(savedPrompts)
      .where(eq(savedPrompts.userId, req.dbUser!.id))
      .orderBy(desc(savedPrompts.updatedAt))
      .limit(50);
    res.json({ prompts: rows });
  } catch {
    res.status(500).json({ error: 'Failed to load saved prompts.' });
  }
});

const generatePromptSchema = z.object({
  goal: z.string().min(3).max(8000),
  category: z.string().min(2).max(120).optional().default('Application Development'),
  targetModel: z.string().max(120).optional(),
});

router.post('/prompts/generate', requireAuth, async (req: AuthRequest, res) => {
  const parsed = generatePromptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Describe what prompt you want to engineer.' });
    return;
  }

  try {
    const u = req.dbUser!;
    const prompt = `You are a Principal Prompt Systems Architect.
Engineer a production-grade, unambiguous, verification-backed prompt for category "${parsed.data.category}".

Return ONLY valid JSON matching:
{
  "title": "Concise descriptive prompt title",
  "category": "${parsed.data.category}",
  "objective": "Clear primary goal",
  "role": "Expert persona and responsibilities",
  "context": "Background assumptions, domain boundaries, and inputs",
  "requirements": "Numbered list of mandatory deliverables and behaviors",
  "constraints": "Strict prohibitions, anti-hallucination rules, edge cases, safety guards",
  "expectedOutput": "Exact structure, format, schema, or section layout",
  "verificationInstructions": "Concrete self-checks, edge-case audits, or test criteria before responding"
}

User Request:
${parsed.data.goal}`;

    const { result } = await executeWithModelRouting({
      userId: u.id,
      agentRole: 'Planning',
      complexity: 'analytical',
      preferredModel: parsed.data.targetModel || u.preferredModel,
      prompt,
    });

    const structured = parseStructuredJson(result.text, StructuredPromptSchema);
    const rawText = compileStructuredPromptText(structured);
    res.json({ prompt: structured, rawText });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Prompt generation failed.',
    });
  }
});

const transformPromptSchema = z.object({
  action: z.enum(['improve', 'shorten', 'expand']),
  prompt: StructuredPromptSchema,
});

router.post('/prompts/transform', requireAuth, async (req: AuthRequest, res) => {
  const parsed = transformPromptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid structured prompt payload is required.' });
    return;
  }

  const directives = {
    improve:
      'Sharpen clarity, remove ambiguity, strengthen edge-case constraints, and tighten verification instructions.',
    shorten:
      'Make every section crisp and token-efficient while preserving all hard constraints and verification checks.',
    expand:
      'Add detailed edge-case requirements, concrete output formatting examples, and thorough verification criteria.',
  };

  try {
    const { result } = await executeWithModelRouting({
      userId: req.dbUser!.id,
      agentRole: 'Planning',
      complexity: 'analytical',
      preferredModel: req.dbUser!.preferredModel,
      prompt: `Transform this structured prompt (${parsed.data.action}): ${directives[parsed.data.action]}

Return ONLY valid JSON with the exact keys: title, category, objective, role, context, requirements, constraints, expectedOutput, verificationInstructions.

Input JSON:
${JSON.stringify(parsed.data.prompt, null, 2)}`,
    });

    const structured = parseStructuredJson(result.text, StructuredPromptSchema);
    const rawText = compileStructuredPromptText(structured);
    res.json({ prompt: structured, rawText });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Prompt transformation failed.',
    });
  }
});

router.post('/prompts/save', requireAuth, async (req: AuthRequest, res) => {
  const parsed = StructuredPromptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'All structured prompt fields must be valid before saving.' });
    return;
  }
  try {
    const p = parsed.data;
    const rawText = compileStructuredPromptText(p);
    const [saved] = await db
      .insert(savedPrompts)
      .values({
        userId: req.dbUser!.id,
        category: p.category,
        title: p.title,
        objective: p.objective,
        role: p.role,
        context: p.context,
        requirements: p.requirements,
        constraints: p.constraints,
        expectedOutput: p.expectedOutput,
        verificationInstructions: p.verificationInstructions,
        rawText,
      })
      .returning();
    res.status(201).json({ prompt: saved });
  } catch {
    res.status(500).json({ error: 'Failed to save prompt.' });
  }
});

router.delete('/prompts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db
      .delete(savedPrompts)
      .where(and(eq(savedPrompts.id, id), eq(savedPrompts.userId, req.dbUser!.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete saved prompt.' });
  }
});

export default router;
