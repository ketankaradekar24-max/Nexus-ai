import { GoogleGenAI, ThinkingLevel, type Content, type Part } from '@google/genai';
import { eq } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { usageLogs, userApiKeys } from '../../src/db/schema.ts';
import { decryptSecret } from '../utils/crypto.ts';
import { assertSafeExternalUrl } from '../utils/security.ts';
import {
  AGENT_TOOL_DECLARATIONS,
  executeAgentTool,
  type AgentStepEvent,
} from './agentEngine.ts';
import {
  estimateCostUsd,
  estimateTokens,
  getModelSpec,
  normalizeLegacyModelId,
  type ProviderId,
} from './registry.ts';

export interface ChatTurnInput {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: Array<{
    mimeType: string;
    base64Data?: string;
    name?: string;
    extractedText?: string;
  }>;
}

export interface StreamCallbacks {
  onDelta: (text: string) => void;
  onThinking?: (text: string) => void;
  onSource?: (source: { title: string; url: string; domain: string }) => void;
  onAgentStep?: (step: AgentStepEvent) => void;
}

export interface GenerateChatOptions {
  userId: number;
  modelId: string;
  messages: ChatTurnInput[];
  systemInstruction?: string;
  thinkingLevel?: 'low' | 'medium' | 'high' | 'xhigh';
  enableWebSearch?: boolean;
  agentMode?: boolean;
  feature?: 'chat' | 'research' | 'builder' | 'docs' | 'coding';
  signal?: AbortSignal;
}

export interface GenerateResult {
  text: string;
  thinkingText: string;
  sources: Array<{ title: string; url: string; domain: string }>;
  toolCalls: AgentStepEvent[];
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  provider: ProviderId;
  model: string;
  latencyMs: number;
}

export function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedV1BetaClient: GoogleGenAI | null = null;
let cachedV1BetaKey = '';

export function createGeminiV1BetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedV1BetaClient || cachedV1BetaKey !== apiKey) {
    cachedV1BetaKey = apiKey;
    cachedV1BetaClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedV1BetaClient;
}

export async function getUserProviderStatus(userId: number) {
  const userKeys = await db
    .select()
    .from(userApiKeys)
    .where(eq(userApiKeys.userId, userId));

  const byokMap = new Map(userKeys.map((k) => [k.provider, k]));

  const hasEnvGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasEnvOpenai = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasEnvAnthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const hasEnvXai = Boolean(process.env.XAI_API_KEY?.trim());
  const hasEnvOllama = Boolean(process.env.OLLAMA_BASE_URL?.trim());

  return {
    gemini: {
      configured: hasEnvGemini,
      source: hasEnvGemini ? 'server_env' : 'unconfigured',
    },
    openai: {
      configured: hasEnvOpenai || byokMap.has('openai'),
      source: byokMap.has('openai') ? 'byok' : hasEnvOpenai ? 'server_env' : 'unconfigured',
      keyHint: byokMap.get('openai')?.keyHint ?? null,
    },
    anthropic: {
      configured: hasEnvAnthropic || byokMap.has('anthropic'),
      source: byokMap.has('anthropic') ? 'byok' : hasEnvAnthropic ? 'server_env' : 'unconfigured',
      keyHint: byokMap.get('anthropic')?.keyHint ?? null,
    },
    xai: {
      configured: hasEnvXai || byokMap.has('xai'),
      source: byokMap.has('xai') ? 'byok' : hasEnvXai ? 'server_env' : 'unconfigured',
      keyHint: byokMap.get('xai')?.keyHint ?? null,
    },
    ollama: {
      configured: hasEnvOllama || Boolean(byokMap.get('ollama')?.baseUrl),
      source: byokMap.has('ollama') ? 'byok' : hasEnvOllama ? 'server_env' : 'unconfigured',
      baseUrl: byokMap.get('ollama')?.baseUrl || process.env.OLLAMA_BASE_URL || '',
    },
  };
}

async function resolveProviderCredential(
  userId: number,
  provider: ProviderId,
): Promise<{ apiKey?: string; baseUrl?: string }> {
  if (provider === 'gemini') {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) throw new Error('Gemini API key is not configured on the server.');
    return { apiKey: key };
  }

  const rows = await db
    .select()
    .from(userApiKeys)
    .where(eq(userApiKeys.userId, userId));
  const userRow = rows.find((r) => r.provider === provider);

  if (userRow) {
    const decrypted = userRow.encryptedKey
      ? decryptSecret({
          encryptedKey: userRow.encryptedKey,
          iv: userRow.iv,
          authTag: userRow.authTag,
        })
      : undefined;
    return { apiKey: decrypted, baseUrl: userRow.baseUrl || undefined };
  }

  if (provider === 'openai' && process.env.OPENAI_API_KEY?.trim()) {
    return { apiKey: process.env.OPENAI_API_KEY.trim(), baseUrl: 'https://api.openai.com/v1' };
  }
  if (provider === 'anthropic' && process.env.ANTHROPIC_API_KEY?.trim()) {
    return { apiKey: process.env.ANTHROPIC_API_KEY.trim() };
  }
  if (provider === 'xai' && process.env.XAI_API_KEY?.trim()) {
    return { apiKey: process.env.XAI_API_KEY.trim(), baseUrl: 'https://api.x.ai/v1' };
  }
  if (provider === 'ollama' && process.env.OLLAMA_BASE_URL?.trim()) {
    return { baseUrl: process.env.OLLAMA_BASE_URL.trim() };
  }

  throw new Error(
    `Provider "${provider}" is not configured. Add an API key in Settings > Provider Keys or configure server credentials.`,
  );
}

export function normalizeProviderError(err: unknown, modelId: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|401|Incorrect API key|authentication_error/i.test(msg)) {
    return `Authentication failed for ${modelId}. Check the configured API key.`;
  }
  if (/PERMISSION_DENIED|403|paid/i.test(msg)) {
    return `Access denied for ${modelId}. This model may require a billing-enabled API key in Settings > Secrets.`;
  }
  if (/RESOURCE_EXHAUSTED|429|rate limit/i.test(msg)) {
    if (modelId === 'gemini-4-hydrogen') {
      return 'Rate or quota limit reached for Gemini 4 Hydrogen (429). Wait ~30–60s and retry, try Gemini 3.5 Flash Lite, or configure another provider in Settings.';
    }
    if (modelId === 'gemini-3.5-flash-lite' || modelId === 'gemini-3.1-flash-lite') {
      return 'Rate or quota limit reached for Gemini 3.5 Flash Lite (429). Your Gemini API key quota is temporarily exhausted — wait ~60s before retrying or use a billing-enabled key.';
    }
    return `Rate or quota limit reached for ${modelId} (429). Wait briefly before retrying or switch to Gemini 4 Hydrogen / Gemini 3.5 Flash Lite.`;
  }
  if (/NOT_FOUND|404/i.test(msg)) {
    return `Model "${modelId}" is unavailable on the selected provider.`;
  }
  return msg || 'AI generation failed.';
}

async function withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;
  while (attempt < 2) {
    if (signal?.aborted) {
      throw new Error('Request aborted by user.');
    }
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isHardQuota = /RESOURCE_EXHAUSTED|quota|exceeded your current quota|limit:\s*0/i.test(msg);
      const isTransient = !isHardQuota && /429|503|502|504|ETIMEDOUT|ECONNRESET/i.test(msg);
      if (!isTransient || attempt === 1) {
        throw err;
      }
      const delayMs = 1200 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delayMs));
      attempt++;
    }
  }
  throw lastErr;
}

function mapGeminiThinkingLevel(
  modelId: string,
  level?: 'low' | 'medium' | 'high' | 'xhigh',
): ThinkingLevel | undefined {
  if (!level) return undefined;
  const resolved = normalizeLegacyModelId(modelId);
  if (level === 'xhigh') {
    if (resolved === 'gemini-4-hydrogen' || resolved === 'gemini-4-neon' || resolved === 'gemini-4-carbon') {
      return ThinkingLevel.XHIGH;
    }
    return ThinkingLevel.HIGH;
  }
  if (level === 'high') return ThinkingLevel.HIGH;
  if (level === 'medium') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.LOW;
}

async function streamGemini(
  options: GenerateChatOptions,
  callbacks: StreamCallbacks,
): Promise<GenerateResult> {
  const startedAt = Date.now();
  const resolvedModelId = normalizeLegacyModelId(options.modelId);
  const ai = createGeminiClient();
  const contents: Content[] = options.messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const parts: Part[] = [];
      for (const att of m.attachments ?? []) {
        if (att.base64Data && att.mimeType.startsWith('image/')) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.base64Data,
            },
          });
        } else if (att.extractedText) {
          parts.push({
            text: `[Attached file: ${att.name || 'document'}]\n${att.extractedText.slice(0, 400000)}`,
          });
        }
      }
      if (m.content) {
        parts.push({ text: m.content });
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '' }],
      };
    });

  const thinkingLevel = mapGeminiThinkingLevel(resolvedModelId, options.thinkingLevel);
  const baseConfig: Record<string, unknown> = {};
  if (options.systemInstruction?.trim()) {
    baseConfig.systemInstruction = options.systemInstruction.trim();
  }
  if (thinkingLevel) {
    baseConfig.thinkingConfig = {
      thinkingLevel,
      includeThoughts: true,
    };
  }

  let fullText = '';
  let thinkingText = '';
  const sourceMap = new Map<string, { title: string; url: string; domain: string }>();
  const toolCallsLog: AgentStepEvent[] = [];
  let promptTokens = 0;
  let candidateTokens = 0;

  const collectGrounding = (chunks?: Array<{ web?: { uri?: string; title?: string } }>) => {
    if (!Array.isArray(chunks)) return;
    for (const gc of chunks) {
      const uri = gc.web?.uri;
      if (uri && !sourceMap.has(uri)) {
        try {
          const domain = new URL(uri).hostname.replace(/^www\./, '');
          const src = {
            title: gc.web?.title || domain,
            url: uri,
            domain,
          };
          sourceMap.set(uri, src);
          callbacks.onSource?.(src);
        } catch {
          // ignore malformed URL
        }
      }
    }
  };

  let workingContents = [...contents];
  let toolRoundsUsed = 0;
  const maxToolRounds = 4;

  // Autonomous tool-calling orchestration when agentMode is enabled
  if (options.agentMode) {
    const tools: Array<Record<string, unknown>> = [
      { functionDeclarations: AGENT_TOOL_DECLARATIONS },
    ];
    if (options.enableWebSearch) {
      tools.unshift({ googleSearch: {} });
    }
    const agentConfig: Record<string, unknown> = {
      ...baseConfig,
      tools,
      ...(options.enableWebSearch
        ? { toolConfig: { includeServerSideToolInvocations: true } }
        : {}),
    };

    while (toolRoundsUsed < maxToolRounds && !options.signal?.aborted) {
      const turnResp = await withRetry(
        () =>
          ai.models.generateContent({
            model: resolvedModelId,
            contents: workingContents,
            config: agentConfig,
          }),
        options.signal,
      );

      promptTokens += turnResp.usageMetadata?.promptTokenCount ?? 0;
      candidateTokens += turnResp.usageMetadata?.candidatesTokenCount ?? 0;
      collectGrounding(turnResp.candidates?.[0]?.groundingMetadata?.groundingChunks);

      const fnCalls = turnResp.functionCalls ?? [];
      const modelContent = turnResp.candidates?.[0]?.content;

      if (fnCalls.length === 0 || !modelContent) {
        // Model finished without further tool calls — emit any thought/text parts directly
        for (const part of modelContent?.parts ?? []) {
          const p = part as Part & { thought?: boolean };
          if (p.text) {
            if (p.thought) {
              thinkingText += p.text;
              callbacks.onThinking?.(p.text);
            } else {
              fullText += p.text;
              callbacks.onDelta(p.text);
            }
          }
        }
        if (!fullText && turnResp.text) {
          fullText = turnResp.text;
          callbacks.onDelta(turnResp.text);
        }

        if (promptTokens === 0) {
          promptTokens = estimateTokens(
            options.messages.map((m) => m.content).join(' ') + (options.systemInstruction || ''),
          );
        }
        if (candidateTokens === 0) {
          candidateTokens = estimateTokens(fullText + thinkingText);
        }

        return {
          text: fullText,
          thinkingText,
          sources: Array.from(sourceMap.values()),
          toolCalls: toolCallsLog,
          inputTokens: promptTokens,
          outputTokens: candidateTokens,
          estimatedCostUsd: estimateCostUsd(resolvedModelId, promptTokens, candidateTokens),
          provider: 'gemini',
          model: resolvedModelId,
          latencyMs: Date.now() - startedAt,
        };
      }

      toolRoundsUsed++;
      workingContents = [...workingContents, modelContent];

      const responseParts: Part[] = [];
      for (const fc of fnCalls) {
        const callName = fc.name || 'unknown_tool';
        const callArgs = (fc.args || {}) as Record<string, unknown>;
        const stepIdx = toolCallsLog.length + 1;

        const runningEvt: AgentStepEvent = {
          step: stepIdx,
          tool: callName,
          detail: `Executing ${callName}...`,
          status: 'running',
        };
        callbacks.onAgentStep?.(runningEvt);

        const toolOut = await executeAgentTool({
          userId: options.userId,
          name: callName,
          args: callArgs,
        });

        const doneEvt: AgentStepEvent = {
          step: stepIdx,
          tool: callName,
          detail: toolOut.ok
            ? `${callName} completed`
            : `${callName}: ${String(toolOut.error || 'failed')}`,
          status: toolOut.ok ? 'done' : 'error',
        };
        toolCallsLog.push(doneEvt);
        callbacks.onAgentStep?.(doneEvt);

        responseParts.push({
          functionResponse: {
            id: fc.id,
            name: callName,
            response: toolOut,
          },
        });
      }

      workingContents = [...workingContents, { role: 'user', parts: responseParts }];
    }
  }

  // Standard streaming synthesis (or final synthesis after maxToolRounds)
  const streamConfig: Record<string, unknown> = { ...baseConfig };
  if (options.enableWebSearch) {
    streamConfig.tools = [{ googleSearch: {} }];
  }

  const stream = await withRetry(
    () =>
      ai.models.generateContentStream({
        model: resolvedModelId,
        contents: workingContents,
        config: streamConfig,
      }),
    options.signal,
  );

  for await (const chunk of stream) {
    if (options.signal?.aborted) break;

    const parts = chunk.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      const p = part as Part & { thought?: boolean };
      if (p.text) {
        if (p.thought) {
          thinkingText += p.text;
          callbacks.onThinking?.(p.text);
        } else {
          fullText += p.text;
          callbacks.onDelta(p.text);
        }
      }
    }

    collectGrounding(chunk.candidates?.[0]?.groundingMetadata?.groundingChunks);

    if (chunk.usageMetadata) {
      promptTokens = chunk.usageMetadata.promptTokenCount ?? promptTokens;
      candidateTokens = chunk.usageMetadata.candidatesTokenCount ?? candidateTokens;
    }
  }

  if (promptTokens === 0) {
    promptTokens = estimateTokens(
      options.messages.map((m) => m.content).join(' ') + (options.systemInstruction || ''),
    );
  }
  if (candidateTokens === 0) {
    candidateTokens = estimateTokens(fullText + thinkingText);
  }

  return {
    text: fullText,
    thinkingText,
    sources: Array.from(sourceMap.values()),
    toolCalls: toolCallsLog,
    inputTokens: promptTokens,
    outputTokens: candidateTokens,
    estimatedCostUsd: estimateCostUsd(resolvedModelId, promptTokens, candidateTokens),
    provider: 'gemini',
    model: resolvedModelId,
    latencyMs: Date.now() - startedAt,
  };
}

async function streamOpenAICompatible(
  provider: 'openai' | 'xai' | 'ollama',
  options: GenerateChatOptions,
  callbacks: StreamCallbacks,
): Promise<GenerateResult> {
  const startedAt = Date.now();
  const creds = await resolveProviderCredential(options.userId, provider);
  const defaultBase =
    provider === 'openai'
      ? 'https://api.openai.com/v1'
      : provider === 'xai'
        ? 'https://api.x.ai/v1'
        : 'http://127.0.0.1:11434/v1';

  const baseUrl = (creds.baseUrl || defaultBase).replace(/\/+$/, '');
  if (provider !== 'ollama') {
    await assertSafeExternalUrl(baseUrl);
  }

  const formattedMessages = [];
  if (options.systemInstruction?.trim()) {
    formattedMessages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  for (const m of options.messages) {
    if (m.role === 'system') continue;
    const textAttachments = (m.attachments ?? [])
      .filter((a) => a.extractedText)
      .map((a) => `[Attached file: ${a.name || 'file'}]\n${a.extractedText?.slice(0, 240000)}`)
      .join('\n\n');
    const combined = textAttachments ? `${textAttachments}\n\n${m.content}` : m.content;
    formattedMessages.push({ role: m.role, content: combined });
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (creds.apiKey) {
    headers.Authorization = `Bearer ${creds.apiKey}`;
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal: options.signal,
    body: JSON.stringify({
      model: options.modelId,
      messages: formattedMessages,
      stream: true,
    }),
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    throw new Error(`${provider} error (${response.status}): ${errText || response.statusText}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    if (options.signal?.aborted) break;
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta;
          callbacks.onDelta(delta);
        }
      } catch {
        // ignore partial SSE line
      }
    }
  }

  const inputTokens = estimateTokens(
    formattedMessages.map((m) => String(m.content)).join(' '),
  );
  const outputTokens = estimateTokens(fullText);

  return {
    text: fullText,
    thinkingText: '',
    sources: [],
    toolCalls: [],
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimateCostUsd(options.modelId, inputTokens, outputTokens),
    provider,
    model: options.modelId,
    latencyMs: Date.now() - startedAt,
  };
}

async function streamAnthropic(
  options: GenerateChatOptions,
  callbacks: StreamCallbacks,
): Promise<GenerateResult> {
  const startedAt = Date.now();
  const creds = await resolveProviderCredential(options.userId, 'anthropic');
  if (!creds.apiKey) throw new Error('Anthropic API key is not configured.');

  const messagesPayload = options.messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': creds.apiKey,
      'anthropic-version': '2023-06-01',
    },
    signal: options.signal,
    body: JSON.stringify({
      model: options.modelId,
      max_tokens: 4096,
      system: options.systemInstruction || undefined,
      messages: messagesPayload,
      stream: true,
    }),
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Anthropic error (${response.status}): ${errText || response.statusText}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;

  while (true) {
    if (options.signal?.aborted) break;
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      try {
        const parsed = JSON.parse(line.slice(5).trim());
        if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
          fullText += parsed.delta.text;
          callbacks.onDelta(parsed.delta.text);
        } else if (parsed.type === 'message_start' && parsed.message?.usage) {
          inputTokens = parsed.message.usage.input_tokens ?? 0;
        } else if (parsed.type === 'message_delta' && parsed.usage) {
          outputTokens = parsed.usage.output_tokens ?? outputTokens;
        }
      } catch {
        // ignore partial line
      }
    }
  }

  if (inputTokens === 0) inputTokens = estimateTokens(options.messages.map((m) => m.content).join(' '));
  if (outputTokens === 0) outputTokens = estimateTokens(fullText);

  return {
    text: fullText,
    thinkingText: '',
    sources: [],
    toolCalls: [],
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimateCostUsd(options.modelId, inputTokens, outputTokens),
    provider: 'anthropic',
    model: options.modelId,
    latencyMs: Date.now() - startedAt,
  };
}

export async function generateChatStream(
  options: GenerateChatOptions,
  callbacks: StreamCallbacks,
): Promise<GenerateResult> {
  const spec = getModelSpec(options.modelId);
  const provider: ProviderId = spec?.provider ?? 'gemini';

  let result: GenerateResult;
  let activeModel = options.modelId;
  let emittedDelta = false;
  const trackedCallbacks: StreamCallbacks = {
    ...callbacks,
    onDelta: (delta) => {
      emittedDelta = true;
      callbacks.onDelta(delta);
    },
  };

  try {
    if (provider === 'gemini') {
      try {
        result = await streamGemini(options, trackedCallbacks);
      } catch (primaryErr) {
        const rawMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isQuotaOrRate = /RESOURCE_EXHAUSTED|429|rate limit/i.test(rawMsg);
        if (
          isQuotaOrRate &&
          !emittedDelta &&
          !options.signal?.aborted &&
          options.modelId === 'gemini-4-hydrogen'
        ) {
          activeModel = 'gemini-3.5-flash-lite';
          callbacks.onAgentStep?.({
            step: 0,
            tool: 'model_fallback',
            detail: 'Gemini 4 Hydrogen rate-limited — automatically switched to Gemini 3.5 Flash Lite.',
            status: 'done',
          });
          result = await streamGemini(
            { ...options, modelId: activeModel },
            trackedCallbacks,
          );
        } else {
          throw primaryErr;
        }
      }
    } else if (provider === 'anthropic') {
      result = await streamAnthropic(options, trackedCallbacks);
    } else {
      result = await streamOpenAICompatible(provider, options, trackedCallbacks);
    }

    await db.insert(usageLogs).values({
      userId: options.userId,
      provider: result.provider,
      model: result.model,
      feature: options.feature ?? 'chat',
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      estimatedCostUsd: result.estimatedCostUsd.toFixed(6),
      latencyMs: result.latencyMs,
      status: options.signal?.aborted ? 'stopped' : 'success',
    });

    return result;
  } catch (err) {
    await db
      .insert(usageLogs)
      .values({
        userId: options.userId,
        provider,
        model: activeModel,
        feature: options.feature ?? 'chat',
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: '0',
        latencyMs: 0,
        status: 'error',
      })
      .catch(() => {});
    throw new Error(normalizeProviderError(err, activeModel));
  }
}

export async function generateTextUnary(params: {
  userId: number;
  modelId?: string;
  prompt: string;
  systemInstruction?: string;
  thinkingLevel?: 'low' | 'medium' | 'high' | 'xhigh';
  feature?: 'chat' | 'research' | 'builder' | 'docs' | 'coding';
}): Promise<GenerateResult> {
  let collected = '';
  return generateChatStream(
    {
      userId: params.userId,
      modelId: params.modelId ?? 'gemini-4-hydrogen',
      messages: [{ role: 'user', content: params.prompt }],
      systemInstruction: params.systemInstruction,
      thinkingLevel: params.thinkingLevel,
      feature: params.feature,
    },
    {
      onDelta: (delta) => {
        collected += delta;
      },
    },
  ).then((res) => ({ ...res, text: res.text || collected }));
}
