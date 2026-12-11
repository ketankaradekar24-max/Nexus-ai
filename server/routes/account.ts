import { Router } from 'express';
import { eq, and, desc } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import {
  builderProjects,
  conversations,
  generatedImages,
  memoryItems,
  projects,
  researchRuns,
  uploadedFiles,
  usageLogs,
  userApiKeys,
  users,
} from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { MODEL_REGISTRY } from '../ai/registry.ts';
import { getUserProviderStatus } from '../ai/adapters.ts';
import { encryptSecret } from '../utils/crypto.ts';
import { assertSafeExternalUrl, recordAuditLog } from '../utils/security.ts';

const router = Router();

router.get('/models', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const status = await getUserProviderStatus(dbUser.id);
    const models = MODEL_REGISTRY.map((m) => ({
      ...m,
      available: status[m.provider]?.configured ?? false,
      availabilitySource: status[m.provider]?.source ?? 'unconfigured',
    }));
    res.json({ models, providers: status });
  } catch (err) {
    console.error('Failed to list models:', err);
    res.status(500).json({ error: 'Failed to load model registry.' });
  }
});

router.get('/capabilities', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = req.dbUser!;
    const status = await getUserProviderStatus(dbUser.id);
    const hasGemini = Boolean(status.gemini?.configured);
    const hasSearxng = Boolean(process.env.SEARXNG_URL?.trim());
    const hasAnyLlm =
      hasGemini ||
      Boolean(status.openai?.configured) ||
      Boolean(status.anthropic?.configured) ||
      Boolean(status.xai?.configured) ||
      Boolean(status.ollama?.configured);

    const capabilities = [
      {
        id: 'chat',
        label: 'Multi-Model Chat & Agent',
        status: hasAnyLlm ? 'available' : 'setup_required',
        detail: hasAnyLlm
          ? 'Streaming SSE, branching history, selective memory, and autonomous tool execution active.'
          : 'Configure GEMINI_API_KEY on the server or add an OpenAI/Anthropic/xAI/Ollama key in Settings.',
      },
      {
        id: 'research',
        label: 'Live Search & Deep Research',
        status: hasSearxng || hasGemini ? 'available' : 'setup_required',
        detail: hasSearxng
          ? 'Live retrieval via configured SearXNG endpoint + SSRF-safe page verification.'
          : hasGemini
            ? 'Live retrieval via Gemini Google Search grounding + SSRF-safe page verification.'
            : 'Requires GEMINI_API_KEY or SEARXNG_URL.',
      },
      {
        id: 'images',
        label: 'Image Studio & Visual Q&A',
        status: hasGemini ? 'available' : 'setup_required',
        detail: hasGemini
          ? 'Nano Banana image models configured (paid-tier Gemini key required for generation; Visual Q&A active).'
          : 'Requires GEMINI_API_KEY in server secrets.',
      },
      {
        id: 'builder',
        label: 'Autonomous App Builder',
        status: hasAnyLlm ? 'available' : 'setup_required',
        detail: 'Isolated esbuild virtual bundler + sandboxed preview iframe active.',
      },
      {
        id: 'voice',
        label: 'Voice Studio (Live & Batch)',
        status: hasGemini ? 'available' : 'setup_required',
        detail: hasGemini
          ? 'Duplex WebSocket (/ws/live via gemini-4-live) + batch transcription & v1beta TTS active.'
          : 'Requires GEMINI_API_KEY for Live Voice, transcription, and speech synthesis.',
      },
      {
        id: 'docs_data',
        label: 'Docs & Data Lab',
        status: 'available',
        detail: 'PDF/DOCX/CSV/XLSX/PPTX extraction + isolated browser Web Worker sandbox active.',
      },
      {
        id: 'coding',
        label: 'Coding Lab & Sandbox',
        status: 'available',
        detail: 'Server esbuild static checks + isolated browser Web Worker JS/TS execution active.',
      },
      {
        id: 'orchestrator',
        label: 'Autonomous Agent Orchestrator',
        status: hasAnyLlm ? 'available' : 'setup_required',
        detail: 'Multi-agent DAG planning, parallel execution, HITL approvals, checkpoints, and Verification Agent active.',
      },
      {
        id: 'challenges',
        label: 'Hackathon Challenge Lab',
        status: hasAnyLlm ? 'available' : 'setup_required',
        detail: 'Structured problem/constraint ingestion, verification reports, trace export, and clean source ZIP export.',
      },
    ];

    res.json({ capabilities, providers: status });
  } catch (err) {
    console.error('Capabilities check failed:', err);
    res.status(500).json({ error: 'Failed to inspect platform capabilities.' });
  }
});

router.get('/saved', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const [pinnedConversations, sharedConversations, researchReports, savedApps, savedImages, memories] =
      await Promise.all([
        db
          .select()
          .from(conversations)
          .where(and(eq(conversations.userId, u.id), eq(conversations.pinned, true)))
          .orderBy(desc(conversations.updatedAt))
          .limit(30),
        db
          .select()
          .from(conversations)
          .where(and(eq(conversations.userId, u.id), eq(conversations.isShared, true)))
          .orderBy(desc(conversations.updatedAt))
          .limit(30),
        db
          .select()
          .from(researchRuns)
          .where(eq(researchRuns.userId, u.id))
          .orderBy(desc(researchRuns.createdAt))
          .limit(20),
        db
          .select({
            id: builderProjects.id,
            name: builderProjects.name,
            description: builderProjects.description,
            lastBuildStatus: builderProjects.lastBuildStatus,
            updatedAt: builderProjects.updatedAt,
          })
          .from(builderProjects)
          .where(eq(builderProjects.userId, u.id))
          .orderBy(desc(builderProjects.updatedAt))
          .limit(20),
        db
          .select({
            id: generatedImages.id,
            prompt: generatedImages.prompt,
            model: generatedImages.model,
            aspectRatio: generatedImages.aspectRatio,
            createdAt: generatedImages.createdAt,
          })
          .from(generatedImages)
          .where(eq(generatedImages.userId, u.id))
          .orderBy(desc(generatedImages.createdAt))
          .limit(20),
        db
          .select()
          .from(memoryItems)
          .where(eq(memoryItems.userId, u.id))
          .orderBy(desc(memoryItems.updatedAt))
          .limit(20),
      ]);

    res.json({
      pinnedConversations,
      sharedConversations,
      researchReports,
      savedApps,
      savedImages,
      memories,
    });
  } catch (err) {
    console.error('Failed to load saved items:', err);
    res.status(500).json({ error: 'Failed to load saved workspace items.' });
  }
});

router.get('/account/me', requireAuth, async (req: AuthRequest, res) => {
  const u = req.dbUser!;
  res.json({
    user: {
      id: u.id,
      uid: u.uid,
      email: u.email,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      role: u.role,
      theme: u.theme,
      customInstructions: u.customInstructions,
      memoryEnabled: u.memoryEnabled,
      preferredModel: u.preferredModel,
      createdAt: u.createdAt,
    },
  });
});

const updateAccountSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  theme: z.enum(['dark', 'light']).optional(),
  customInstructions: z.string().max(4000).optional(),
  memoryEnabled: z.boolean().optional(),
  preferredModel: z.string().min(1).max(120).optional(),
});

router.patch('/account/me', requireAuth, async (req: AuthRequest, res) => {
  const parsed = updateAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update payload.' });
    return;
  }
  try {
    const u = req.dbUser!;
    const [updated] = await db
      .update(users)
      .set({
        ...parsed.data,
        updatedAt: new Date(),
      })
      .where(eq(users.id, u.id))
      .returning();

    res.json({ user: updated });
  } catch (err) {
    console.error('Profile update failed:', err);
    res.status(500).json({ error: 'Failed to update profile preferences.' });
  }
});

router.get('/account/keys', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const rows = await db
      .select({
        id: userApiKeys.id,
        provider: userApiKeys.provider,
        label: userApiKeys.label,
        keyHint: userApiKeys.keyHint,
        baseUrl: userApiKeys.baseUrl,
        createdAt: userApiKeys.createdAt,
      })
      .from(userApiKeys)
      .where(eq(userApiKeys.userId, u.id));
    res.json({ keys: rows });
  } catch (err) {
    console.error('Failed to list provider keys:', err);
    res.status(500).json({ error: 'Failed to load provider credentials.' });
  }
});

const upsertKeySchema = z.object({
  provider: z.enum(['openai', 'anthropic', 'xai', 'ollama']),
  apiKey: z.string().max(500).optional().default(''),
  label: z.string().max(80).optional().default(''),
  baseUrl: z.string().max(300).optional().default(''),
});

router.put('/account/keys', requireAuth, async (req: AuthRequest, res) => {
  const parsed = upsertKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid provider key payload.' });
    return;
  }
  try {
    const u = req.dbUser!;
    const { provider, apiKey, label, baseUrl } = parsed.data;
    if (provider !== 'ollama' && !apiKey.trim()) {
      res.status(400).json({ error: 'API key is required for this provider.' });
      return;
    }
    if (baseUrl.trim()) {
      if (provider !== 'ollama') {
        await assertSafeExternalUrl(baseUrl.trim());
      } else {
        const parsedUrl = new URL(baseUrl.trim());
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('Ollama endpoint must use HTTP or HTTPS.');
        }
      }
    }

    const encrypted = apiKey.trim()
      ? encryptSecret(apiKey.trim())
      : { encryptedKey: '', iv: '', authTag: '', keyHint: 'local' };

    await db
      .insert(userApiKeys)
      .values({
        userId: u.id,
        provider,
        label: label || provider.toUpperCase(),
        encryptedKey: encrypted.encryptedKey,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyHint: encrypted.keyHint,
        baseUrl: baseUrl.trim(),
      })
      .onConflictDoUpdate({
        target: [userApiKeys.userId, userApiKeys.provider],
        set: {
          label: label || provider.toUpperCase(),
          encryptedKey: encrypted.encryptedKey,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          keyHint: encrypted.keyHint,
          baseUrl: baseUrl.trim(),
        },
      });

    await recordAuditLog({
      userId: u.id,
      action: 'byok_key_saved',
      resourceType: 'provider',
      resourceId: provider,
      ipAddress: req.ip,
    });

    res.json({ ok: true, provider, keyHint: encrypted.keyHint });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to store provider configuration.',
    });
  }
});

router.delete('/account/keys/:provider', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const provider = String(req.params.provider || '');
    await db
      .delete(userApiKeys)
      .where(and(eq(userApiKeys.userId, u.id), eq(userApiKeys.provider, provider)));
    await recordAuditLog({
      userId: u.id,
      action: 'byok_key_deleted',
      resourceType: 'provider',
      resourceId: provider,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Failed to delete key:', err);
    res.status(500).json({ error: 'Failed to remove provider credential.' });
  }
});

router.get('/account/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const [convs, mems, projs, files, imgs, usage] = await Promise.all([
      db.select().from(conversations).where(eq(conversations.userId, u.id)).orderBy(desc(conversations.updatedAt)),
      db.select().from(memoryItems).where(eq(memoryItems.userId, u.id)),
      db.select().from(projects).where(eq(projects.userId, u.id)),
      db.select({ id: uploadedFiles.id, originalName: uploadedFiles.originalName, mimeType: uploadedFiles.mimeType, sizeBytes: uploadedFiles.sizeBytes, createdAt: uploadedFiles.createdAt }).from(uploadedFiles).where(eq(uploadedFiles.userId, u.id)),
      db.select({ id: generatedImages.id, prompt: generatedImages.prompt, model: generatedImages.model, aspectRatio: generatedImages.aspectRatio, createdAt: generatedImages.createdAt }).from(generatedImages).where(eq(generatedImages.userId, u.id)),
      db.select().from(usageLogs).where(eq(usageLogs.userId, u.id)).orderBy(desc(usageLogs.createdAt)).limit(500),
    ]);

    res.setHeader('Content-Disposition', `attachment; filename="nexus-ai-export-${u.id}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      user: {
        email: u.email,
        displayName: u.displayName,
        customInstructions: u.customInstructions,
        preferredModel: u.preferredModel,
      },
      projects: projs,
      conversations: convs,
      memories: mems,
      files,
      generatedImages: imgs,
      recentUsage: usage,
    });
  } catch (err) {
    console.error('Account export failed:', err);
    res.status(500).json({ error: 'Failed to export user data.' });
  }
});

router.delete('/account/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    await recordAuditLog({
      userId: u.id,
      action: 'account_deleted',
      resourceType: 'user',
      resourceId: u.id,
      ipAddress: req.ip,
    });
    await db.delete(users).where(eq(users.id, u.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('Account deletion failed:', err);
    res.status(500).json({ error: 'Failed to delete account.' });
  }
});

export default router;
