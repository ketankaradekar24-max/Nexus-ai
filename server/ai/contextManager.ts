import { estimateTokens, getModelSpec } from './registry.ts';
import { generateTextUnary } from './adapters.ts';
import type { AgentStepEvent } from './agentEngine.ts';

export interface ProviderContextBudget {
  modelId: string;
  contextWindow: number;
  safeInputTokens: number;
  maxSectionChars: number;
}

export function getProviderContextBudget(modelId: string): ProviderContextBudget {
  const spec = getModelSpec(modelId);
  const contextWindow = spec?.contextWindow ?? 128_000;
  // Reserve ~30% of context window for model reasoning/output & tool schemas
  const safeInputTokens = Math.max(4_000, Math.floor(contextWindow * 0.7));
  // Section budget for map-reduce passes (~24% of safe tokens, bounded for latency/reliability)
  const maxSectionTokens = Math.min(24_000, Math.max(2_500, Math.floor(safeInputTokens * 0.35)));
  return {
    modelId,
    contextWindow,
    safeInputTokens,
    maxSectionChars: maxSectionTokens * 4,
  };
}

/**
 * Splits long text into meaningful sections along headings, paragraphs, or line breaks
 * without silently dropping any content.
 */
export function splitContentMeaningfully(text: string, maxSectionChars = 24_000): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxSectionChars) return [clean];

  const sections: string[] = [];
  // Prefer paragraph or markdown heading boundaries
  const blocks = clean.split(/(?=\n#{1,4}\s)|\n{2,}/);
  let current = '';

  const flushCurrent = () => {
    if (current.trim().length > 0) {
      sections.push(current.trim());
      current = '';
    }
  };

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;

    if (block.length > maxSectionChars) {
      flushCurrent();
      // Split oversized block by single lines, then hard slice if a single line exceeds maxSectionChars
      const lines = block.split('\n');
      let lineBuf = '';
      for (const line of lines) {
        if (line.length > maxSectionChars) {
          if (lineBuf.trim()) {
            sections.push(lineBuf.trim());
            lineBuf = '';
          }
          for (let i = 0; i < line.length; i += maxSectionChars) {
            sections.push(line.slice(i, i + maxSectionChars));
          }
          continue;
        }
        if ((lineBuf + '\n' + line).length > maxSectionChars) {
          if (lineBuf.trim()) sections.push(lineBuf.trim());
          lineBuf = line;
        } else {
          lineBuf = lineBuf ? `${lineBuf}\n${line}` : line;
        }
      }
      if (lineBuf.trim()) sections.push(lineBuf.trim());
      continue;
    }

    if ((current + '\n\n' + block).length > maxSectionChars) {
      flushCurrent();
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }

  flushCurrent();
  return sections;
}

export function estimateConversationTokens(params: {
  systemInstruction?: string;
  historyContents: string[];
  latestPrompt: string;
  attachmentsText?: string[];
}): number {
  const sys = estimateTokens(params.systemInstruction || '');
  const hist = params.historyContents.reduce((sum, c) => sum + estimateTokens(c), 0);
  const prompt = estimateTokens(params.latestPrompt || '');
  const att = (params.attachmentsText ?? []).reduce((sum, a) => sum + estimateTokens(a), 0);
  return sys + hist + prompt + att;
}

export async function processOversizedPrompt(params: {
  userId: number;
  modelId: string;
  systemInstruction: string;
  userPrompt: string;
  historyContext: string;
  attachmentsText: Array<{ name: string; content: string }>;
  signal?: AbortSignal;
  onAgentStep?: (step: AgentStepEvent) => void;
  onDelta: (delta: string) => void;
}): Promise<{
  text: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  sectionsProcessed: number;
}> {
  const startedAt = Date.now();
  const budget = getProviderContextBudget(params.modelId);

  const combinedInputParts = [
    params.userPrompt ? `## User Request\n${params.userPrompt}` : '',
    ...params.attachmentsText.map((a) => `## Attached Document: ${a.name}\n${a.content}`),
  ].filter(Boolean);

  const fullText = combinedInputParts.join('\n\n');
  const sections = splitContentMeaningfully(fullText, budget.maxSectionChars);

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;

  const sectionNotes: string[] = [];
  const taskDirective =
    params.userPrompt.length > 600
      ? `${params.userPrompt.slice(0, 600)}... [see full sections]`
      : params.userPrompt;

  for (let idx = 0; idx < sections.length; idx++) {
    if (params.signal?.aborted) break;
    const stepNum = idx + 1;
    params.onAgentStep?.({
      step: stepNum,
      tool: 'context_overflow_section',
      detail: `Processing section ${stepNum} of ${sections.length} (${sections[idx].length.toLocaleString()} chars)`,
      status: 'running',
    });

    const sectionRes = await generateTextUnary({
      userId: params.userId,
      modelId: params.modelId,
      feature: 'chat',
      systemInstruction:
        'You are extracting complete, high-precision structured notes from one section of a long user input or document. Never omit numbers, names, code identifiers, constraints, or contradictions.',
      prompt: `Primary user goal:\n${taskDirective}\n\nPrior section carry-over:\n${
        sectionNotes.length > 0 ? sectionNotes[sectionNotes.length - 1].slice(0, 1200) : 'None'
      }\n\nSection ${stepNum}/${sections.length} content:\n${sections[idx]}\n\nExtract all relevant facts, technical details, entities, tables, code, and partial answers from this section.`,
    });

    totalInputTokens += sectionRes.inputTokens;
    totalOutputTokens += sectionRes.outputTokens;
    totalCostUsd += sectionRes.estimatedCostUsd;
    sectionNotes.push(`### Section ${stepNum}/${sections.length}\n${sectionRes.text.trim()}`);

    params.onAgentStep?.({
      step: stepNum,
      tool: 'context_overflow_section',
      detail: `Section ${stepNum}/${sections.length} processed`,
      status: 'done',
    });
  }

  if (params.signal?.aborted) {
    return {
      text: sectionNotes.join('\n\n'),
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      estimatedCostUsd: totalCostUsd,
      latencyMs: Date.now() - startedAt,
      sectionsProcessed: sectionNotes.length,
    };
  }

  const synthStepNum = sections.length + 1;
  params.onAgentStep?.({
    step: synthStepNum,
    tool: 'context_synthesis_verify',
    detail: `Synthesizing ${sections.length} sections and verifying completeness`,
    status: 'running',
  });

  const synthPrompt = `${params.historyContext ? `Conversation context:\n${params.historyContext}\n\n` : ''}Primary user request:\n${taskDirective}\n\nExtracted section analyses (covering 100% of input across ${sections.length} sections):\n${sectionNotes.join('\n\n')}\n\nProvide a thorough, unified, verified response addressing every requirement of the user request. Verify no critical requirement or constraint from any section was omitted.`;

  const finalRes = await generateTextUnary({
    userId: params.userId,
    modelId: params.modelId,
    feature: 'chat',
    systemInstruction: params.systemInstruction,
    prompt: synthPrompt,
  });

  totalInputTokens += finalRes.inputTokens;
  totalOutputTokens += finalRes.outputTokens;
  totalCostUsd += finalRes.estimatedCostUsd;

  params.onAgentStep?.({
    step: synthStepNum,
    tool: 'context_synthesis_verify',
    detail: `Synthesized & verified across ${sections.length} sections`,
    status: 'done',
  });

  // Stream the synthesized output cleanly in readable chunks so SSE consumers render smoothly
  const outText = finalRes.text || '';
  const chunkStep = 120;
  for (let i = 0; i < outText.length; i += chunkStep) {
    if (params.signal?.aborted) break;
    params.onDelta(outText.slice(i, i + chunkStep));
  }

  return {
    text: outText,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    estimatedCostUsd: totalCostUsd,
    latencyMs: Date.now() - startedAt,
    sectionsProcessed: sections.length,
  };
}
