import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  Check,
  Code2,
  Copy,
  Download,
  Expand,
  Loader2,
  Minimize2,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface StructuredPrompt {
  id?: number;
  title: string;
  category: string;
  objective: string;
  role: string;
  context: string;
  requirements: string;
  constraints: string;
  expectedOutput: string;
  verificationInstructions: string;
}

const CATEGORIES = [
  'Website Generation',
  'Application Development',
  'Coding & Algorithms',
  'Research & Evidence Synthesis',
  'Data & Statistical Analysis',
  'Image Generation',
  'Video Production',
  'Business & Operations Workflows',
  'Education & Study Design',
  'Scientific Reasoning',
  'AI Agent Systems',
  'Complex Reasoning & Logic',
];

export const PromptStudioView: React.FC = () => {
  const { apiFetch, models } = useAuth();
  const [goal, setGoal] = useState('');
  const [category, setCategory] = useState(CATEGORIES[1]);
  const [targetModel, setTargetModel] = useState('gemini-4-hydrogen');

  const [promptData, setPromptData] = useState<StructuredPrompt | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [loading, setLoading] = useState(false);
  const [transforming, setTransforming] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savedList, setSavedList] = useState<StructuredPrompt[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSaved = useCallback(async () => {
    const res = await apiFetch('/api/prompts');
    if (res.ok) {
      const data = await res.json();
      setSavedList(data.prompts || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const buildPlainPrompt = (p: StructuredPrompt): string =>
    [
      `# ${p.title}`,
      `Category: ${p.category}`,
      '',
      `## Objective\n${p.objective}`,
      `## Role\n${p.role}`,
      p.context ? `## Context\n${p.context}` : '',
      `## Requirements\n${p.requirements}`,
      p.constraints ? `## Constraints\n${p.constraints}` : '',
      `## Expected Output Format\n${p.expectedOutput}`,
      `## Verification Instructions\n${p.verificationInstructions}`,
    ]
      .filter(Boolean)
      .join('\n\n');

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim() || loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/prompts/generate', {
        method: 'POST',
        body: JSON.stringify({ goal, category, targetModel }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Prompt generation failed.');
      setPromptData(data.prompt);
      setShowJson(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Prompt engineering failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleTransform = async (action: 'improve' | 'shorten' | 'expand') => {
    if (!promptData || transforming) return;
    setTransforming(action);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/prompts/transform', {
        method: 'POST',
        body: JSON.stringify({ action, prompt: promptData }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transform failed.');
      setPromptData(data.prompt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transform failed.');
    } finally {
      setTransforming(null);
    }
  };

  const handleSave = async () => {
    if (!promptData || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/prompts/save', {
        method: 'POST',
        body: JSON.stringify(promptData),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed.');
      await loadSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save prompt.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async () => {
    if (!promptData) return;
    const content = showJson
      ? JSON.stringify(promptData, null, 2)
      : buildPlainPrompt(promptData);
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleExportTxt = () => {
    if (!promptData) return;
    const blob = new Blob([buildPlainPrompt(promptData)], {
      type: 'text/plain; charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${promptData.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 45)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteSaved = async (id: number) => {
    await apiFetch(`/api/prompts/${id}`, { method: 'DELETE' });
    await loadSaved();
  };

  const updateField = (key: keyof StructuredPrompt, value: string) => {
    setPromptData((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold">Prompt Engineering Studio</h1>
          <p className="text-xs text-neutral-500 mt-1">
            Generate structured 8-section prompts with explicit constraints, output schemas, and verification instructions across 12 domains.
          </p>
        </div>

        <form
          onSubmit={handleGenerate}
          className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-neutral-500 mb-1">Domain Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-neutral-500 mb-1">Generator Model</label>
              <select
                value={targetModel}
                onChange={(e) => setTargetModel(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              >
                {models
                  .filter((m) => !m.capabilities.imageGen)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <textarea
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            rows={3}
            placeholder="Describe the prompt you want to architect (e.g., 'An autonomous competitive programming reviewer that demands invariant proofs and adversarial fuzz cases')..."
            className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs focus:outline-none focus:ring-1 focus:ring-teal-500"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading || !goal.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              <span>{loading ? 'Engineering Prompt...' : 'Generate Structured Prompt'}</span>
            </button>
          </div>
        </form>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            {promptData ? (
              <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                  <input
                    type="text"
                    value={promptData.title}
                    onChange={(e) => updateField('title', e.target.value)}
                    className="font-display text-base font-semibold bg-transparent outline-none flex-1 min-w-[200px]"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      disabled={Boolean(transforming)}
                      onClick={() => void handleTransform('improve')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3 text-teal-500" />
                      <span>{transforming === 'improve' ? '...' : 'Improve'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(transforming)}
                      onClick={() => void handleTransform('shorten')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 cursor-pointer"
                    >
                      <Minimize2 className="w-3 h-3" />
                      <span>{transforming === 'shorten' ? '...' : 'Shorten'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(transforming)}
                      onClick={() => void handleTransform('expand')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 cursor-pointer"
                    >
                      <Expand className="w-3 h-3" />
                      <span>{transforming === 'expand' ? '...' : 'Expand'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowJson((s) => !s)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                        showJson
                          ? 'border-teal-500 text-teal-500'
                          : 'border-neutral-200 dark:border-neutral-800'
                      }`}
                    >
                      <Code2 className="w-3 h-3" />
                      <span>JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 cursor-pointer"
                    >
                      {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      <span>{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportTxt}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>.txt</span>
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-medium cursor-pointer"
                    >
                      <Bookmark className="w-3 h-3" />
                      <span>{saving ? 'Saving...' : 'Save'}</span>
                    </button>
                  </div>
                </div>

                {showJson ? (
                  <pre className="p-4 rounded-xl bg-[#111318] text-neutral-100 font-mono text-xs overflow-x-auto leading-relaxed">
                    {JSON.stringify(promptData, null, 2)}
                  </pre>
                ) : (
                  <div className="space-y-3 text-xs">
                    {(
                      [
                        ['objective', 'Objective'],
                        ['role', 'Role'],
                        ['context', 'Context'],
                        ['requirements', 'Requirements'],
                        ['constraints', 'Constraints'],
                        ['expectedOutput', 'Expected Output Format'],
                        ['verificationInstructions', 'Verification Instructions'],
                      ] as const
                    ).map(([fieldKey, label]) => (
                      <div key={fieldKey}>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                          {label}
                        </label>
                        <textarea
                          value={String(promptData[fieldKey] || '')}
                          onChange={(e) => updateField(fieldKey, e.target.value)}
                          rows={fieldKey === 'requirements' || fieldKey === 'constraints' ? 3 : 2}
                          className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] leading-relaxed focus:outline-none focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-10 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 text-center text-xs text-neutral-500">
                Enter a goal above to synthesize a complete 8-field verified prompt, or load one from your saved library.
              </div>
            )}
          </div>

          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
            <div className="text-xs font-semibold flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-teal-500" />
              <span>Saved Prompt Library ({savedList.length})</span>
            </div>
            {savedList.length === 0 ? (
              <div className="text-xs text-neutral-500 py-6 text-center">
                No saved prompts yet.
              </div>
            ) : (
              <div className="space-y-2 max-h-[480px] overflow-y-auto">
                {savedList.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setPromptData(item)}
                    className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-teal-500 cursor-pointer flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{item.title}</div>
                      <div className="text-[11px] text-neutral-500 truncate mt-0.5">
                        {item.category}
                      </div>
                    </div>
                    {item.id && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteSaved(item.id!);
                        }}
                        className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                        title="Delete saved prompt"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
