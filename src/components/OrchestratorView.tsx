import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileText,
  GitBranch,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { UploadedFileItem } from '../types';

interface PlanStep {
  id: string;
  title: string;
  agent: string;
  instruction: string;
  toolName?: string | null;
  toolArgs?: Record<string, unknown>;
  dependsOn: string[];
  requiresApproval: boolean;
  status: string;
  approved: boolean;
  attempts: number;
  outputSummary?: string;
  error?: string;
}

interface RoutingDecision {
  agentRole: string;
  complexity: string;
  selectedModel: string;
  actualModel?: string;
  provider: string;
  fallbackChain: string[];
  routingReason: string;
  usedFallback?: boolean;
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  timestamp: string;
}

interface TraceEvent {
  seq: number;
  timestamp: string;
  phase: string;
  agent: string;
  stepId?: string;
  message: string;
}

interface VerificationReport {
  verdict?: 'passed' | 'partial' | 'failed';
  confidence?: number;
  checks?: Array<{ requirement: string; satisfied: boolean; evidence: string }>;
  missingInformation?: string[];
  uncertaintyNotes?: string;
}

interface AgentRun {
  id: number;
  mode: string;
  objective: string;
  status: string;
  planJson: {
    intentSummary?: string;
    requirements?: string[];
    complexity?: string;
    steps?: PlanStep[];
  };
  checkpointsJson: Array<{ checkpointId: string; label: string; createdAt: string }>;
  routingDecisionsJson: RoutingDecision[];
  verificationJson: VerificationReport;
  metricsJson: {
    totalInputTokens?: number;
    totalOutputTokens?: number;
    estimatedCostUsd?: number;
    totalDurationMs?: number;
    completedSteps?: number;
    failedSteps?: number;
    totalSteps?: number;
    retries?: number;
    recoveries?: number;
  };
  deliverableMarkdown: string;
  traceJson: TraceEvent[];
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

interface RegisteredTool {
  name: string;
  description: string;
  permissionLevel: string;
  timeoutMs: number;
  requiresApproval: boolean;
  retryable: boolean;
  fallbackTool: string | null;
}

export const OrchestratorView: React.FC = () => {
  const { apiFetch, models, profile, getFreshToken } = useAuth();
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [activeRun, setActiveRun] = useState<AgentRun | null>(null);
  const [tools, setTools] = useState<RegisteredTool[]>([]);
  const [files, setFiles] = useState<UploadedFileItem[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<number[]>([]);

  const [objective, setObjective] = useState('');
  const [selectedModel, setSelectedModel] = useState(profile?.preferredModel || 'gemini-4-hydrogen');
  const [planning, setPlanning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'deliverable' | 'trace' | 'routing' | 'tools'>('deliverable');
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [editingInstruction, setEditingInstruction] = useState('');

  const loadData = useCallback(async () => {
    const [runsRes, toolsRes, filesRes] = await Promise.all([
      apiFetch('/api/orchestrator/runs'),
      apiFetch('/api/orchestrator/tools'),
      apiFetch('/api/files'),
    ]);
    if (runsRes.ok) {
      const data = await runsRes.json();
      const list = (data.runs || []) as AgentRun[];
      setRuns(list);
      setActiveRun((prev) => {
        if (!prev) return list[0] ?? null;
        return list.find((r) => r.id === prev.id) ?? prev;
      });
    }
    if (toolsRes.ok) {
      const tData = await toolsRes.json();
      setTools(tData.tools || []);
    }
    if (filesRes.ok) {
      const fData = await filesRes.json();
      setFiles(fData.files || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const refreshRun = useCallback(
    async (runId: number) => {
      const res = await apiFetch(`/api/orchestrator/runs/${runId}`);
      if (res.ok) {
        const data = await res.json();
        setActiveRun(data.run);
        setRuns((prev) => prev.map((r) => (r.id === data.run.id ? data.run : r)));
      }
    },
    [apiFetch],
  );

  const runExecutionStream = useCallback(
    async (runId: number) => {
      setExecuting(true);
      setErrorMsg(null);
      try {
        const token = await getFreshToken();
        const res = await fetch(`/api/orchestrator/runs/${runId}/execute`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ preferredModel: selectedModel }),
        });

        if (!res.ok || !res.body) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || `Execution failed (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            const eventLine = lines.find((l) => l.startsWith('event:'));
            const dataLine = lines.find((l) => l.startsWith('data:'));
            if (!dataLine) continue;
            const eventName = eventLine ? eventLine.slice(6).trim() : 'message';
            try {
              const payload = JSON.parse(dataLine.slice(5).trim());
              if (payload.run) {
                setActiveRun(payload.run);
                setRuns((prev) => prev.map((r) => (r.id === payload.run.id ? payload.run : r)));
              } else if (eventName === 'error' && payload.message) {
                setErrorMsg(payload.message);
              }
            } catch {
              // ignore partial frame
            }
          }
        }
        await refreshRun(runId);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Execution failed.');
      } finally {
        setExecuting(false);
      }
    },
    [getFreshToken, refreshRun, selectedModel],
  );

  const handlePlanAndRun = async (autoExecute: boolean) => {
    if (!objective.trim()) return;
    setPlanning(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/orchestrator/runs', {
        method: 'POST',
        body: JSON.stringify({
          objective: objective.trim(),
          preferredModel: selectedModel,
          attachedFileIds: selectedFileIds,
        }),
      });
      const data = await res.json();
      if (data.run) {
        setActiveRun(data.run);
        setRuns((prev) => [data.run, ...prev]);
      }
      if (!res.ok) {
        setErrorMsg(data.error || 'Objective blocked or failed planning.');
        return;
      }
      if (autoExecute && data.run && !data.securityBlocked) {
        await runExecutionStream(data.run.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Planning failed.');
    } finally {
      setPlanning(false);
    }
  };

  const handleControl = async (
    action: 'approve_step' | 'reject_step' | 'pause' | 'resume' | 'cancel' | 'update_plan',
    extra?: { stepId?: string; reason?: string; steps?: PlanStep[] },
    autoContinue = false,
  ) => {
    if (!activeRun) return;
    const res = await apiFetch(`/api/orchestrator/runs/${activeRun.id}/control`, {
      method: 'POST',
      body: JSON.stringify({ action, ...extra }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Control action failed.');
      return;
    }
    setActiveRun(data.run);
    setRuns((prev) => prev.map((r) => (r.id === data.run.id ? data.run : r)));
    if (autoContinue) {
      await runExecutionStream(activeRun.id);
    }
  };

  const handleSaveStepEdit = async (stepId: string) => {
    if (!activeRun?.planJson?.steps) return;
    const updatedSteps = activeRun.planJson.steps.map((s) =>
      s.id === stepId ? { ...s, instruction: editingInstruction.trim() || s.instruction } : s,
    );
    setEditingStepId(null);
    await handleControl('update_plan', { steps: updatedSteps });
  };

  const handleDownloadTrace = async () => {
    if (!activeRun) return;
    const res = await apiFetch(`/api/orchestrator/runs/${activeRun.id}/trace`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-ai-trace-run-${activeRun.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteRun = async (id: number) => {
    await apiFetch(`/api/orchestrator/runs/${id}`, { method: 'DELETE' });
    setRuns((prev) => prev.filter((r) => r.id !== id));
    if (activeRun?.id === id) setActiveRun(null);
  };

  const steps = activeRun?.planJson?.steps || [];
  const metrics = activeRun?.metricsJson || {};
  const verification = activeRun?.verificationJson || {};
  const routing = activeRun?.routingDecisionsJson || [];
  const trace = activeRun?.traceJson || [];

  const statusTone = (st: string) => {
    if (st === 'completed' || st === 'passed') return 'text-emerald-500';
    if (st === 'awaiting_approval' || st === 'paused' || st === 'partial') return 'text-amber-500';
    if (st === 'failed' || st === 'rejected' || st === 'cancelled') return 'text-red-500';
    if (st === 'running' || st === 'verifying') return 'text-teal-500';
    return 'text-neutral-500';
  };

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-hidden">
      {/* Left History Sidebar */}
      <aside className="w-full lg:w-72 border-b lg:border-b-0 lg:border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex flex-col shrink-0 max-h-56 lg:max-h-none">
        <div className="p-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
          <div>
            <div className="font-display text-xs font-semibold uppercase tracking-wider text-neutral-500">
              Orchestration Runs
            </div>
            <div className="text-[11px] text-neutral-400 tabular-nums">{runs.length} recorded</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setActiveRun(null);
              setObjective('');
              setErrorMsg(null);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Task</span>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {runs.map((r) => (
            <div
              key={r.id}
              className={`group flex items-start justify-between gap-2 p-2.5 rounded-lg border text-xs cursor-pointer ${
                activeRun?.id === r.id
                  ? 'border-teal-500 bg-teal-500/10'
                  : 'border-transparent hover:bg-neutral-100 dark:hover:bg-neutral-800/60'
              }`}
              onClick={() => setActiveRun(r)}
            >
              <div className="min-w-0">
                <div className="font-medium truncate">{r.objective}</div>
                <div className="flex items-center gap-2 text-[11px] mt-0.5 tabular-nums">
                  <span className={`font-medium capitalize ${statusTone(r.status)}`}>
                    {r.status.replace('_', ' ')}
                  </span>
                  <span className="text-neutral-400">#{r.id}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleDeleteRun(r.id);
                }}
                title="Delete run"
                className="opacity-0 group-hover:opacity-100 p-1 text-neutral-400 hover:text-red-500 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          {runs.length === 0 && (
            <div className="text-xs text-neutral-500 p-4 text-center">
              Submit a complex multi-step engineering or research objective to begin.
            </div>
          )}
        </div>
      </aside>

      {/* Main Engineering Workstation */}
      <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-5">
        {/* Composer */}
        <section className="p-4 sm:p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-lg font-semibold">
                Autonomous Multi-Agent Orchestrator
              </h1>
              <p className="text-xs text-neutral-500">
                Security screening, structured DAG planning, parallel execution, HITL approvals, recovery, and independent Verification Agent.
              </p>
            </div>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
            >
              {models
                .filter((m) => !m.capabilities.imageGen && m.available)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    Prefer: {m.displayName}
                  </option>
                ))}
            </select>
          </div>

          <textarea
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            rows={3}
            placeholder="Describe a complex multi-step task (e.g., Audit dataset #1 metrics, design a TypeScript rate limiter verified by esbuild, and produce a verification checklist)..."
            className="w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs outline-none focus:border-teal-500"
          />

          {files.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-neutral-500">Attach workspace files:</span>
              {files.slice(0, 8).map((f) => {
                const checked = selectedFileIds.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() =>
                      setSelectedFileIds((prev) =>
                        checked ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer ${
                      checked
                        ? 'border-teal-500 bg-teal-500/15 text-teal-600 dark:text-teal-300'
                        : 'border-neutral-200 dark:border-neutral-800 text-neutral-500'
                    }`}
                  >
                    #{f.id} {f.originalName}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={planning || executing || !objective.trim()}
              onClick={() => void handlePlanAndRun(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{planning ? 'Planning...' : executing ? 'Executing DAG...' : 'Plan & Execute'}</span>
            </button>
            <button
              type="button"
              disabled={planning || executing || !objective.trim()}
              onClick={() => void handlePlanAndRun(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 text-xs font-medium cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Generate Plan Only (Review First)</span>
            </button>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 text-xs text-red-500 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </section>

        {/* Active Run Inspector */}
        {activeRun && (
          <div className="space-y-5">
            {/* KPI + Control Strip */}
            <section className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={`font-semibold uppercase ${statusTone(activeRun.status)}`}>
                      {activeRun.status.replace('_', ' ')}
                    </span>
                    <span className="text-neutral-400">· Run #{activeRun.id}</span>
                    {activeRun.planJson?.complexity && (
                      <span className="text-neutral-500">· Complexity: {activeRun.planJson.complexity}</span>
                    )}
                  </div>
                  <div className="text-sm font-semibold">{activeRun.objective}</div>
                  {activeRun.planJson?.intentSummary && (
                    <div className="text-xs text-neutral-500">
                      Intent: {activeRun.planJson.intentSummary}
                    </div>
                  )}
                </div>

                {/* Human-in-the-Loop Controls */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(activeRun.status === 'running' || executing) && (
                    <button
                      type="button"
                      onClick={() => void handleControl('pause')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-500/50 text-amber-500 text-xs font-medium cursor-pointer"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}
                  {(activeRun.status === 'paused' || activeRun.status === 'running') && !executing && (
                    <button
                      type="button"
                      onClick={() => void handleControl('resume', undefined, true)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{activeRun.status === 'paused' ? 'Resume' : 'Execute Plan'}</span>
                    </button>
                  )}
                  {activeRun.status !== 'completed' && activeRun.status !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={() => void handleControl('cancel')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-500/40 text-red-500 text-xs font-medium cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownloadTrace()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 text-xs font-medium cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Trace JSON</span>
                  </button>
                </div>
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-neutral-200 dark:border-neutral-800 text-xs tabular-nums">
                <div>
                  <div className="text-neutral-500">Subtasks</div>
                  <div className="font-semibold mt-0.5">
                    {metrics.completedSteps ?? 0}/{metrics.totalSteps ?? steps.length} completed
                  </div>
                </div>
                <div>
                  <div className="text-neutral-500">Duration</div>
                  <div className="font-semibold mt-0.5">
                    {((metrics.totalDurationMs ?? 0) / 1000).toFixed(2)}s
                  </div>
                </div>
                <div>
                  <div className="text-neutral-500">Tokens (In / Out)</div>
                  <div className="font-semibold mt-0.5">
                    {(metrics.totalInputTokens ?? 0).toLocaleString()} / {(metrics.totalOutputTokens ?? 0).toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-neutral-500">Estimated Cost</div>
                  <div className="font-semibold mt-0.5">
                    ${Number(metrics.estimatedCostUsd ?? 0).toFixed(5)}
                  </div>
                </div>
                <div>
                  <div className="text-neutral-500">Verification</div>
                  <div className={`font-semibold mt-0.5 capitalize ${statusTone(verification.verdict || '')}`}>
                    {verification.verdict || 'Pending'}
                    {verification.confidence !== undefined
                      ? ` (${Math.round(verification.confidence * 100)}%)`
                      : ''}
                  </div>
                </div>
              </div>
            </section>

            {/* Execution Plan DAG */}
            <section className="p-4 sm:p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-teal-500" />
                  <span>Structured Execution Plan ({steps.length} subtasks)</span>
                </h2>
                <span className="text-[11px] text-neutral-500">
                  Independent dependencies execute in parallel waves
                </span>
              </div>

              <div className="space-y-2.5">
                {steps.map((s) => (
                  <div
                    key={s.id}
                    className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0D0E12] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-[11px] text-neutral-500">{s.id}</span>
                        <span className="font-semibold">{s.title}</span>
                        <span className="text-neutral-400">· {s.agent} Agent</span>
                        {s.toolName && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-teal-500 font-mono">
                            <Wrench className="w-3 h-3" />
                            {s.toolName}
                          </span>
                        )}
                        {s.dependsOn.length > 0 && (
                          <span className="text-[11px] text-neutral-400">
                            depends on: {s.dependsOn.join(', ')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className={`font-medium capitalize ${statusTone(s.status)}`}>
                          {s.status.replace('_', ' ')}
                        </span>
                        {s.status === 'pending' && !executing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStepId(s.id);
                              setEditingInstruction(s.instruction);
                            }}
                            title="Modify step instruction"
                            className="p-1 text-neutral-400 hover:text-teal-500 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {editingStepId === s.id ? (
                      <div className="space-y-2">
                        <textarea
                          value={editingInstruction}
                          onChange={(e) => setEditingInstruction(e.target.value)}
                          rows={2}
                          className="w-full p-2 rounded-lg border border-teal-500 bg-white dark:bg-[#14151A] text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveStepEdit(s.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-600 text-white text-xs cursor-pointer"
                          >
                            <Check className="w-3 h-3" /> Save Step
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStepId(null)}
                            className="px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 text-xs cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">{s.instruction}</p>
                    )}

                    {s.toolName && s.toolArgs && Object.keys(s.toolArgs).length > 0 && (
                      <pre className="text-[11px] font-mono p-2 rounded bg-neutral-100 dark:bg-neutral-900 overflow-x-auto text-neutral-600 dark:text-neutral-300">
                        Args: {JSON.stringify(s.toolArgs)}
                      </pre>
                    )}

                    {s.status === 'awaiting_approval' && (
                      <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs text-amber-600 dark:text-amber-300 flex items-center gap-2">
                          <ShieldAlert className="w-4 h-4 shrink-0" />
                          <span>
                            Human-in-the-loop approval required before executing{' '}
                            <strong>{s.toolName || s.title}</strong>.
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleControl('approve_step', { stepId: s.id }, true)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve &amp; Continue</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleControl(
                                'reject_step',
                                { stepId: s.id, reason: 'Operator declined sensitive action.' },
                                true,
                              )
                            }
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-red-500/50 text-red-500 text-xs font-medium cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject Step</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {s.error && (
                      <div className="text-[11px] text-red-500 font-mono">Error: {s.error}</div>
                    )}

                    {s.outputSummary && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-teal-500 font-medium">
                          Inspect Subtask Output ({s.outputSummary.length} chars)
                        </summary>
                        <div className="mt-2 p-3 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]">
                          <MarkdownRenderer content={s.outputSummary} />
                        </div>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Detail Inspection Tabs */}
            <section className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] overflow-hidden">
              <div className="border-b border-neutral-200 dark:border-neutral-800 px-4 flex flex-wrap gap-1">
                {(
                  [
                    { id: 'deliverable', label: 'Deliverable & Verification', icon: ShieldCheck },
                    { id: 'trace', label: `Execution Trace (${trace.length})`, icon: Clock },
                    { id: 'routing', label: `Model Routing (${routing.length})`, icon: Cpu },
                    { id: 'tools', label: `Tool Registry (${tools.length})`, icon: Wrench },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-3 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                      activeTab === t.id
                        ? 'border-teal-500 text-teal-600 dark:text-teal-300'
                        : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <t.icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>

              <div className="p-4 sm:p-5">
                {activeTab === 'deliverable' && (
                  <div className="space-y-5">
                    {verification.checks && verification.checks.length > 0 && (
                      <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold flex items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4 text-teal-500" />
                            <span>Independent Verification Agent Audit</span>
                          </span>
                          <span className={`font-semibold uppercase ${statusTone(verification.verdict || '')}`}>
                            {verification.verdict} · {Math.round((verification.confidence || 0) * 100)}% confidence
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {verification.checks.map((chk, idx) => (
                            <div key={idx} className="text-xs flex items-start gap-2">
                              {chk.satisfied ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />
                              )}
                              <div>
                                <span className="font-medium">{chk.requirement}</span>
                                <span className="text-neutral-500"> — {chk.evidence}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                        {verification.uncertaintyNotes && (
                          <div className="text-[11px] text-amber-500 pt-1">
                            Uncertainty note: {verification.uncertaintyNotes}
                          </div>
                        )}
                      </div>
                    )}

                    {activeRun.deliverableMarkdown ? (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 uppercase tracking-wider">
                          <FileText className="w-3.5 h-3.5" />
                          <span>Final Deliverable</span>
                        </div>
                        <MarkdownRenderer content={activeRun.deliverableMarkdown} />
                      </div>
                    ) : (
                      <div className="text-xs text-neutral-500 py-6 text-center">
                        Execute the plan to generate the verified deliverable.
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'trace' && (
                  <div className="space-y-2 max-h-96 overflow-y-auto font-mono text-[11px] tabular-nums">
                    {trace.map((ev) => (
                      <div
                        key={ev.seq}
                        className="p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 flex flex-wrap items-start gap-2"
                      >
                        <span className="text-neutral-400">#{ev.seq}</span>
                        <span className="text-teal-500 uppercase">[{ev.phase}]</span>
                        <span className="font-semibold">{ev.agent}</span>
                        {ev.stepId && <span className="text-neutral-400">({ev.stepId})</span>}
                        <span className="flex-1 text-neutral-700 dark:text-neutral-300">{ev.message}</span>
                        <span className="text-neutral-400">{new Date(ev.timestamp).toLocaleTimeString()}</span>
                      </div>
                    ))}
                    {trace.length === 0 && (
                      <div className="text-xs text-neutral-500">No trace events recorded yet.</div>
                    )}
                  </div>
                )}

                {activeTab === 'routing' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                          <th className="py-2 text-left">Agent</th>
                          <th className="py-2 text-left">Selected → Actual</th>
                          <th className="py-2 text-left">Rationale</th>
                          <th className="py-2 text-right">Tokens</th>
                          <th className="py-2 text-right">Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 tabular-nums">
                        {routing.map((d, idx) => (
                          <tr key={idx}>
                            <td className="py-2 font-medium">{d.agentRole}</td>
                            <td className="py-2 font-mono text-[11px]">
                              {d.actualModel || d.selectedModel}
                              {d.usedFallback && (
                                <span className="text-amber-500 ml-1">(fallback)</span>
                              )}
                            </td>
                            <td className="py-2 text-neutral-500 max-w-md">{d.routingReason}</td>
                            <td className="py-2 text-right">
                              {((d.inputTokens || 0) + (d.outputTokens || 0)).toLocaleString()}
                            </td>
                            <td className="py-2 text-right">{d.latencyMs || 0}ms</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {activeTab === 'tools' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {tools.map((t) => (
                        <div
                          key={t.name}
                          className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-semibold">{t.name}</span>
                            <span className={t.requiresApproval ? 'text-amber-500' : 'text-emerald-500'}>
                              {t.requiresApproval ? 'HITL Approval' : t.permissionLevel}
                            </span>
                          </div>
                          <p className="text-neutral-500">{t.description}</p>
                          <div className="text-[11px] text-neutral-400 tabular-nums">
                            Timeout: {t.timeoutMs}ms · Retryable: {t.retryable ? 'Yes' : 'No'}
                            {t.fallbackTool ? ` · Fallback: ${t.fallbackTool}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                    {activeRun.checkpointsJson && activeRun.checkpointsJson.length > 0 && (
                      <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                        <div className="text-xs font-semibold flex items-center gap-1.5">
                          <RotateCcw className="w-3.5 h-3.5 text-teal-500" />
                          <span>Saved Execution Checkpoints ({activeRun.checkpointsJson.length})</span>
                        </div>
                        {activeRun.checkpointsJson.map((cp) => (
                          <div key={cp.checkpointId} className="text-xs text-neutral-500 flex justify-between tabular-nums">
                            <span>{cp.label}</span>
                            <span>{new Date(cp.createdAt).toLocaleTimeString()}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
