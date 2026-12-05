import React, { useState } from 'react';
import { Code2, Loader2, Play, ShieldCheck, Terminal } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MarkdownRenderer } from './MarkdownRenderer';

interface SandboxRunResult {
  logs: string[];
  returnValue: string;
  error: string | null;
  durationMs: number;
}

function runCompiledJsInIsolatedWorker(compiledJs: string): Promise<SandboxRunResult> {
  return new Promise((resolve) => {
    const started = performance.now();
    const workerSource = `
      self.onmessage = function(e) {
        const logs = [];
        const formatArg = (v) => {
          if (typeof v === 'string') return v;
          try { return JSON.stringify(v); } catch { return String(v); }
        };
        const sandboxConsole = {
          log: (...args) => logs.push(args.map(formatArg).join(' ')),
          info: (...args) => logs.push('[info] ' + args.map(formatArg).join(' ')),
          warn: (...args) => logs.push('[warn] ' + args.map(formatArg).join(' ')),
          error: (...args) => logs.push('[error] ' + args.map(formatArg).join(' ')),
        };
        try {
          const module = { exports: {} };
          const exports = module.exports;
          const fn = new Function(
            'module',
            'exports',
            'console',
            'fetch',
            'XMLHttpRequest',
            'WebSocket',
            'importScripts',
            'EventSource',
            'require',
            '"use strict";\\n' + e.data.code
          );
          const ret = fn(module, exports, sandboxConsole, undefined, undefined, undefined, undefined, undefined, undefined);
          let returnValue = '';
          if (ret !== undefined) {
            returnValue = formatArg(ret);
          } else if (module.exports && Object.keys(module.exports).length > 0) {
            returnValue = 'exports: ' + formatArg(module.exports);
          }
          self.postMessage({ logs, returnValue, error: null });
        } catch (err) {
          self.postMessage({
            logs,
            returnValue: '',
            error: err && err.message ? err.message : String(err),
          });
        }
      };
    `;

    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        logs: [],
        returnValue: '',
        error: 'Sandbox execution timed out after 2500ms.',
        durationMs: Math.round(performance.now() - started),
      });
    }, 2500);

    worker.onmessage = (ev) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        logs: ev.data.logs || [],
        returnValue: ev.data.returnValue || '',
        error: ev.data.error || null,
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.onerror = (err) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({
        logs: [],
        returnValue: '',
        error: err.message || 'Sandbox worker error.',
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.postMessage({ code: compiledJs });
  });
}

function extractFirstCodeBlock(markdown: string): string | null {
  const match = markdown.match(/```(?:ts|typescript|js|javascript)?\n([\s\S]*?)```/i);
  return match?.[1]?.trim() || null;
}

export const CodingView: React.FC = () => {
  const { apiFetch, models } = useAuth();
  const [mode, setMode] = useState<'generate' | 'explain' | 'debug' | 'refactor' | 'review' | 'tests'>(
    'generate',
  );
  const [language, setLanguage] = useState('typescript');
  const [model, setModel] = useState('gemini-4-hydrogen');
  const [prompt, setPrompt] = useState('');
  const [code, setCode] = useState('');
  const [result, setResult] = useState('');
  const [diagnostic, setDiagnostic] = useState('');
  const [running, setRunning] = useState(false);
  const [executingSandbox, setExecutingSandbox] = useState(false);
  const [sandboxOutput, setSandboxOutput] = useState<SandboxRunResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const supportsWorkerSandbox = language === 'typescript' || language === 'javascript';

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/coding/assist', {
        method: 'POST',
        body: JSON.stringify({ mode, language, prompt, code, model }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Coding request failed.');
      setResult(data.result || '');
      setDiagnostic(data.staticDiagnostic || '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Coding assistant error.');
    } finally {
      setRunning(false);
    }
  };

  const handleExecuteInSandbox = async (sourceToRun: string) => {
    if (!supportsWorkerSandbox || !sourceToRun.trim() || executingSandbox) return;
    setExecutingSandbox(true);
    setErrorMsg(null);
    setSandboxOutput(null);
    try {
      const res = await apiFetch('/api/coding/bundle', {
        method: 'POST',
        body: JSON.stringify({
          code: sourceToRun,
          language: language === 'typescript' ? 'typescript' : 'javascript',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sandbox compilation failed.');
      const runRes = await runCompiledJsInIsolatedWorker(data.compiledJs);
      setSandboxOutput(runRes);
    } catch (err) {
      setSandboxOutput({
        logs: [],
        returnValue: '',
        error: err instanceof Error ? err.message : 'Sandbox failed.',
        durationMs: 0,
      });
    } finally {
      setExecutingSandbox(false);
    }
  };

  const generatedBlock = result ? extractFirstCodeBlock(result) : null;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">Coding Lab &amp; Isolated Sandbox</h1>
            <p className="text-xs text-neutral-500 mt-1">
              AI code synthesis, debugging, and static checks. TypeScript &amp; JavaScript execute inside an isolated browser Web Worker (network &amp; server access disabled); other languages use AI + static analysis only.
            </p>
          </div>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]"
          >
            {models
              .filter((m) => !m.capabilities.imageGen)
              .map((m) => (
                <option key={m.id} value={m.id} disabled={!m.available}>
                  {m.displayName} {!m.available ? '(Key Required)' : ''}
                </option>
              ))}
          </select>
        </div>

        <form
          onSubmit={handleRun}
          className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#0D0E12]">
              {(['generate', 'explain', 'debug', 'refactor', 'review', 'tests'] as const).map(
                (m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMode(m)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize cursor-pointer ${
                      mode === m
                        ? 'bg-white dark:bg-[#181A20] text-neutral-900 dark:text-white shadow-sm'
                        : 'text-neutral-500'
                    }`}
                  >
                    {m}
                  </button>
                ),
              )}
            </div>

            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
            >
              <option value="typescript">TypeScript (Sandbox Ready)</option>
              <option value="javascript">JavaScript (Sandbox Ready)</option>
              <option value="tsx">React TSX (Static Check)</option>
              <option value="python">Python (AI Only)</option>
              <option value="sql">SQL (AI Only)</option>
              <option value="go">Go (AI Only)</option>
              <option value="rust">Rust (AI Only)</option>
            </select>
          </div>

          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe what to generate, fix, review, or test..."
            className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs focus:outline-none focus:ring-1 focus:ring-teal-500"
          />

          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            rows={8}
            spellCheck={false}
            placeholder="Optional: paste source code here to analyze or execute TypeScript/JavaScript in the isolated Worker sandbox..."
            className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#111318] text-neutral-100 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-teal-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
              <span>
                {supportsWorkerSandbox
                  ? 'Isolated Web Worker sandbox ready (2.5s timeout, network APIs disabled).'
                  : `${language.toUpperCase()} runs AI synthesis/review only; server host execution is disabled.`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {supportsWorkerSandbox && (
                <button
                  type="button"
                  disabled={executingSandbox || !code.trim()}
                  onClick={() => void handleExecuteInSandbox(code)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-teal-500 text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {executingSandbox ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-teal-500" />
                  )}
                  <span>Run Editor in Sandbox</span>
                </button>
              )}

              <button
                type="submit"
                disabled={running || !prompt.trim()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Code2 className="w-4 h-4" />}
                <span>{running ? 'Processing...' : `Run ${mode}`}</span>
              </button>
            </div>
          </div>
        </form>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        {sandboxOutput && (
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-[#111318] text-neutral-100 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold flex items-center gap-1.5 text-teal-400">
                <Terminal className="w-3.5 h-3.5" />
                Isolated Browser Sandbox Output
              </span>
              <span className="font-mono text-[11px] text-neutral-400 tabular-nums">
                {sandboxOutput.durationMs}ms
              </span>
            </div>
            {sandboxOutput.logs.length > 0 && (
              <pre className="text-xs font-mono text-neutral-200 whitespace-pre-wrap">
                {sandboxOutput.logs.join('\n')}
              </pre>
            )}
            {sandboxOutput.returnValue && (
              <div className="text-xs font-mono text-teal-300">
                Return: {sandboxOutput.returnValue}
              </div>
            )}
            {sandboxOutput.error && (
              <div className="text-xs font-mono text-red-400">Error: {sandboxOutput.error}</div>
            )}
            {sandboxOutput.logs.length === 0 && !sandboxOutput.returnValue && !sandboxOutput.error && (
              <div className="text-xs font-mono text-neutral-500">
                Executed cleanly with no console output.
              </div>
            )}
          </div>
        )}

        {diagnostic && (
          <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#14151A] text-xs font-mono flex items-start gap-2">
            <Terminal className="w-4 h-4 text-teal-500 shrink-0 mt-0.5" />
            <span className="whitespace-pre-wrap">{diagnostic}</span>
          </div>
        )}

        {result && (
          <div className="p-6 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4">
            {supportsWorkerSandbox && generatedBlock && (
              <div className="flex items-center justify-end gap-2 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setCode(generatedBlock)}
                  className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Load Snippet into Editor
                </button>
                <button
                  type="button"
                  disabled={executingSandbox}
                  onClick={() => void handleExecuteInSandbox(generatedBlock)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Generated Code in Sandbox</span>
                </button>
              </div>
            )}
            <MarkdownRenderer content={result} />
          </div>
        )}
      </div>
    </div>
  );
};
