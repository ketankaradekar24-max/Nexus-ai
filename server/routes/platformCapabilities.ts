import { ImageTask, type GoogleGenAIInteraction } from '@google/genai';
import { Router } from 'express';
import { desc, eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { documentChunks, uploadedFiles, usageLogs } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import {
  createGeminiClient,
  createGeminiV1BetaClient,
  normalizeProviderError,
} from '../ai/adapters.ts';

const router = Router();

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const decisionSchema = z.object({
  input: z.string().min(2).max(32000),
  questions: z
    .record(
      z.string().min(1),
      z.discriminatedUnion('type', [
        z.object({
          type: z.literal('noul'),
          instructions: z.string().min(2).max(2000),
          criteria: z
            .object({
              true_description: z.string().max(1000).optional(),
              false_description: z.string().max(1000).optional(),
            })
            .optional(),
        }),
        z.object({
          type: z.literal('choice'),
          instructions: z.string().min(2).max(2000),
          criteria: z.record(z.string().min(1), z.string()),
        }),
        z.object({
          type: z.literal('score'),
          instructions: z.string().min(2).max(2000),
          criteria: z.array(z.string().min(1)).min(2).max(20),
        }),
      ]),
    )
    .refine((obj) => Object.keys(obj).length >= 1, {
      message: 'Provide at least one decision question.',
    }),
});

router.post('/decisions/evaluate', requireAuth, async (req: AuthRequest, res) => {
  const parsed = decisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid decision evaluation payload.' });
    return;
  }

  const u = req.dbUser!;
  const startedAt = Date.now();

  try {
    const ai = createGeminiV1BetaClient();
    const response = await ai.decisions.create({
      model: 'gemini-decision-1',
      input: parsed.data.input,
      questions: parsed.data.questions,
    });

    await db.insert(usageLogs).values({
      userId: u.id,
      provider: 'gemini',
      model: 'gemini-decision-1',
      feature: 'coding',
      inputTokens: response.usage?.total_input_tokens ?? 250,
      outputTokens: response.usage?.total_output_tokens ?? 50,
      estimatedCostUsd: '0.000100',
      latencyMs: Date.now() - startedAt,
      status: 'success',
    });

    res.json({
      model: 'gemini-decision-1',
      answers: response.answers ?? {},
      usage: response.usage ?? null,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(400).json({
      error: normalizeProviderError(err, 'gemini-decision-1'),
    });
  }
});

const embeddingSearchSchema = z.object({
  query: z.string().min(2).max(4000),
  fileId: z.number().int().positive().optional(),
  topK: z.number().int().min(1).max(20).optional().default(6),
  items: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().optional(),
        text: z.string().min(1).max(10000),
      }),
    )
    .max(30)
    .optional(),
});

router.post('/embeddings/search', requireAuth, async (req: AuthRequest, res) => {
  const parsed = embeddingSearchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a semantic search query.' });
    return;
  }

  const u = req.dbUser!;
  const startedAt = Date.now();

  try {
    let candidates: Array<{ id: string; title: string; text: string; pageNumber?: number | null }> = [];

    if (parsed.data.items && parsed.data.items.length > 0) {
      candidates = parsed.data.items.map((it) => ({
        id: it.id,
        title: it.title || it.id,
        text: it.text,
      }));
    } else {
      const userFiles = await db
        .select()
        .from(uploadedFiles)
        .where(
          parsed.data.fileId
            ? and(eq(uploadedFiles.userId, u.id), eq(uploadedFiles.id, parsed.data.fileId))
            : eq(uploadedFiles.userId, u.id),
        )
        .orderBy(desc(uploadedFiles.createdAt))
        .limit(25);

      const fileMap = new Map(userFiles.map((f) => [f.id, f.originalName]));
      const fileIds = userFiles.map((f) => f.id);
      if (fileIds.length === 0) {
        res.json({ query: parsed.data.query, matches: [], model: 'gemini-embedding-2' });
        return;
      }

      const chunksRows = [];
      for (const fid of fileIds) {
        const rows = await db
          .select()
          .from(documentChunks)
          .where(eq(documentChunks.fileId, fid))
          .limit(12);
        chunksRows.push(...rows);
        if (chunksRows.length >= 28) break;
      }

      candidates = chunksRows.slice(0, 28).map((c) => {
        const pageMatch = c.content.match(/^\[Page\s+(\d+)\]/i);
        const pageNumber = pageMatch ? Number(pageMatch[1]) : null;
        return {
          id: `chunk-${c.id}`,
          title: `${fileMap.get(c.fileId) || 'Document'}${pageNumber ? ` (p.${pageNumber})` : ` (chunk ${c.chunkIndex + 1})`}`,
          text: c.content,
          pageNumber,
        };
      });

      // Fallback to uploaded file extracted text previews if no chunks were generated
      if (candidates.length === 0) {
        candidates = userFiles
          .filter((f) => f.extractedText && f.extractedText.trim().length > 0)
          .map((f) => ({
            id: `file-${f.id}`,
            title: f.originalName,
            text: f.extractedText.slice(0, 3500),
          }));
      }
    }

    if (candidates.length === 0) {
      res.json({ query: parsed.data.query, matches: [], model: 'gemini-embedding-2' });
      return;
    }

    const ai = createGeminiClient();
    const contents = [parsed.data.query, ...candidates.map((c) => c.text.slice(0, 3000))];
    const embResp = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents,
    });

    const vectors = (embResp.embeddings ?? []).map((e) => e.values ?? []);
    const queryVec = vectors[0] ?? [];
    if (queryVec.length === 0) {
      throw new Error('Embedding vector was not returned by gemini-embedding-2.');
    }

    const ranked = candidates
      .map((cand, idx) => {
        const vec = vectors[idx + 1] ?? [];
        const score = cosineSimilarity(queryVec, vec);
        return {
          ...cand,
          similarity: Number(score.toFixed(4)),
          excerpt: cand.text.slice(0, 500),
        };
      })
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, parsed.data.topK);

    await db.insert(usageLogs).values({
      userId: u.id,
      provider: 'gemini',
      model: 'gemini-embedding-2',
      feature: 'docs',
      inputTokens: Math.ceil(contents.join(' ').length / 4),
      outputTokens: 0,
      estimatedCostUsd: '0.000050',
      latencyMs: Date.now() - startedAt,
      status: 'success',
    });

    res.json({
      query: parsed.data.query,
      model: 'gemini-embedding-2',
      matches: ranked,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(400).json({
      error: normalizeProviderError(err, 'gemini-embedding-2'),
    });
  }
});

const musicSchema = z.object({
  prompt: z.string().min(3).max(2000),
  model: z.enum(['lyria-3-clip-preview', 'lyria-3-pro-preview']).optional().default('lyria-3-clip-preview'),
});

router.post('/media/music', requireAuth, async (req: AuthRequest, res) => {
  const parsed = musicSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Describe the music track, mood, instruments, or lyrics.' });
    return;
  }

  const u = req.dbUser!;
  const startedAt = Date.now();
  try {
    const ai = createGeminiClient();
    const stream = await ai.models.generateContentStream({
      model: parsed.data.model,
      contents: parsed.data.prompt.trim(),
    });

    const audioChunks: Buffer[] = [];
    let audioMime = 'audio/mpeg';
    let lyrics = '';

    for await (const chunk of stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          audioChunks.push(Buffer.from(part.inlineData.data, 'base64'));
          if (part.inlineData.mimeType) audioMime = part.inlineData.mimeType;
        } else if (part.text) {
          lyrics += part.text;
        }
      }
    }

    if (audioChunks.length === 0) {
      throw new Error('Lyria 3 did not emit audio chunks for this prompt.');
    }

    const audioBase64 = Buffer.concat(audioChunks).toString('base64');

    await db.insert(usageLogs).values({
      userId: u.id,
      provider: 'gemini',
      model: parsed.data.model,
      feature: 'voice',
      inputTokens: 100,
      outputTokens: 1000,
      estimatedCostUsd: parsed.data.model === 'lyria-3-pro-preview' ? '0.040000' : '0.020000',
      latencyMs: Date.now() - startedAt,
      status: 'success',
    });

    res.json({
      model: parsed.data.model,
      mimeType: audioMime,
      audioDataUrl: `data:${audioMime};base64,${audioBase64}`,
      lyrics: lyrics.trim(),
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(400).json({
      error: normalizeProviderError(err, parsed.data.model),
    });
  }
});

const videoSchema = z.object({
  prompt: z.string().min(3).max(2000),
  aspectRatio: z.enum(['16:9', '9:16']).optional().default('16:9'),
  referenceImage: z
    .object({
      mimeType: z.string().max(60),
      base64Data: z.string().max(8_000_000),
    })
    .optional(),
});

router.post('/media/video', requireAuth, async (req: AuthRequest, res) => {
  const parsed = videoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a clear scene description for video generation.' });
    return;
  }

  const u = req.dbUser!;
  const startedAt = Date.now();
  try {
    const ai = createGeminiV1BetaClient();
    const input = parsed.data.referenceImage?.base64Data
      ? [
          { type: 'text' as const, text: parsed.data.prompt.trim() },
          {
            type: 'image' as const,
            data: parsed.data.referenceImage.base64Data,
            mime_type: parsed.data.referenceImage.mimeType,
          },
        ]
      : parsed.data.prompt.trim();

    const interaction = (await ai.interactions.create(
      {
        model: 'gemini-omni-1.2-flash',
        input,
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: parsed.data.aspectRatio,
        },
      } as unknown as Parameters<typeof ai.interactions.create>[0],
      { timeout: 300000 },
    )) as GoogleGenAIInteraction;

    const videoPart = interaction.output_video;
    let fallbackVideo: { data?: string; mime_type?: string; uri?: string } | undefined;
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          const b = block as { type?: string; data?: string; mime_type?: string; uri?: string };
          if (b.type === 'video' || b.mime_type?.startsWith('video/')) {
            fallbackVideo = b;
          }
        }
      }
    }
    const chosenVideo = videoPart?.data || videoPart?.uri ? videoPart : fallbackVideo;
    if (!chosenVideo?.data && !chosenVideo?.uri) {
      throw new Error('Gemini Omni 1.2 Flash did not return a video stream.');
    }

    const mimeType = chosenVideo.mime_type || 'video/mp4';
    const videoUrl = chosenVideo.data ? `data:${mimeType};base64,${chosenVideo.data}` : chosenVideo.uri || '';

    await db.insert(usageLogs).values({
      userId: u.id,
      provider: 'gemini',
      model: 'gemini-omni-1.2-flash',
      feature: 'image',
      inputTokens: 200,
      outputTokens: 2000,
      estimatedCostUsd: '0.080000',
      latencyMs: Date.now() - startedAt,
      status: 'success',
    });

    res.json({
      model: 'gemini-omni-1.2-flash',
      interactionId: interaction.id,
      mimeType,
      videoDataUrl: videoUrl,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(400).json({
      error: normalizeProviderError(err, 'gemini-omni-1.2-flash'),
    });
  }
});

const genieWorldSchema = z.object({
  prompt: z.string().min(3).max(2000),
});

router.post('/worlds/session', requireAuth, async (req: AuthRequest, res) => {
  const parsed = genieWorldSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Describe the interactive world to launch.' });
    return;
  }

  try {
    const ai = createGeminiV1BetaClient();
    const interaction = (await ai.interactions.create({
      model: 'models/genie-4',
      api_version: 'v1beta',
    } as unknown as Parameters<typeof ai.interactions.create>[0])) as GoogleGenAIInteraction;

    const tokenResp = await ai.interactions.authTokens.create(interaction.id, {
      api_version: 'v1beta',
    });
    const authToken =
      (tokenResp as { auth_token?: string; token?: string }).auth_token ||
      (tokenResp as { auth_token?: string; token?: string }).token ||
      '';

    if (!authToken) {
      throw new Error('Genie 4 did not return a live interaction auth token.');
    }

    res.json({
      interactionId: interaction.id,
      authToken,
      worldPrompt: parsed.data.prompt.trim(),
      model: 'models/genie-4',
    });
  } catch (err) {
    res.status(400).json({
      error: normalizeProviderError(err, 'genie-4'),
    });
  }
});

// Helper check so ImageTask is kept clean & exported
export const SVG_LAYERING_TASK = ImageTask.SVG_LAYERING;

export default router;
