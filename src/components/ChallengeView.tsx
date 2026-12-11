import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FileText,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Trophy,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { UploadedFileItem } from '../types';

interface ChallengeSpec {
  id: number;
  agentRunId: number | null;
  title: string;
  problemStatement: string;
  inputFilesJson: number[];
  expectedOutputFormat: string;
  constraints: string;
  evaluationRequirements: string;
  solutionMarkdown: string;
  validationReportJson: {
    verdict?: string;
    confidence?: number;
    checks?: Array<{ requirement: string; satisfied: boolean; evidence: string }>;
  };
  updatedAt: string;
}

export const ChallengeView: React.FC = () => {
  const { apiFetch, getFreshToken } = useAuth();
  const [challenges, setChallenges] = useState<ChallengeSpec[]>([]);
  const [active, setActive] = useState<ChallengeSpec | null>(null);
  const [files, setFiles] = useState<UploadedFileItem[]>([]);

  const [title, setTitle] = useState('');
  const [problemStatement, setProblemStatement] = useState('');
  const [expectedOutputFormat, setExpectedOutputFormat] = useState('');
  const [constraints, setConstraints] = useState('');
  const [evaluationRequirements, setEvaluationRequirements] = useState('');
  const [inputFileIds, setInputFileIds] = useState<number[]>([]);

  const [running, setRunning] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [checklist, setChecklist] = useState<{
    cleanFileCount: number;
    hasNoExcludedJunk: boolean;
    docs: Array<{ name: string; present: boolean }>;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [cRes, fRes, chkRes] = await Promise.all([
      apiFetch('/api/challenges'),
      apiFetch('/api/files'),
      apiFetch('/api/submission/checklist'),
    ]);
    if (cRes.ok) {
      const data = await cRes.json();
      const list = (data.challenges || []) as ChallengeSpec[];
      setChallenges(list);
      setActive((prev) => prev || list[0] || null);
    }
    if (fRes.ok) {
      const fData = await fRes.json();
      setFiles(fData.files || []);
    }
    if (chkRes.ok) {
      const chkData = await chkRes.json();
      setChecklist(chkData);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateAndExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setErrorMsg(null);
    setStatusMsg('Planning multi-agent DAG for challenge...');
    try {
      const createRes = await apiFetch('/api/challenges', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          problemStatement: problemStatement.trim(),
          inputFileIds,
          expectedOutputFormat,
          constraints,
          evaluationRequirements,
        }),
      });
      const createdData = await createRes.json();
      if (!createRes.ok) {
        throw new Error(createdData.error || 'Challenge creation blocked.');
      }

      const challenge: ChallengeSpec = createdData.challenge;
      setActive(challenge);
      setChallenges((prev) => [challenge, ...prev]);

      if (challenge.agentRunId) {
        setStatusMsg('Executing autonomous agents & verification pipeline...');
        const token = await getFreshToken();
        const execRes = await fetch(`/api/orchestrator/runs/${challenge.agentRunId}/execute`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({}),
        });
        if (execRes.body) {
          const reader = execRes.body.getReader();
          while (true) {
            const { done } = await reader.read();
            if (done) break;
          }
        }
        const syncRes = await apiFetch(`/api/challenges/${challenge.id}/sync`, { method: 'POST' });
        if (syncRes.ok) {
          const synced = await syncRes.json();
          setActive(synced.challenge);
          setChallenges((prev) =>
            prev.map((c) => (c.id === synced.challenge.id ? synced.challenge : c)),
          );
        }
      }
      setStatusMsg('Challenge execution & validation complete.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Challenge run failed.');
    } finally {
      setRunning(false);
    }
  };

  const handleDownloadTrace = async () => {
    if (!active?.agentRunId) return;
    const res = await apiFetch(`/api/orchestrator/runs/${active.agentRunId}/trace`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `challenge-${active.id}-trace.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUploadChallengeFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setUploadingFiles(true);
    setErrorMsg(null);
    try {
      const fd = new FormData();
      for (const f of arr.slice(0, 6)) fd.append('files', f);
      const res = await apiFetch('/api/files', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Challenge file upload failed.');
      const newFiles = (data.files || []) as UploadedFileItem[];
      setFiles((prev) => [...newFiles, ...prev]);
      setInputFileIds((prev) => [
        ...prev,
        ...newFiles.map((f) => f.id).filter((id) => !prev.includes(id)),
      ]);
      setStatusMsg(`Uploaded & attached ${newFiles.length} input file(s).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleDownloadCleanSourceZip = async () => {
    const res = await apiFetch('/api/submission/source-zip');
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexus-ai-source-submission.zip';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadTranscript = async (format: 'md' | 'json' = 'md') => {
    const res = await apiFetch(`/api/submission/transcript?format=${format}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-ai-hackathon-transcript.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSolution = () => {
    if (!active?.solutionMarkdown) return;
    const blob = new Blob([active.solutionMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `challenge-${active.id}-solution.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
              <Trophy className="w-5 h-5 text-teal-500" />
              <span>Hackathon Challenge Lab &amp; Submission Packager</span>
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              Ingest structured problem specifications, constraints, input files, and evaluation rules — plan, execute, verify, export traces, and bundle clean source ZIPs.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownloadTranscript('md')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 text-xs font-medium cursor-pointer"
            >
              <FileText className="w-4 h-4 text-teal-500" />
              <span>Export Transcript (.md)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadCleanSourceZip()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 text-xs font-semibold cursor-pointer"
            >
              <FileArchive className="w-4 h-4 text-teal-500" />
              <span>Export Clean Source ZIP</span>
            </button>
          </div>
        </div>

        {checklist && (
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                Submission Readiness ({checklist.cleanFileCount} clean files):
              </span>
              <span className={checklist.hasNoExcludedJunk ? 'text-emerald-500' : 'text-red-500'}>
                {checklist.hasNoExcludedJunk ? 'No secrets/node_modules in ZIP' : 'Excluded paths check warning'}
              </span>
              {checklist.docs.map((d) => (
                <span
                  key={d.name}
                  className={d.present ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'}
                >
                  {d.present ? '✓' : '○'} {d.name}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Challenge Form */}
          <form
            onSubmit={handleCreateAndExecute}
            className="lg:col-span-5 p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3.5"
          >
            <h2 className="font-display text-sm font-semibold">New Challenge Specification</h2>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Challenge Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Supply-Chain Anomaly Audit"
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Problem Statement</label>
              <textarea
                required
                rows={4}
                value={problemStatement}
                onChange={(e) => setProblemStatement(e.target.value)}
                placeholder="Describe the exact problem, goals, and edge cases..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Expected Output Format</label>
              <input
                type="text"
                value={expectedOutputFormat}
                onChange={(e) => setExpectedOutputFormat(e.target.value)}
                placeholder="e.g., Markdown summary + verified JSON block"
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Constraints</label>
              <input
                type="text"
                value={constraints}
                onChange={(e) => setConstraints(e.target.value)}
                placeholder="e.g., Do not fabricate data; verify code syntax with esbuild"
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-500 mb-1">Evaluation Requirements</label>
              <input
                type="text"
                value={evaluationRequirements}
                onChange={(e) => setEvaluationRequirements(e.target.value)}
                placeholder="e.g., 100% citation/evidence grounding for every metric"
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs text-neutral-500">
                  Input Files (PDF, CSV, XLSX, JSON, ZIP, Code)
                </label>
                <label className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-600 dark:text-teal-400 cursor-pointer">
                  <Upload className="w-3 h-3" />
                  <span>{uploadingFiles ? 'Uploading...' : 'Upload Problem Files'}</span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.pptx,.json,.zip,.ts,.tsx,.js,.py,.sql"
                    onChange={(e) => {
                      if (e.target.files?.length) void handleUploadChallengeFiles(e.target.files);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>
              {files.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {files.slice(0, 10).map((f) => {
                    const selected = inputFileIds.includes(f.id);
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() =>
                          setInputFileIds((prev) =>
                            selected ? prev.filter((id) => id !== f.id) : [...prev, f.id],
                          )
                        }
                        className={`px-2 py-1 rounded border text-[11px] cursor-pointer ${
                          selected
                            ? 'border-teal-500 bg-teal-500/15 text-teal-500'
                            : 'border-neutral-200 dark:border-neutral-800 text-neutral-500'
                        }`}
                      >
                        #{f.id} {f.originalName}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <button
              type="submit"
              disabled={running}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{running ? 'Running Challenge Pipeline...' : 'Execute & Validate Challenge'}</span>
            </button>
            {statusMsg && <div className="text-xs text-teal-500">{statusMsg}</div>}
            {errorMsg && <div className="text-xs text-red-500">{errorMsg}</div>}
          </form>

          {/* Saved Challenges & Output */}
          <div className="lg:col-span-7 space-y-4">
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-2">
              <div className="text-xs font-semibold text-neutral-500 uppercase tracking-wider">
                Recorded Challenges ({challenges.length})
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {challenges.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => setActive(c)}
                    className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer ${
                      active?.id === c.id
                        ? 'border-teal-500 bg-teal-500/10'
                        : 'border-neutral-200 dark:border-neutral-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{c.title}</div>
                      <div className="text-[11px] text-neutral-500 truncate">{c.problemStatement}</div>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await apiFetch(`/api/challenges/${c.id}`, { method: 'DELETE' });
                        setChallenges((prev) => prev.filter((item) => item.id !== c.id));
                        if (active?.id === c.id) setActive(null);
                      }}
                      className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {active && (
              <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-3">
                  <div>
                    <h3 className="font-display text-base font-semibold">{active.title}</h3>
                    <div className="text-xs text-neutral-500">
                      Run #{active.agentRunId ?? 'unlinked'} · Validation:{' '}
                      <span className="font-semibold uppercase text-teal-500">
                        {active.validationReportJson?.verdict || 'Pending'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch(`/api/challenges/${active.id}/sync`, {
                          method: 'POST',
                        });
                        if (res.ok) {
                          const data = await res.json();
                          setActive(data.challenge);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Sync Run</span>
                    </button>
                    {active.solutionMarkdown && (
                      <button
                        type="button"
                        onClick={handleDownloadSolution}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Solution .md</span>
                      </button>
                    )}
                    {active.agentRunId && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadTrace()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Trace JSON</span>
                      </button>
                    )}
                  </div>
                </div>

                {active.validationReportJson?.checks && (
                  <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] space-y-1.5 text-xs">
                    <div className="font-semibold flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-teal-500" />
                      <span>Validation Report</span>
                    </div>
                    {active.validationReportJson.checks.map((chk, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                            chk.satisfied ? 'text-emerald-500' : 'text-amber-500'
                          }`}
                        />
                        <span>
                          <strong>{chk.requirement}:</strong> {chk.evidence}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {active.solutionMarkdown ? (
                  <MarkdownRenderer content={active.solutionMarkdown} />
                ) : (
                  <div className="text-xs text-neutral-500 py-6 text-center">
                    No solution output synced yet. Execute the challenge or open it in Agent Orchestrator to approve HITL steps.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
