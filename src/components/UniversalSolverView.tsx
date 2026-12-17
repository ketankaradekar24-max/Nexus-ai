import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  Loader2,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MarkdownRenderer } from './MarkdownRenderer';
import { NexusAiVisualizer, NexusEmblem } from './NexusEmblem';

interface UniversalRunRow {
  id: number;
  problem: string;
  domain: string;
  specialistEngine: string;
  difficulty: string;
  computeBudget: string;
  status: string;
  analystJson: {
    coreGoal?: string;
    assumptions?: string[];
    constraints?: string[];
    missingInformation?: string[];
  };
  verificationJson: {
    verdict?: string;
    confidence?: number;
    disagreementDetected?: boolean;
    resolutionReason?: string;
    toolChecksPassed?: number;
    toolChecksTotal?: number;
    criticIssues?: string[];
  };
  traceJson: Array<{
    seq: number;
    timestamp: string;
    agent: string;
    phase: string;
    message: string;
  }>;
  finalAnswerMarkdown: string;
  confidence: string;
  durationMs: number;
  createdAt: string;
}

const DOMAIN_EXAMPLES = [
  {
    label: 'Competitive DP',
    problem:
      'Given an integer array nums (1 <= n <= 1e5, -1e4 <= nums[i] <= 1e4), find the maximum possible sum of a non-empty contiguous subarray in O(n) time and O(1) space. Include proof of Kadane invariant and handle all-negative arrays.',
  },
  {
    label: 'Calculus & Units',
    problem:
      'A particle moves along a line with position x(t) = 2*t^3 - 9*t^2 + 12*t meters for t >= 0 seconds. Find exact velocity v(t), acceleration a(t), times when particle is momentarily at rest, and verify dimensional units.',
  },
  {
    label: 'Logic & Constraints',
    problem:
      'Explain why an 8x8 chessboard with two opposite corners removed cannot be tiled by 31 dominoes, and formulate the formal parity invariant proof.',
  },
  {
    label: 'Real-World Trade-Offs',
    problem:
      'A multi-region SaaS checkout service experiences 4% p99 latency spikes during peak traffic while database CPU stays under 45%. Analyze candidate root causes, missing telemetry needed, operational risks, and a phased remediation plan.',
  },
];

export const UniversalSolverView: React.FC = () => {
  const { apiFetch, getFreshToken, models } = useAuth();
  const [problem, setProblem] = useState('');
  const [computeBudget, setComputeBudget] = useState<'fast' | 'balanced' | 'deep'>('balanced');
  const [model, setModel] = useState('gemini-4-hydrogen');
  const [running, setRunning] = useState(false);
  const [liveTrace, setLiveTrace] = useState<UniversalRunRow['traceJson']>([]);
  const [activeClass, setActiveClass] = useState<{
    domain: string;
    specialistEngine: string;
    difficulty: string;
  } | null>(null);
  const [activeRun, setActiveRun] = useState<UniversalRunRow | null>(null);
  const [history, setHistory] = useState<UniversalRunRow[]>([]);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    const res = await apiFetch('/api/universal/runs');
    if (res.ok) {
      const data = await res.json();
      const rows = (data.runs || []) as UniversalRunRow[];
      setHistory(rows);
      if (!activeRun && rows.length > 0) {
        setActiveRun(rows[0]);
      }
    }
  }, [apiFetch, activeRun]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const handleSolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!problem.trim() || running) return;
    setRunning(true);
    setErrorMsg(null);
    setLiveTrace([]);
    setActiveClass(null);

    try {
      const token = await getFreshToken();
      const resp = await fetch('/api/universal/solve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          problem,
          computeBudget,
          model,
          stream: true,
        }),
      });

      if (!resp.ok || !resp.body) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || 'Universal solver request failed.');
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trimEnd();
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const payloadStr = line.slice(5).trim();
            if (!payloadStr) continue;
            try {
              const payload = JSON.parse(payloadStr);
              if (currentEvent === 'trace') {
                setLiveTrace((prev) => [...prev, payload]);
              } else if (currentEvent === 'classified') {
                setActiveClass(payload);
              } else if (currentEvent === 'complete' || currentEvent === 'done') {
                if (payload.run) {
                  setActiveRun(payload.run);
                }
              } else if (currentEvent === 'error') {
                setErrorMsg(payload.message || 'Solver error.');
              }
            } catch {
              // skip partial SSE frame
            }
          }
        }
      }
      await loadRuns();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Universal solver failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleExportPdf = async () => {
    if (!activeRun || exportingPdf) return;
    setExportingPdf(true);
    try {
      const res = await apiFetch('/api/pdfs/render', {
        method: 'POST',
        body: JSON.stringify({
          title: `NEXUS Universal Solution — ${activeRun.domain.replace(/_/g, ' ')}`,
          template: 'report',
          markdownContent: `# Problem\n${activeRun.problem}\n\n# Verified Solution\n${activeRun.finalAnswerMarkdown}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to render PDF.');
      const dl = await apiFetch(`/api/pdfs/${data.pdf.id}/download`);
      if (dl.ok) {
        const blob = await dl.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nexus-universal-${activeRun.id}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDeleteRun = async (id: number) => {
    await apiFetch(`/api/universal/runs/${id}`, { method: 'DELETE' });
    if (activeRun?.id === id) setActiveRun(null);
    await loadRuns();
  };

  const displayTrace = running ? liveTrace : activeRun?.traceJson || [];

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <NexusEmblem size="md" active={running} />
            <div>
              <h1 className="font-display text-2xl font-semibold">
                Universal Problem-Solving Engine
              </h1>
              <p className="text-xs text-neutral-500 mt-0.5">
                Auto-routes across 24 domains &amp; 11 specialist engines with deterministic math, dimensional unit, CSP, and differential code verification.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={computeBudget}
              onChange={(e) => setComputeBudget(e.target.value as 'fast' | 'balanced' | 'deep')}
              className="px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]"
            >
              <option value="fast">Compute: Fast</option>
              <option value="balanced">Compute: Balanced</option>
              <option value="deep">Compute: Deep (Dual Solver + Critic)</option>
            </select>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]"
            >
              {models
                .filter((m) => !m.capabilities.imageGen)
                .map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.available}>
                    {m.displayName}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <form
          onSubmit={handleSolve}
          className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
        >
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-neutral-500 mr-1">Benchmarks:</span>
            {DOMAIN_EXAMPLES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => setProblem(ex.problem)}
                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-neutral-700 dark:text-neutral-300 hover:border-teal-500 cursor-pointer whitespace-nowrap"
              >
                {ex.label}
              </button>
            ))}
          </div>

          <textarea
            value={problem}
            onChange={(e) => setProblem(e.target.value)}
            rows={4}
            placeholder="Enter any hard coding algorithm, math proof, physics/chemistry derivation, logic puzzle, or operational trade-off problem..."
            className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-teal-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11px] text-neutral-500">
              <ShieldCheck className="w-4 h-4 text-teal-500" />
              <span>
                Evidence-based resolution only — disagreements resolved via execution/proof checks, never blind voting.
              </span>
            </div>

            <button
              type="submit"
              disabled={running || !problem.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              <span>{running ? 'Orchestrating Specialists...' : 'Solve & Verify'}</span>
            </button>
          </div>
        </form>

        {running && (
          <NexusAiVisualizer
            label="Universal Specialists Orchestrating..."
            sublabel={
              liveTrace[liveTrace.length - 1]?.message ||
              'Classifying domain and dispatching specialist verification...'
            }
          />
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        {(activeClass || activeRun) && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left/Main Solution Panel */}
            <div className="lg:col-span-2 space-y-4">
              {activeRun && (
                <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="px-2 py-0.5 rounded bg-teal-500/15 text-teal-600 dark:text-teal-300">
                          {activeRun.domain.replace(/_/g, ' ')}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                          Engine: {activeRun.specialistEngine}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 tabular-nums">
                          Confidence: {Math.round(Number(activeRun.confidence || 0) * 100)}%
                        </span>
                        <span className="text-neutral-500 tabular-nums">
                          {(activeRun.durationMs / 1000).toFixed(2)}s
                        </span>
                      </div>
                      {activeRun.verificationJson?.resolutionReason && (
                        <p className="text-[11px] text-neutral-500">
                          {activeRun.verificationJson.resolutionReason}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={exportingPdf}
                      onClick={() => void handleExportPdf()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 text-xs font-medium cursor-pointer whitespace-nowrap"
                    >
                      {exportingPdf ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-teal-500" />
                      )}
                      <span>Export PDF</span>
                    </button>
                  </div>

                  <MarkdownRenderer content={activeRun.finalAnswerMarkdown} />
                </div>
              )}

              {displayTrace.length > 0 && (
                <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Cpu className="w-4 h-4 text-teal-500" />
                    <span>Specialist Pipeline Trace ({displayTrace.length})</span>
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {displayTrace.map((t) => (
                      <div
                        key={t.seq}
                        className="text-xs p-2.5 rounded-lg bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3"
                      >
                        <div>
                          <span className="font-semibold text-teal-600 dark:text-teal-400">
                            {t.agent}
                          </span>{' '}
                          <span className="text-[11px] font-mono text-neutral-500">
                            [{t.phase}]
                          </span>
                          <div className="mt-0.5 text-neutral-700 dark:text-neutral-300">
                            {t.message}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-neutral-500 shrink-0 tabular-nums">
                          #{t.seq}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Sidebar: Analyst Constraints & Run History */}
            <div className="space-y-4">
              {activeRun?.analystJson && (
                <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-2.5 text-xs">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Brain className="w-4 h-4 text-teal-500" />
                    <span>Problem Analyst Breakdown</span>
                  </div>
                  {activeRun.analystJson.constraints && activeRun.analystJson.constraints.length > 0 && (
                    <div>
                      <div className="text-[11px] text-neutral-500 font-medium">Constraints</div>
                      <ul className="mt-1 space-y-1 list-disc list-inside text-neutral-600 dark:text-neutral-300">
                        {activeRun.analystJson.constraints.slice(0, 5).map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeRun.analystJson.missingInformation &&
                    activeRun.analystJson.missingInformation.length > 0 && (
                      <div>
                        <div className="text-[11px] text-amber-500 font-medium flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> Missing / Unspecified Info
                        </div>
                        <ul className="mt-1 space-y-1 list-disc list-inside text-neutral-500">
                          {activeRun.analystJson.missingInformation.slice(0, 4).map((m, i) => (
                            <li key={i}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              )}

              <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <FileText className="w-4 h-4 text-teal-500" />
                  <span>Saved Solver Runs ({history.length})</span>
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {history.map((r) => (
                    <div
                      key={r.id}
                      className={`p-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 cursor-pointer ${
                        activeRun?.id === r.id
                          ? 'border-teal-500 bg-teal-500/10'
                          : 'border-neutral-200 dark:border-neutral-800 hover:border-teal-500/50'
                      }`}
                      onClick={() => setActiveRun(r)}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{r.problem}</div>
                        <div className="text-[11px] text-neutral-500 mt-0.5 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                          <span className="truncate">{r.specialistEngine}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteRun(r.id);
                        }}
                        className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                        title="Delete run"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
