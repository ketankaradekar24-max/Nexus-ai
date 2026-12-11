import { generateTextUnary, getUserProviderStatus, type GenerateResult } from './adapters.ts';
import { getModelSpec, MODEL_REGISTRY, type ProviderId } from './registry.ts';
import { classifyFailure } from './securityGuard.ts';
import type { TaskComplexity } from './agentEngine.ts';

export type AgentRole =
  | 'Supervisor'
  | 'Planning'
  | 'Research'
  | 'Coding'
  | 'Data'
  | 'Browser'
  | 'Verification'
  | 'Security';

export interface ModelRoutingDecision {
  agentRole: AgentRole;
  complexity: TaskComplexity;
  selectedModel: string;
  provider: ProviderId;
  fallbackChain: string[];
  routingReason: string;
  usedFallback?: boolean;
  actualModel?: string;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  timestamp: string;
}

export function selectModelForTask(params: {
  agentRole: AgentRole;
  complexity: TaskComplexity;
  preferredModel?: string;
  configuredProviders: Record<string, { configured: boolean }>;
}): ModelRoutingDecision {
  const isAvailable = (modelId: string): boolean => {
    const spec = getModelSpec(modelId);
    if (!spec || spec.capabilities.imageGen) return false;
    return Boolean(params.configuredProviders[spec.provider]?.configured);
  };

  const candidates: string[] = [];
  let reason = '';

  const needsHighReasoning =
    params.agentRole === 'Planning' ||
    params.agentRole === 'Verification' ||
    params.agentRole === 'Coding' ||
    params.agentRole === 'Supervisor' ||
    params.complexity === 'multi_step';

  if (params.preferredModel && isAvailable(params.preferredModel)) {
    candidates.push(params.preferredModel);
  }

  if (needsHighReasoning) {
    if (!candidates.includes('gemini-4-hydrogen') && isAvailable('gemini-4-hydrogen')) {
      candidates.push('gemini-4-hydrogen');
    }
    if (!candidates.includes('gemini-3.1-flash-lite') && isAvailable('gemini-3.1-flash-lite')) {
      candidates.push('gemini-3.1-flash-lite');
    }
    reason = `${params.agentRole} (${params.complexity}) routed to primary high-reasoning model with fast fallback to minimize failure risk.`;
  } else {
    // Simple/Data/Security/Research extraction tasks prefer lower-cost low-latency model first
    if (!candidates.includes('gemini-3.1-flash-lite') && isAvailable('gemini-3.1-flash-lite')) {
      candidates.push('gemini-3.1-flash-lite');
    }
    if (!candidates.includes('gemini-4-hydrogen') && isAvailable('gemini-4-hydrogen')) {
      candidates.push('gemini-4-hydrogen');
    }
    reason = `${params.agentRole} (${params.complexity}) routed to cost-efficient low-latency model first to avoid expensive calls.`;
  }

  // Append any configured BYOK text models as extra fallbacks
  for (const m of MODEL_REGISTRY) {
    if (!m.capabilities.imageGen && isAvailable(m.id) && !candidates.includes(m.id)) {
      candidates.push(m.id);
    }
  }

  const selectedModel = candidates[0] || 'gemini-4-hydrogen';
  const spec = getModelSpec(selectedModel);

  return {
    agentRole: params.agentRole,
    complexity: params.complexity,
    selectedModel,
    provider: spec?.provider ?? 'gemini',
    fallbackChain: candidates.slice(1, 4),
    routingReason: reason,
    timestamp: new Date().toISOString(),
  };
}

export async function executeWithModelRouting(params: {
  userId: number;
  agentRole: AgentRole;
  complexity: TaskComplexity;
  preferredModel?: string;
  prompt: string;
  systemInstruction?: string;
  feature?: 'chat' | 'research' | 'builder' | 'docs' | 'coding';
  signal?: AbortSignal;
}): Promise<{
  result: GenerateResult;
  decision: ModelRoutingDecision;
}> {
  const configuredProviders = await getUserProviderStatus(params.userId);
  const decision = selectModelForTask({
    agentRole: params.agentRole,
    complexity: params.complexity,
    preferredModel: params.preferredModel,
    configuredProviders,
  });

  const chain = [decision.selectedModel, ...decision.fallbackChain];
  let lastError: unknown;

  for (let i = 0; i < chain.length; i++) {
    if (params.signal?.aborted) {
      throw new Error('Execution cancelled.');
    }
    const candidateModel = chain[i];
    try {
      const res = await generateTextUnary({
        userId: params.userId,
        modelId: candidateModel,
        prompt: params.prompt,
        systemInstruction: params.systemInstruction,
        feature: params.feature ?? 'chat',
      });

      return {
        result: res,
        decision: {
          ...decision,
          usedFallback: i > 0 || res.model !== decision.selectedModel,
          actualModel: res.model,
          latencyMs: res.latencyMs,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          estimatedCostUsd: res.estimatedCostUsd,
        },
      };
    } catch (err) {
      lastError = err;
      const cls = classifyFailure(err);
      if (cls.strategy === 'abort') {
        throw err;
      }
      if (i < chain.length - 1) {
        await new Promise((r) => setTimeout(r, 350 * (i + 1)));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('All routed model providers failed.');
}
