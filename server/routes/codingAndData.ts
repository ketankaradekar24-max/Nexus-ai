import esbuild from 'esbuild';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { analysisNotebooks, uploadedFiles } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { generateTextUnary } from '../ai/adapters.ts';
import { solveExtremeCodingProblem } from '../ai/extremeCodingSolver.ts';
import { detectSandboxCapabilities } from '../ai/specialistSolvers.ts';
import { sanitizeCsvCell } from '../utils/security.ts';
import { parseCsvRows } from './files.ts';

const router = Router();

router.get('/coding/capabilities', requireAuth, (_req, res) => {
  res.json({ sandbox: detectSandboxCapabilities() });
});

const codingAssistSchema = z.object({
  mode: z.enum(['generate', 'explain', 'debug', 'refactor', 'review', 'tests']),
  language: z.string().max(40).optional().default('typescript'),
  prompt: z.string().min(2).max(16000),
  code: z.string().max(40000).optional().default(''),
  model: z.string().max(120).optional(),
});

router.post('/coding/assist', requireAuth, async (req: AuthRequest, res) => {
  const parsed = codingAssistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid coding request.' });
    return;
  }

  const u = req.dbUser!;
  const { mode, language, prompt, code, model } = parsed.data;

  try {
    let staticDiagnostic = '';
    if (code.trim() && ['typescript', 'tsx', 'javascript', 'jsx'].includes(language.toLowerCase())) {
      try {
        const loader =
          language.toLowerCase() === 'tsx'
            ? 'tsx'
            : language.toLowerCase() === 'jsx'
              ? 'jsx'
              : language.toLowerCase() === 'javascript'
                ? 'js'
                : 'ts';
        await esbuild.transform(code, { loader });
        staticDiagnostic = 'Static syntax check (esbuild): passed with 0 syntax errors.';
      } catch (err) {
        staticDiagnostic = `Static syntax check (esbuild) detected issues:\n${err instanceof Error ? err.message : String(err)}`;
      }
    }

    const modeDirectives: Record<string, string> = {
      generate: 'Write clean, production-grade code with clear types and edge-case handling.',
      explain: 'Explain architecture, control flow, complexity, and edge cases clearly.',
      debug: 'Identify the root cause of the bug, explain why it occurs, and provide the exact fix.',
      refactor: 'Refactor for readability, modularity, and safety without altering behavior.',
      review: 'Perform a senior code review covering correctness, security, and performance.',
      tests: 'Write comprehensive unit tests covering normal cases, edge cases, and error paths.',
    };

    const aiRes = await generateTextUnary({
      userId: u.id,
      modelId: model || 'gemini-4-hydrogen',
      feature: 'coding',
      systemInstruction: `You are NEXUS AI Coding Assistant (${language}). ${modeDirectives[mode]} Never claim code was executed unless the user runs it in the sandbox.`,
      prompt: `${prompt}\n\n${code ? `Source Code:\n\`\`\`${language}\n${code}\n\`\`\`\n` : ''}${staticDiagnostic ? `\n${staticDiagnostic}` : ''}`,
    });

    // Verify generated JS/TS fenced code blocks via esbuild when applicable
    let generatedCodeCheck = '';
    if (['typescript', 'tsx', 'javascript', 'jsx'].includes(language.toLowerCase())) {
      const codeMatch = aiRes.text.match(/```(?:ts|typescript|tsx|js|javascript|jsx)?\n([\s\S]*?)```/i);
      if (codeMatch?.[1]) {
        try {
          const genLoader =
            language.toLowerCase() === 'tsx'
              ? 'tsx'
              : language.toLowerCase() === 'jsx'
                ? 'jsx'
                : language.toLowerCase() === 'javascript'
                  ? 'js'
                  : 'ts';
          await esbuild.transform(codeMatch[1], { loader: genLoader });
          generatedCodeCheck = 'Generated code check (esbuild): passed with 0 syntax errors.';
        } catch (err) {
          generatedCodeCheck = `Generated code check (esbuild): ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }

    res.json({
      result: aiRes.text,
      staticDiagnostic: [staticDiagnostic, generatedCodeCheck].filter(Boolean).join('\n'),
      model: aiRes.model,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Coding assistant request failed.',
    });
  }
});

const bundleCodeSchema = z.object({
  code: z.string().min(1).max(40000),
  language: z.enum(['typescript', 'javascript']),
});

router.post('/coding/bundle', requireAuth, async (req: AuthRequest, res) => {
  const parsed = bundleCodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Code snippet is required for sandbox execution.' });
    return;
  }
  try {
    const loader = parsed.data.language === 'typescript' ? 'ts' : 'js';
    const transformed = await esbuild.transform(parsed.data.code, {
      loader,
      format: 'cjs',
      target: 'es2020',
    });
    res.json({ compiledJs: transformed.code });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to compile code for sandbox.',
    });
  }
});

const fastSolveSchema = z.object({
  problem: z.string().min(4).max(16000),
  language: z.string().max(40).optional().default('typescript'),
  model: z.string().max(120).optional(),
});

router.post('/coding/fast-solve', requireAuth, async (req: AuthRequest, res) => {
  const parsed = fastSolveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide the coding problem statement to solve.' });
    return;
  }

  const u = req.dbUser!;
  const { problem, language, model } = parsed.data;
  const chosenModel = model || 'gemini-3.5-flash-lite';
  const startedAt = Date.now();

  try {
    const isJsTs = ['typescript', 'javascript', 'tsx', 'jsx'].includes(language.toLowerCase());
    const solvePrompt = `Solve this engineering / DSA / job-interview coding problem cleanly and fast in ${language}.

Return ONLY valid JSON matching:
{
  "title": "Concise Problem Title",
  "approach": "1-sentence algorithmic / architectural strategy",
  "timeComplexity": "O(...)",
  "spaceComplexity": "O(...)",
  "explanationMarkdown": "Concise bullet explanation of key invariants and edge cases",
  "code": "Complete runnable ${language} solution (no export/import statements needed for TS/JS sandbox; define clean top-level functions/classes)",
  "testCases": [
    {
      "name": "Standard case",
      "callExpression": "${isJsTs ? 'solve(...)' : 'expression or input'}",
      "expected": "JSON value expected (number, boolean, array, object, or string)"
    }
  ]
}

Include 3 to 5 strong testCases covering standard inputs, boundary/empty edge cases, and negative/large constraints.
For TypeScript/JavaScript, make sure calling callExpression directly after evaluating "code" returns the exact value matching "expected".

Problem:
${problem}`;

    const aiRes = await generateTextUnary({
      userId: u.id,
      modelId: chosenModel,
      thinkingLevel: 'low',
      feature: 'coding',
      prompt: solvePrompt,
    });

    const cleaned = aiRes.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const fb = cleaned.indexOf('{');
    const lb = cleaned.lastIndexOf('}');
    if (fb === -1 || lb <= fb) {
      throw new Error('Solver did not return structured JSON output.');
    }

    const solution = JSON.parse(cleaned.slice(fb, lb + 1)) as {
      title?: string;
      approach?: string;
      timeComplexity?: string;
      spaceComplexity?: string;
      explanationMarkdown?: string;
      code?: string;
      testCases?: Array<{ name: string; callExpression: string; expected: unknown }>;
    };

    let codeText = solution.code || '';
    let staticDiagnostic = '';

    if (codeText && isJsTs) {
      const loader =
        language.toLowerCase() === 'tsx'
          ? 'tsx'
          : language.toLowerCase() === 'jsx'
            ? 'jsx'
            : language.toLowerCase() === 'javascript'
              ? 'js'
              : 'ts';
      try {
        await esbuild.transform(codeText, { loader });
        staticDiagnostic = 'Fast-solve verification (esbuild): 0 syntax errors.';
      } catch (syntaxErr) {
        // 1x automatic repair pass
        const repair = await generateTextUnary({
          userId: u.id,
          modelId: chosenModel,
          thinkingLevel: 'low',
          feature: 'coding',
          prompt: `Fix this ${language} syntax error and return ONLY the corrected code string (no markdown):\nError: ${syntaxErr instanceof Error ? syntaxErr.message : String(syntaxErr)}\n\nCode:\n${codeText}`,
        });
        const repairedCode = repair.text.replace(/^```[a-z]*\n?/i, '').replace(/```$/i, '').trim();
        if (repairedCode) {
          codeText = repairedCode;
          solution.code = repairedCode;
          try {
            await esbuild.transform(codeText, { loader });
            staticDiagnostic = 'Fast-solve verification (esbuild): auto-repaired and passed.';
          } catch (err2) {
            staticDiagnostic = `Syntax warning: ${err2 instanceof Error ? err2.message : String(err2)}`;
          }
        }
      }
    }

    res.json({
      solution: {
        title: solution.title || 'Coding Solution',
        approach: solution.approach || '',
        timeComplexity: solution.timeComplexity || 'N/A',
        spaceComplexity: solution.spaceComplexity || 'N/A',
        explanationMarkdown: solution.explanationMarkdown || '',
        code: codeText,
        testCases: Array.isArray(solution.testCases) ? solution.testCases : [],
      },
      model: aiRes.model,
      latencyMs: Date.now() - startedAt,
      staticDiagnostic,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Fast coding solver failed.',
    });
  }
});

const extremeSolveSchema = z.object({
  problem: z.string().min(4).max(20000),
  language: z.string().max(40).optional().default('typescript'),
  model: z.string().max(120).optional(),
  computeBudget: z.enum(['fast', 'balanced', 'deep']).optional().default('balanced'),
});

router.post('/coding/extreme-solve', requireAuth, async (req: AuthRequest, res) => {
  const parsed = extremeSolveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide the algorithmic problem statement to solve.' });
    return;
  }

  try {
    const result = await solveExtremeCodingProblem({
      userId: req.dbUser!.id,
      problem: parsed.data.problem,
      language: parsed.data.language,
      model: parsed.data.model || 'gemini-4-hydrogen',
      computeBudget: parsed.data.computeBudget,
    });
    res.json({ result });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Extreme coding solver failed.',
    });
  }
});

router.get('/data/notebooks', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const list = await db
      .select()
      .from(analysisNotebooks)
      .where(eq(analysisNotebooks.userId, u.id))
      .orderBy(desc(analysisNotebooks.updatedAt))
      .limit(50);
    res.json({ notebooks: list });
  } catch {
    res.status(500).json({ error: 'Failed to load data notebooks.' });
  }
});

router.post('/data/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const fileId = Number(req.body?.fileId);
    const [file] = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, u.id)))
      .limit(1);

    if (!file) {
      res.status(404).json({ error: 'Dataset file not found.' });
      return;
    }

    let rows: string[][] = [];
    const previewTables = (file.previewJson as { tables?: Array<{ rows: string[][] }> })?.tables;
    if (Array.isArray(previewTables) && previewTables[0]?.rows) {
      rows = previewTables[0].rows;
    } else if (file.extractedText) {
      rows = parseCsvRows(file.extractedText);
    }

    if (rows.length === 0) {
      res.status(400).json({ error: 'No tabular rows could be parsed from this file.' });
      return;
    }

    const headers = rows[0].map((h, i) => h.trim() || `col_${i + 1}`);
    const dataRows = rows.slice(1);
    const columnProfiles = headers.map((colName, colIdx) => {
      const vals = dataRows.map((r) => (r[colIdx] ?? '').trim());
      const nonEmpty = vals.filter((v) => v !== '');
      const nums = nonEmpty.map(Number).filter((n) => !Number.isNaN(n));
      const isNumeric = nonEmpty.length > 0 && nums.length >= nonEmpty.length * 0.8;

      if (isNumeric && nums.length > 0) {
        const sorted = [...nums].sort((a, b) => a - b);
        const sum = nums.reduce((a, b) => a + b, 0);
        return {
          name: colName,
          type: 'numeric',
          nonNullCount: nonEmpty.length,
          nullCount: vals.length - nonEmpty.length,
          min: sorted[0],
          max: sorted[sorted.length - 1],
          mean: Number((sum / nums.length).toFixed(2)),
          median: sorted[Math.floor(sorted.length / 2)],
        };
      }

      const uniqueCount = new Set(nonEmpty).size;
      return {
        name: colName,
        type: 'categorical',
        nonNullCount: nonEmpty.length,
        nullCount: vals.length - nonEmpty.length,
        uniqueCount,
        sampleValues: Array.from(new Set(nonEmpty)).slice(0, 4),
      };
    });

    res.json({
      fileId: file.id,
      fileName: file.originalName,
      rowCount: dataRows.length,
      headers,
      columns: columnProfiles,
      sampleRows: dataRows.slice(0, 50),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Dataset profiling failed.' });
  }
});

const dataAssistSchema = z.object({
  fileId: z.number().int().positive(),
  question: z.string().min(2).max(2000),
  language: z.enum(['python', 'sql']).optional().default('python'),
  model: z.string().max(120).optional(),
});

router.post('/data/assist', requireAuth, async (req: AuthRequest, res) => {
  const parsed = dataAssistSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a dataset and ask an analysis question.' });
    return;
  }

  const u = req.dbUser!;
  try {
    const [file] = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.id, parsed.data.fileId), eq(uploadedFiles.userId, u.id)))
      .limit(1);
    if (!file) {
      res.status(404).json({ error: 'Dataset file not found.' });
      return;
    }

    const previewTables = (file.previewJson as { tables?: Array<{ rows: string[][] }> })?.tables;
    const rows = previewTables?.[0]?.rows ?? parseCsvRows(file.extractedText || '');
    const headers = rows[0] ?? [];
    const sample = rows.slice(0, 12).map((r) => r.join(', ')).join('\n');

    const prompt = `Analyze this dataset "${file.originalName}" (columns: ${headers.join(', ')}).
Sample rows:
${sample}

User request: ${parsed.data.question}

Return ONLY valid JSON:
{
  "title": "Analysis Title",
  "summary": "Clear statistical/analytical findings and methodology",
  "code": "${parsed.data.language === 'sql' ? 'SELECT ... FROM dataset ...' : '# Clean Python/pandas or JavaScript computation script'}",
  "chart": {
    "type": "bar" | "line" | "area",
    "xKey": "${headers[0] || 'label'}",
    "yKey": "${headers[1] || 'value'}",
    "title": "Chart Title"
  }
}`;

    const aiRes = await generateTextUnary({
      userId: u.id,
      modelId: parsed.data.model || 'gemini-4-hydrogen',
      feature: 'coding',
      prompt,
    });

    const cleaned = aiRes.text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const fb = cleaned.indexOf('{');
    const lb = cleaned.lastIndexOf('}');
    const parsedJson = JSON.parse(cleaned.slice(fb, lb + 1)) as {
      title?: string;
      summary?: string;
      code?: string;
      chart?: Record<string, unknown>;
    };

    const [saved] = await db
      .insert(analysisNotebooks)
      .values({
        userId: u.id,
        fileId: file.id,
        title: parsedJson.title || parsed.data.question.slice(0, 80),
        language: parsed.data.language,
        code: parsedJson.code || '',
        resultJson: { summary: parsedJson.summary || '' },
        chartConfigJson: parsedJson.chart || {},
      })
      .returning();

    res.json({ notebook: saved, summary: parsedJson.summary || '' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Data analysis failed.' });
  }
});

router.post('/data/export-csv', requireAuth, async (req: AuthRequest, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows)) {
    res.status(400).json({ error: 'Rows array required.' });
    return;
  }
  const csv = rows
    .slice(0, 5000)
    .map((r) => (Array.isArray(r) ? r.map(sanitizeCsvCell).join(',') : ''))
    .join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="nexus-ai-dataset-export.csv"');
  res.send(csv);
});

router.delete('/data/notebooks/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const id = Number(req.params.id);
    await db
      .delete(analysisNotebooks)
      .where(and(eq(analysisNotebooks.id, id), eq(analysisNotebooks.userId, u.id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete notebook.' });
  }
});

export default router;
