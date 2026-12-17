import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Code2,
  Download,
  FileCode2,
  Gamepad2,
  History,
  Laptop,
  LayoutDashboard,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  Redo2,
  Rocket,
  RotateCcw,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Tablet,
  Terminal,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { BuilderProjectItem } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';

type BuilderPreset = 'auto' | 'saas' | 'ecommerce' | 'game2d' | 'threejs' | 'landing';

interface ConsoleEntry {
  level: string;
  message: string;
  timestamp: string;
}

interface QualityAudit {
  fileCount: number;
  bundleBytes: number;
  warnings: string[];
  passedChecks: string[];
  repairAttempts: number;
  architecturePreset: string;
  modelUsed: string;
}

const PRESET_OPTIONS: Array<{
  id: BuilderPreset;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  starterPrompt: string;
}> = [
  {
    id: 'auto',
    label: 'Auto',
    icon: Sparkles,
    starterPrompt:
      'Build a polished SaaS sprint & engineering telemetry command center with sidebar navigation, sprint velocity chart, issue filter board, and slide-over task drawer.',
  },
  {
    id: 'saas',
    label: 'SaaS',
    icon: LayoutDashboard,
    starterPrompt:
      'Build a financial operations SaaS dashboard with collapsible sidebar, KPI cards with tabular-nums, interactive Recharts revenue chart, sortable ledger table, and create-invoice modal.',
  },
  {
    id: 'ecommerce',
    label: 'E-Commerce',
    icon: ShoppingBag,
    starterPrompt:
      'Build an editorial audio gear storefront with category filters, variant finish selectors, quick-view modal, persistent cart drawer with live totals, and validated checkout flow.',
  },
  {
    id: 'game2d',
    label: '2D Game',
    icon: Gamepad2,
    starterPrompt:
      'Build an interactive 60fps HTML5 Canvas Neon Brick & Vector Defender arcade game with Start/Pause/Game Over screens, keyboard + pointer paddle/turret control, particle bursts, combo multiplier, and localStorage high score.',
  },
  {
    id: 'threejs',
    label: '3D Three.js',
    icon: Box,
    starterPrompt:
      'Build an interactive 3D Three.js orbital kinetic sculpture & telemetry planetarium with OrbitControls, RoomEnvironment lighting, composite animated planetary rings, camera presets, and a collapsible bottom HUD dock.',
  },
  {
    id: 'landing',
    label: 'Landing',
    icon: Laptop,
    starterPrompt:
      'Build an editorial developer infrastructure platform showcase with asymmetric hero, interactive pricing/latency estimator widget, responsive nav drawer, and API playground.',
  },
];

const MODEL_CHOICES = [
  { id: 'gemini-4-hydrogen', label: 'Fast · Gemini 4 Hydrogen' },
  { id: 'gemini-3.5-flash-lite', label: 'Ultra-Fast · Flash Lite' },
  { id: 'gemini-4-neon', label: 'Pro · Gemini 4 Neon (Billing)' },
  { id: 'gemini-4-carbon', label: 'Deep · Gemini 4 Carbon (Billing)' },
];

export const AppBuilderView: React.FC<{ initialPreset?: BuilderPreset }> = ({
  initialPreset,
}) => {
  const { apiFetch } = useAuth();
  const [projects, setProjects] = useState<BuilderProjectItem[]>([]);
  const [active, setActive] = useState<BuilderProjectItem | null>(null);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [qualityAudit, setQualityAudit] = useState<QualityAudit | null>(null);

  const [prompt, setPrompt] = useState('');
  const [preset, setPreset] = useState<BuilderPreset>(initialPreset || 'auto');

  useEffect(() => {
    if (initialPreset) setPreset(initialPreset);
  }, [initialPreset]);
  const [modelId, setModelId] = useState<string>('gemini-4-hydrogen');
  const [building, setBuilding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rightTab, setRightTab] = useState<'preview' | 'code' | 'plan' | 'console' | 'checkpoints'>('preview');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [fullscreenPreview, setFullscreenPreview] = useState(false);
  const [deployModalOpen, setDeployModalOpen] = useState(false);

  const [historyStack, setHistoryStack] = useState<Array<Record<string, string>>>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [newFileName, setNewFileName] = useState('');
  const [creatingFile, setCreatingFile] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (!ev.data) return;
      if (ev.data.type === 'nexus-builder-runtime-error') {
        setRuntimeError(String(ev.data.message || 'Unknown preview runtime error'));
      } else if (ev.data.type === 'nexus-builder-console') {
        setConsoleLogs((prev) =>
          [
            ...prev,
            {
              level: String(ev.data.level || 'log'),
              message: String(ev.data.message || ''),
              timestamp: String(ev.data.timestamp || new Date().toISOString()),
            },
          ].slice(-120),
        );
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const commitFilesUpdate = (nextFiles: Record<string, string>) => {
    setFiles(nextFiles);
    setHistoryStack((prev) => {
      const sliced = prev.slice(0, historyIdx + 1);
      return [...sliced, nextFiles].slice(-25);
    });
    setHistoryIdx((prev) => Math.min(24, prev + 1));
  };

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx >= 0 && historyIdx < historyStack.length - 1;

  const handleUndo = () => {
    if (!canUndo) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setFiles(historyStack[nextIdx]);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setFiles(historyStack[nextIdx]);
  };

  const loadProjects = useCallback(async () => {
    const res = await apiFetch('/api/builder');
    if (res.ok) {
      const data = await res.json();
      setProjects(data.projects || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const selectProject = async (proj: BuilderProjectItem) => {
    setActive(proj);
    setRuntimeError(null);
    setConsoleLogs([]);
    const f = proj.filesJson || {};
    setFiles(f);
    setHistoryStack([f]);
    setHistoryIdx(0);
    const keys = Object.keys(f);
    setSelectedFile(f['src/App.tsx'] ? 'src/App.tsx' : keys[0] || '');
    const res = await apiFetch(`/api/builder/${proj.id}/compile`, {
      method: 'POST',
      body: JSON.stringify({ files: f }),
    });
    if (res.ok) {
      const data = await res.json();
      setPreviewHtml(data.previewHtml || '');
      setWarnings(data.warnings || []);
      setQualityAudit(data.qualityAudit || null);
    }
  };

  const runPromptIteration = async (instructionText: string) => {
    if (!instructionText.trim() || building) return;
    setBuilding(true);
    setErrorMsg(null);
    setRuntimeError(null);
    setConsoleLogs([]);
    try {
      const res = await apiFetch('/api/builder/generate', {
        method: 'POST',
        body: JSON.stringify({
          prompt: instructionText.trim(),
          existingProjectId: active?.id,
          preset,
          model: modelId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'App generation failed.');
      const proj = data.project as BuilderProjectItem;
      const nextFiles = proj.filesJson || {};
      setActive(proj);
      setFiles(nextFiles);
      setHistoryStack([nextFiles]);
      setHistoryIdx(0);
      const keys = Object.keys(nextFiles);
      setSelectedFile(nextFiles?.['src/App.tsx'] ? 'src/App.tsx' : keys[0] || '');
      setPreviewHtml(data.previewHtml || '');
      setWarnings(data.warnings || []);
      setQualityAudit(data.qualityAudit || null);
      setPrompt('');
      setRightTab('preview');
      await loadProjects();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'App builder error.');
    } finally {
      setBuilding(false);
    }
  };

  const handleGenerateOrIterate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runPromptIteration(prompt);
  };

  const handleRecompile = async () => {
    if (!active || building) return;
    setBuilding(true);
    setErrorMsg(null);
    setConsoleLogs([]);
    try {
      const res = await apiFetch(`/api/builder/${active.id}/compile`, {
        method: 'POST',
        body: JSON.stringify({ files }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Compilation failed.');
      setActive(data.project);
      setPreviewHtml(data.previewHtml || '');
      setWarnings(data.warnings || []);
      setQualityAudit(data.qualityAudit || null);
      await loadProjects();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Compile error.');
    } finally {
      setBuilding(false);
    }
  };

  const handleRollback = async (checkpointId: string) => {
    if (!active) return;
    const res = await apiFetch(`/api/builder/${active.id}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ checkpointId }),
    });
    if (res.ok) {
      const data = await res.json();
      setActive(data.project);
      setFiles(data.project.filesJson || {});
      setPreviewHtml(data.previewHtml || '');
      setConsoleLogs([]);
      await loadProjects();
    }
  };

  const handleDownloadZip = async () => {
    if (!active) return;
    const res = await apiFetch(`/api/builder/${active.id}/download`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexus-ai-app-${active.id}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const previewWidthClass =
    viewport === 'mobile'
      ? 'w-[390px] max-w-full'
      : viewport === 'tablet'
        ? 'w-[768px] max-w-full'
        : 'w-full';

  const activePresetObj = PRESET_OPTIONS.find((p) => p.id === preset) || PRESET_OPTIONS[0];

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Top Builder Bar */}
      <div className="px-4 sm:px-6 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111216] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="font-display text-base font-semibold whitespace-nowrap shrink-0">
            Autonomous App Builder
          </h1>
          <select
            value={active?.id ?? ''}
            onChange={(e) => {
              const id = Number(e.target.value);
              const found = projects.find((p) => p.id === id);
              if (found) void selectProject(found);
              else {
                setActive(null);
                setFiles({});
                setPreviewHtml('');
                setQualityAudit(null);
              }
            }}
            aria-label="Select builder workspace"
            className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#181A20] max-w-[200px]"
          >
            <option value="">+ New Application</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
            aria-label="Select builder architect model"
            className="px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#181A20]"
          >
            {MODEL_CHOICES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        {active && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRecompile}
              disabled={building}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Save & Compile</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export ZIP</span>
            </button>
            <button
              type="button"
              onClick={() => setDeployModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>Deploy</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await apiFetch(`/api/builder/${active.id}`, { method: 'DELETE' });
                setActive(null);
                setFiles({});
                setPreviewHtml('');
                setQualityAudit(null);
                await loadProjects();
              }}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 cursor-pointer"
              title="Delete app project"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Architecture Preset Selector + Prompt Bar */}
      <div className="px-4 sm:px-6 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#14151A] space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-neutral-500 mr-1 whitespace-nowrap">Architecture:</span>
          {PRESET_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const selected = preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreset(opt.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selected
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D0E12] text-neutral-600 dark:text-neutral-300 hover:border-teal-500/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleGenerateOrIterate} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              active
                ? `Instruct NEXUS AI to extend "${active.name}" (e.g. add analytics chart, keyboard shortcuts, cart validation)...`
                : `Describe an advanced ${activePresetObj.label} web app, 2D Canvas game, or 3D Three.js scene...`
            }
            className="flex-1 min-w-[260px] px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D0E12] text-xs focus:outline-none focus:ring-1 focus:ring-teal-500"
          />
          {!active && (
            <button
              type="button"
              onClick={() => setPrompt(activePresetObj.starterPrompt)}
              className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-600 dark:text-neutral-300 hover:border-teal-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              Load {activePresetObj.label} Starter
            </button>
          )}
          <button
            type="submit"
            disabled={building || !prompt.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            {building ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Code2 className="w-3.5 h-3.5" />}
            <span>{building ? 'Planning & Building...' : active ? 'Update App' : 'Build App'}</span>
          </button>
        </form>

        {active && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-neutral-500 mr-1">Refinements:</span>
            {[
              {
                label: 'Refine Design System',
                text: 'Upgrade visual polish with crisp spacing, refined typography contrast, keyboard focus rings, and zero overlapping elements.',
              },
              {
                label: 'Add Charts / Telemetry',
                text: 'Add an interactive Recharts visualization component wired to live application state.',
              },
              {
                label: 'Add Auth & Settings Modal',
                text: 'Add a polished Sign In / Workspace Preferences modal with form validation and persistence.',
              },
              {
                label: 'Audit Responsiveness',
                text: 'Ensure mobile (390px), tablet (768px), and desktop layouts render cleanly without horizontal overflow.',
              },
            ].map((q) => (
              <button
                key={q.label}
                type="button"
                disabled={building}
                onClick={() => setPrompt(q.text)}
                className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D0E12] text-neutral-600 dark:text-neutral-300 hover:border-teal-500/60 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                {q.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="mx-4 mt-3 p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
          {errorMsg}
        </div>
      )}
      {runtimeError && (
        <div className="mx-4 mt-3 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
          <span>Preview runtime error captured: {runtimeError}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={building}
              onClick={() =>
                void runPromptIteration(`Fix this runtime error in the application: ${runtimeError}`)
              }
              className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-semibold cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Auto-Fix Error
            </button>
            <button
              type="button"
              onClick={() => setRuntimeError(null)}
              className="p-1 cursor-pointer"
              aria-label="Dismiss runtime error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Split IDE */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        {!fullscreenPreview && (
          <div className="lg:col-span-3 border-r border-neutral-200 dark:border-neutral-800 flex flex-col min-h-0 bg-white dark:bg-[#111216]">
            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 text-xs font-semibold flex items-center justify-between gap-2">
              <span>Workspace Files ({Object.keys(files).length})</span>
              <div className="flex items-center gap-2">
                {active && (
                  <button
                    type="button"
                    onClick={() => setCreatingFile((c) => !c)}
                    className="p-1 rounded text-neutral-500 hover:text-teal-500 cursor-pointer"
                    title="New file"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
                {active && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] ${
                      active.lastBuildStatus === 'passed' ? 'text-emerald-500' : 'text-amber-500'
                    }`}
                  >
                    {active.lastBuildStatus === 'passed' ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <XCircle className="w-3 h-3" />
                    )}
                    <span>{active.lastBuildStatus}</span>
                  </span>
                )}
              </div>
            </div>

            {creatingFile && (
              <div className="p-2 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-1">
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="src/components/Widget.tsx"
                  className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-transparent"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = newFileName.trim().replace(/^\/+/, '');
                    if (!clean) return;
                    const next = {
                      ...files,
                      [clean]:
                        clean.endsWith('.tsx') || clean.endsWith('.jsx')
                          ? `import React from 'react';\n\nexport const Component: React.FC = () => {\n  return <div>New Component</div>;\n};\n\nexport default Component;\n`
                          : '',
                    };
                    commitFilesUpdate(next);
                    setSelectedFile(clean);
                    setNewFileName('');
                    setCreatingFile(false);
                    setRightTab('code');
                  }}
                  className="px-2 py-1 text-[11px] rounded bg-teal-600 text-white cursor-pointer"
                >
                  Add
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {Object.keys(files).length === 0 ? (
                <div className="p-4 text-xs text-neutral-500 space-y-2">
                  <p>Multi-file architecture workspace ready.</p>
                  <p className="text-[11px] text-neutral-400">
                    Supports React 19, Tailwind CSS, Lucide Icons, Recharts data charts, HTML5 2D Canvas games, and full Three.js 3D WebGL scenes.
                  </p>
                </div>
              ) : (
                Object.keys(files)
                  .sort()
                  .map((fname) => (
                    <div
                      key={fname}
                      className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono ${
                        selectedFile === fname
                          ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                          : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFile(fname);
                          setRightTab('code');
                        }}
                        className="flex items-center gap-2 text-left truncate flex-1 cursor-pointer"
                      >
                        <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{fname}</span>
                      </button>
                      {fname !== 'src/App.tsx' && fname !== 'package.json' && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = { ...files };
                            delete next[fname];
                            commitFilesUpdate(next);
                            if (selectedFile === fname) {
                              setSelectedFile(next['src/App.tsx'] ? 'src/App.tsx' : Object.keys(next)[0] || '');
                            }
                          }}
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-neutral-400 hover:text-red-500 cursor-pointer"
                          title={`Delete ${fname}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))
              )}
            </div>

            {(active?.lastBuildLogs || qualityAudit) && (
              <div className="p-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] max-h-48 overflow-y-auto space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold text-neutral-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Terminal className="w-3 h-3" />
                    <span>Build & Quality Audit</span>
                  </span>
                  {qualityAudit && (
                    <span className="font-mono text-[10px] text-teal-600 dark:text-teal-400">
                      {qualityAudit.fileCount} files
                    </span>
                  )}
                </div>
                {qualityAudit?.passedChecks.map((chk, idx) => (
                  <div key={idx} className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>{chk}</span>
                  </div>
                ))}
                {active?.lastBuildLogs && (
                  <pre className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400 whitespace-pre-wrap">
                    {active.lastBuildLogs}
                  </pre>
                )}
                {warnings.map((w, i) => (
                  <div key={i} className="text-[11px] text-amber-500">
                    {w}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Right Workspace */}
        <div
          className={`${
            fullscreenPreview ? 'lg:col-span-12' : 'lg:col-span-9'
          } flex flex-col min-h-0 bg-neutral-100 dark:bg-[#0D0E12]`}
        >
          <div className="px-4 py-2 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#0D0E12]">
              {(['preview', 'code', 'plan', 'console', 'checkpoints'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setRightTab(t)}
                  className={`px-3 py-1 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap shrink-0 ${
                    rightTab === t
                      ? 'bg-white dark:bg-[#181A20] text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500'
                  }`}
                >
                  {t === 'console' ? `Console (${consoleLogs.length})` : t}
                </button>
              ))}
            </div>

            {rightTab === 'preview' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setViewport('desktop')}
                  className={`p-1.5 rounded cursor-pointer ${
                    viewport === 'desktop' ? 'bg-teal-500/20 text-teal-500' : 'text-neutral-500'
                  }`}
                  title="Desktop viewport"
                >
                  <Laptop className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport('tablet')}
                  className={`p-1.5 rounded cursor-pointer ${
                    viewport === 'tablet' ? 'bg-teal-500/20 text-teal-500' : 'text-neutral-500'
                  }`}
                  title="Tablet viewport"
                >
                  <Tablet className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewport('mobile')}
                  className={`p-1.5 rounded cursor-pointer ${
                    viewport === 'mobile' ? 'bg-teal-500/20 text-teal-500' : 'text-neutral-500'
                  }`}
                  title="Mobile viewport"
                >
                  <Smartphone className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreenPreview((f) => !f)}
                  className="p-1.5 rounded text-neutral-500 hover:text-teal-500 cursor-pointer ml-1"
                  title={fullscreenPreview ? 'Exit full width preview' : 'Expand full width preview'}
                >
                  {fullscreenPreview ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-auto p-4 flex justify-center">
            {rightTab === 'preview' &&
              (previewHtml ? (
                <div
                  className={`h-full min-h-[500px] rounded-xl overflow-hidden border border-neutral-300 dark:border-neutral-800 bg-white shadow-sm transition-all ${previewWidthClass}`}
                >
                  <iframe
                    title="Sandboxed App Preview"
                    sandbox="allow-scripts"
                    srcDoc={previewHtml}
                    className="w-full h-full border-0"
                  />
                </div>
              ) : (
                <div className="m-auto text-center max-w-md text-xs text-neutral-500 space-y-2">
                  <Code2 className="w-8 h-8 mx-auto text-neutral-400" />
                  <p>
                    Choose an architecture preset above and enter an application prompt to synthesize a multi-file React + TypeScript + Tailwind application, 2D game, or 3D Three.js scene compiled in an isolated esbuild sandbox.
                  </p>
                </div>
              ))}

            {rightTab === 'code' && (
              <div className="w-full h-full flex flex-col">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-mono text-neutral-500">
                    {selectedFile || 'Select a file from the explorer'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!canUndo}
                      onClick={handleUndo}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 cursor-pointer"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Undo</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canRedo}
                      onClick={handleRedo}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 cursor-pointer"
                    >
                      <Redo2 className="w-3 h-3" />
                      <span>Redo</span>
                    </button>
                  </div>
                </div>
                <textarea
                  value={files[selectedFile] ?? ''}
                  onChange={(e) =>
                    selectedFile &&
                    commitFilesUpdate({ ...files, [selectedFile]: e.target.value })
                  }
                  spellCheck={false}
                  className="flex-1 w-full p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#111318] text-neutral-100 font-mono text-xs leading-relaxed focus:outline-none"
                />
              </div>
            )}

            {rightTab === 'plan' && (
              <div className="w-full max-w-3xl p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] h-fit">
                <h2 className="font-display text-base font-semibold mb-3">Architecture Plan</h2>
                {active?.planMarkdown ? (
                  <MarkdownRenderer content={active.planMarkdown} />
                ) : (
                  <p className="text-xs text-neutral-500">No architecture plan recorded yet.</p>
                )}
              </div>
            )}

            {rightTab === 'console' && (
              <div className="w-full max-w-4xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-[#111318] text-neutral-100 p-4 font-mono text-xs h-fit min-h-[260px] space-y-2">
                <div className="flex items-center justify-between border-b border-neutral-800 pb-2">
                  <span className="text-neutral-400">Preview Console Output</span>
                  <button
                    type="button"
                    onClick={() => setConsoleLogs([])}
                    className="text-[11px] text-neutral-400 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                {consoleLogs.length === 0 ? (
                  <div className="text-neutral-500 py-6 text-center">
                    No console logs or runtime errors captured from preview yet.
                  </div>
                ) : (
                  consoleLogs.map((entry, idx) => (
                    <div
                      key={idx}
                      className={`px-2 py-1 rounded ${
                        entry.level === 'error'
                          ? 'bg-red-500/15 text-red-300'
                          : entry.level === 'warn'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'text-neutral-300'
                      }`}
                    >
                      <span className="text-neutral-500 mr-2">[{entry.level}]</span>
                      <span className="whitespace-pre-wrap">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            )}

            {rightTab === 'checkpoints' && (
              <div className="w-full max-w-2xl space-y-3 h-fit">
                {(active?.checkpointsJson || []).map((cp) => (
                  <div
                    key={cp.id}
                    className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex items-center justify-between gap-4"
                  >
                    <div>
                      <div className="text-xs font-semibold flex items-center gap-2">
                        <History className="w-3.5 h-3.5 text-teal-500" />
                        <span>{cp.label}</span>
                      </div>
                      <div className="text-[11px] text-neutral-500 mt-1 tabular-nums">
                        {new Date(cp.createdAt).toLocaleString()} · Build: {cp.buildStatus}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRollback(cp.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {deployModalOpen && active && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold">Export & Hosting Deployment</h3>
              <button
                type="button"
                onClick={() => setDeployModalOpen(false)}
                className="text-neutral-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              External cloud deployments require authorized hosting credentials (such as Vercel, Cloud Run, or Netlify tokens). Review the generated code first, then download the complete Vite/React ZIP package to deploy to your hosting provider.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeployModalOpen(false)}
                className="px-3 py-2 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeployModalOpen(false);
                  void handleDownloadZip();
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 hover:bg-teal-500 text-white cursor-pointer"
              >
                Download Deployable ZIP
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
