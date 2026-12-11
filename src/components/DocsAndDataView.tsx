import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Pencil,
  Play,
  RefreshCw,
  ScanText,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import type { UploadedFileItem } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';

// Isolated browser Web Worker sandbox for safe client-side dataset computation (zero host access, 3s timeout)
function runInIsolatedWorker(
  rows: Record<string, string | number>[],
  transformFnCode: string,
): Promise<{ result: unknown; error?: string }> {
  return new Promise((resolve) => {
    const workerScript = `
      self.onmessage = function(e) {
        try {
          const rows = e.data.rows;
          const fn = new Function('rows', e.data.code);
          const out = fn(rows);
          self.postMessage({ result: out });
        } catch (err) {
          self.postMessage({ error: err && err.message ? err.message : String(err) });
        }
      };
    `;
    const blob = new Blob([workerScript], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    const timer = setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({ result: null, error: 'Sandbox execution timed out after 3000ms.' });
    }, 3000);

    worker.onmessage = (ev) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(ev.data);
    };
    worker.onerror = (err) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve({ result: null, error: err.message || 'Worker execution failed.' });
    };
    worker.postMessage({ rows, code: transformFnCode });
  });
}

const DOC_ACTIONS: Array<{
  id:
    | 'summarize'
    | 'explain_chapters'
    | 'extract_tables'
    | 'generate_mcqs'
    | 'extract_numbers'
    | 'compare_pdfs'
    | 'convert_json_csv';
  label: string;
}> = [
  { id: 'summarize', label: 'Summarize PDF' },
  { id: 'explain_chapters', label: 'Explain Chapters' },
  { id: 'extract_tables', label: 'Extract Tables' },
  { id: 'generate_mcqs', label: 'Generate MCQs' },
  { id: 'extract_numbers', label: 'Extract Numbers' },
  { id: 'compare_pdfs', label: 'Compare Selected' },
  { id: 'convert_json_csv', label: 'Convert JSON / CSV' },
];

export const DocsAndDataView: React.FC = () => {
  const { apiFetch, getFreshToken } = useAuth();
  const [tab, setTab] = useState<'docs' | 'data'>('docs');
  const [files, setFiles] = useState<UploadedFileItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<UploadedFileItem | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadingLabel, setUploadingLabel] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Rename & Reprocess
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState('');
  const [reprocessingId, setReprocessingId] = useState<number | null>(null);

  // Multi-Doc Q&A & Document Actions
  const [qaIds, setQaIds] = useState<number[]>([]);
  const [qaQuestion, setQaQuestion] = useState('');
  const [qaAnswer, setQaAnswer] = useState('');
  const [qaSources, setQaSources] = useState<
    Array<{ fileName: string; chunkIndex: number; pageLabel?: string | null }>
  >([]);
  const [asking, setAsking] = useState(false);
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [semanticQuery, setSemanticQuery] = useState('');
  const [semanticMatches, setSemanticMatches] = useState<
    Array<{ id: string; title: string; similarity: number; excerpt: string }>
  >([]);
  const [searchingSemantic, setSearchingSemantic] = useState(false);

  // Data Lab
  const [profileData, setProfileData] = useState<{
    fileId: number;
    fileName: string;
    rowCount: number;
    headers: string[];
    columns: Array<{
      name: string;
      type: string;
      nonNullCount: number;
      nullCount: number;
      min?: number;
      max?: number;
      mean?: number;
      median?: number;
      uniqueCount?: number;
    }>;
    sampleRows: string[][];
  } | null>(null);
  const [dataQuestion, setDataQuestion] = useState('');
  const [dataLanguage, setDataLanguage] = useState<'python' | 'sql'>('python');
  const [analysisSummary, setAnalysisSummary] = useState('');
  const [generatedCode, setGeneratedCode] = useState('');
  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');
  const [xKey, setXKey] = useState('');
  const [yKey, setYKey] = useState('');
  const [sandboxOutput, setSandboxOutput] = useState<string>('');
  const [analyzingData, setAnalyzingData] = useState(false);

  const loadFiles = useCallback(async () => {
    const res = await apiFetch('/api/files');
    if (res.ok) {
      const data = await res.json();
      setFiles(data.files || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const uploadFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;

    setUploading(true);
    setUploadProgress(0);
    setUploadingLabel(arr.length === 1 ? arr[0].name : `${arr.length} files`);
    setErrorMsg(null);

    try {
      const token = await getFreshToken();
      const fd = new FormData();
      for (const f of arr.slice(0, 6)) {
        fd.append('files', f);
      }

      const data = await new Promise<{ files: UploadedFileItem[] }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        uploadXhrRef.current = xhr;
        xhr.open('POST', '/api/files');
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          try {
            const parsed = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
            }
          } catch {
            reject(new Error(`Upload failed (${xhr.status})`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading files.'));
        xhr.onabort = () => reject(new Error('Upload cancelled by user.'));
        xhr.send(fd);
      });

      await loadFiles();
      const uploadedList = data.files || [];
      if (uploadedList.length > 0) {
        setSelectedFile(uploadedList[0]);
        setQaIds((prev) => [
          ...prev,
          ...uploadedList.map((f) => f.id).filter((id) => !prev.includes(id)),
        ]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      uploadXhrRef.current = null;
      setUploading(false);
      setUploadProgress(null);
      setUploadingLabel('');
    }
  };

  const handleUploadInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) {
      await uploadFiles(e.target.files);
    }
    e.target.value = '';
  };

  const inspectFile = async (id: number) => {
    const res = await apiFetch(`/api/files/${id}`);
    if (res.ok) {
      const data = await res.json();
      setSelectedFile(data.file);
    }
  };

  const handleRenameFile = async (id: number) => {
    if (!renameText.trim()) return;
    setErrorMsg(null);
    const res = await apiFetch(`/api/files/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ originalName: renameText.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Failed to rename file.');
      return;
    }
    setRenamingId(null);
    setRenameText('');
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, originalName: data.file.originalName } : f)));
    if (selectedFile?.id === id) {
      setSelectedFile(data.file);
    }
  };

  const handleReprocess = async (id: number, forceOcr: boolean) => {
    setReprocessingId(id);
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/files/${id}/reprocess`, {
        method: 'POST',
        body: JSON.stringify({ forceOcr }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reprocessing failed.');
      await loadFiles();
      if (selectedFile?.id === id) {
        setSelectedFile(data.file);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reprocessing failed.');
    } finally {
      setReprocessingId(null);
    }
  };

  const handleMultiDocQA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qaIds.length === 0 || !qaQuestion.trim() || asking) return;
    setAsking(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/files/qa', {
        method: 'POST',
        body: JSON.stringify({ fileIds: qaIds, question: qaQuestion }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document Q&A failed.');
      setQaAnswer(data.answer);
      setQaSources(data.sources || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Q&A failed.');
    } finally {
      setAsking(false);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!semanticQuery.trim() || searchingSemantic) return;
    setSearchingSemantic(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/embeddings/search', {
        method: 'POST',
        body: JSON.stringify({
          query: semanticQuery.trim(),
          fileId: qaIds.length === 1 ? qaIds[0] : undefined,
          topK: 5,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Semantic embedding search failed.');
      setSemanticMatches(data.matches || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setSearchingSemantic(false);
    }
  };

  const handleDocAction = async (
    action: (typeof DOC_ACTIONS)[number]['id'],
  ) => {
    const targetIds = qaIds.length > 0 ? qaIds : selectedFile ? [selectedFile.id] : [];
    if (targetIds.length === 0 || runningAction) return;
    setRunningAction(action);
    setErrorMsg(null);
    setQaSources([]);
    try {
      const res = await apiFetch('/api/files/action', {
        method: 'POST',
        body: JSON.stringify({ fileIds: targetIds, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document analysis failed.');
      setQaAnswer(data.resultMarkdown || '');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Document analysis failed.');
    } finally {
      setRunningAction(null);
    }
  };

  const loadDatasetProfile = async (fileId: number) => {
    setErrorMsg(null);
    const res = await apiFetch('/api/data/profile', {
      method: 'POST',
      body: JSON.stringify({ fileId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Failed to profile dataset.');
      return;
    }
    setProfileData(data);
    setXKey(data.headers[0] || '');
    const numCol = data.columns.find((c: { type: string }) => c.type === 'numeric');
    setYKey(numCol?.name || data.headers[1] || data.headers[0] || '');
  };

  const handleDataAssist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData || !dataQuestion.trim() || analyzingData) return;
    setAnalyzingData(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/data/assist', {
        method: 'POST',
        body: JSON.stringify({
          fileId: profileData.fileId,
          question: dataQuestion,
          language: dataLanguage,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed.');
      setAnalysisSummary(data.summary || '');
      setGeneratedCode(data.notebook?.code || '');
      if (data.notebook?.chartConfigJson?.xKey) setXKey(data.notebook.chartConfigJson.xKey);
      if (data.notebook?.chartConfigJson?.yKey) setYKey(data.notebook.chartConfigJson.yKey);
      if (data.notebook?.chartConfigJson?.type === 'line') setChartType('line');
      else setChartType('bar');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Analysis error.');
    } finally {
      setAnalyzingData(false);
    }
  };

  const chartRows = profileData
    ? profileData.sampleRows.slice(0, 25).map((r) => {
        const obj: Record<string, string | number> = {};
        profileData.headers.forEach((h, idx) => {
          const raw = r[idx] ?? '';
          const num = Number(raw);
          obj[h] = raw !== '' && !Number.isNaN(num) ? num : raw;
        });
        return obj;
      })
    : [];

  const handleRunWorkerSummary = async () => {
    if (!profileData) return;
    const res = await runInIsolatedWorker(
      chartRows,
      `return { totalSampleRows: rows.length, keys: rows[0] ? Object.keys(rows[0]) : [], firstRow: rows[0] || null };`,
    );
    setSandboxOutput(res.error ? `Error: ${res.error}` : JSON.stringify(res.result, null, 2));
  };

  const exportSanitizedCsv = async () => {
    if (!profileData) return;
    const rows = [profileData.headers, ...profileData.sampleRows];
    const res = await apiFetch('/api/data/export-csv', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sanitized-${profileData.fileName}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">Documents &amp; Data Intelligence</h1>
            <p className="text-xs text-neutral-500 mt-1">
              Upload PDF (digital or scanned OCR), DOCX, DOC, XLSX, XLS, CSV, PPTX, ZIP, images, or code for page-indexed Q&amp;A, table extraction, and profiling.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-200/70 dark:bg-[#181A20]">
              <button
                type="button"
                onClick={() => setTab('docs')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  tab === 'docs'
                    ? 'bg-white dark:bg-[#0D0E12] text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                Documents &amp; Q&amp;A
              </button>
              <button
                type="button"
                onClick={() => setTab('data')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  tab === 'data'
                    ? 'bg-white dark:bg-[#0D0E12] text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                Data Lab &amp; Charts
              </button>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0">
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Processing...' : 'Upload Files'}</span>
              <input
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.pptx,.json,.zip,.ts,.tsx,.js,.py,.sql,image/*"
                onChange={handleUploadInput}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Drag and Drop Zone + Upload Progress */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) {
              void uploadFiles(e.dataTransfer.files);
            }
          }}
          className={`p-4 rounded-2xl border border-dashed transition-colors flex flex-wrap items-center justify-between gap-3 ${
            dragActive
              ? 'border-teal-500 bg-teal-500/10'
              : 'border-neutral-300 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#121318]'
          }`}
        >
          <div className="flex items-center gap-3 text-xs text-neutral-600 dark:text-neutral-400">
            <Upload className="w-4 h-4 text-teal-500 shrink-0" />
            <span>
              Drag &amp; drop up to 6 files (20 MB each) here to extract pages, tables, and OCR text automatically.
            </span>
          </div>
          {uploadProgress !== null && (
            <div className="flex items-center gap-3 min-w-[240px]">
              <div className="flex-1">
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="truncate max-w-[150px]">{uploadingLabel}</span>
                  <span className="font-mono tabular-nums">{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-500 transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => uploadXhrRef.current?.abort()}
                className="px-2 py-1 rounded text-[11px] border border-red-500/30 text-red-500 hover:bg-red-500/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="p-1 cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {tab === 'docs' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold">
                  File Library ({files.length})
                </h2>
                {files.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setQaIds(qaIds.length === files.length ? [] : files.map((f) => f.id))
                    }
                    className="text-[11px] text-teal-600 dark:text-teal-400 cursor-pointer"
                  >
                    {qaIds.length === files.length ? 'Clear selection' : 'Select all'}
                  </button>
                )}
              </div>

              {files.length === 0 ? (
                <p className="text-xs text-neutral-500 py-8 text-center">
                  No uploaded files yet. Drop or upload a PDF, spreadsheet, document, or source archive above.
                </p>
              ) : (
                <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {files.map((f) => {
                    const checked = qaIds.includes(f.id);
                    const meta = f.previewJson || {};
                    const isPdf = f.originalName.toLowerCase().endsWith('.pdf') || f.mimeType === 'application/pdf';
                    return (
                      <div key={f.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setQaIds((p) =>
                                  checked ? p.filter((x) => x !== f.id) : [...p, f.id],
                                )
                              }
                              aria-label={`Select ${f.originalName} for Q&A`}
                            />
                            {renamingId === f.id ? (
                              <div className="flex items-center gap-1 flex-1">
                                <input
                                  type="text"
                                  value={renameText}
                                  onChange={(e) => setRenameText(e.target.value)}
                                  className="px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-transparent flex-1 min-w-0"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleRenameFile(f.id)}
                                  className="p-1 text-teal-500 cursor-pointer"
                                  title="Save name"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRenamingId(null)}
                                  className="p-1 text-neutral-400 cursor-pointer"
                                  title="Cancel rename"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => inspectFile(f.id)}
                                className="text-left min-w-0 cursor-pointer flex-1"
                              >
                                <div className="text-xs font-medium truncate hover:text-teal-500">
                                  {f.originalName}
                                </div>
                                <div className="text-[11px] text-neutral-500 tabular-nums flex flex-wrap items-center gap-1.5">
                                  <span>{(f.sizeBytes / 1024).toFixed(1)} KB</span>
                                  <span>·</span>
                                  <span>{f.chunkCount} chunks</span>
                                  {meta.pages ? (
                                    <>
                                      <span>·</span>
                                      <span>{meta.pages}p</span>
                                    </>
                                  ) : null}
                                  {meta.extractionMethod && meta.extractionMethod !== 'none' && (
                                    <>
                                      <span>·</span>
                                      <span
                                        className={
                                          meta.status === 'ocr_unavailable'
                                            ? 'text-amber-500'
                                            : meta.extractionMethod === 'gemini-ocr' ||
                                                meta.extractionMethod === 'mixed'
                                              ? 'text-teal-500'
                                              : ''
                                        }
                                      >
                                        {meta.extractionMethod}
                                      </span>
                                    </>
                                  )}
                                  {typeof meta.confidence === 'number' && (
                                    <>
                                      <span>·</span>
                                      <span>{Math.round(meta.confidence * 100)}% conf</span>
                                    </>
                                  )}
                                </div>
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {(f.originalName.endsWith('.csv') || f.originalName.endsWith('.xlsx')) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTab('data');
                                  void loadDatasetProfile(f.id);
                                }}
                                className="p-1.5 text-neutral-500 hover:text-teal-500 cursor-pointer"
                                title="Analyze in Data Lab"
                              >
                                <BarChart3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {isPdf && (
                              <button
                                type="button"
                                onClick={() => void handleReprocess(f.id, true)}
                                disabled={reprocessingId === f.id}
                                className="p-1.5 text-neutral-500 hover:text-teal-500 cursor-pointer disabled:opacity-40"
                                title="Run multimodal PDF OCR & re-index"
                              >
                                <ScanText className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleReprocess(f.id, false)}
                              disabled={reprocessingId === f.id}
                              className="p-1.5 text-neutral-500 hover:text-teal-500 cursor-pointer disabled:opacity-40"
                              title="Retry text extraction"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  reprocessingId === f.id ? 'animate-spin' : ''
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(f.id);
                                setRenameText(f.originalName);
                              }}
                              className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
                              title="Rename file"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/files/${f.id}`, { method: 'DELETE' });
                                setFiles((p) => p.filter((x) => x.id !== f.id));
                                setQaIds((p) => p.filter((x) => x !== f.id));
                                if (selectedFile?.id === f.id) setSelectedFile(null);
                              }}
                              className="p-1.5 text-neutral-400 hover:text-red-500 cursor-pointer"
                              title="Delete file"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        {meta.error && (
                          <div className="pl-6 text-[11px] text-amber-600 dark:text-amber-400">
                            {meta.error}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                <form onSubmit={handleMultiDocQA} className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold">
                      Multi-Document Q&amp;A &amp; Intelligence
                    </h2>
                    <span className="text-xs text-neutral-500 tabular-nums">
                      {qaIds.length} files selected
                    </span>
                  </div>

                  {/* Quick Document Action Presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {DOC_ACTIONS.map((act) => {
                      const disabled =
                        Boolean(runningAction) ||
                        (qaIds.length === 0 && !selectedFile) ||
                        (act.id === 'compare_pdfs' && qaIds.length < 2);
                      return (
                        <button
                          key={act.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => void handleDocAction(act.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:border-teal-500/60 text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                        >
                          <Sparkles className="w-3 h-3 text-teal-500" />
                          <span>{runningAction === act.id ? 'Running...' : act.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={qaQuestion}
                      onChange={(e) => setQaQuestion(e.target.value)}
                      placeholder="Ask across selected documents (cites exact filename & page number)..."
                      className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
                    />
                    <button
                      type="submit"
                      disabled={asking || qaIds.length === 0 || !qaQuestion.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{asking ? 'Searching...' : 'Ask Docs'}</span>
                    </button>
                  </div>
                </form>

                {qaAnswer && (
                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                    <MarkdownRenderer content={qaAnswer} />
                    {qaSources.length > 0 && (
                      <div className="text-[11px] text-neutral-500">
                        Attributed excerpts:{' '}
                        {qaSources
                          .map(
                            (s) =>
                              `${s.fileName} (${s.pageLabel ? `${s.pageLabel}, ` : ''}chunk #${s.chunkIndex + 1})`,
                          )
                          .join(', ')}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Semantic Match Search (gemini-embedding-2) */}
              <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold">
                    Smart Semantic Search &amp; Match (gemini-embedding-2)
                  </h2>
                  <span className="text-[11px] text-neutral-500">Vector cosine similarity</span>
                </div>
                <form onSubmit={handleSemanticSearch} className="flex gap-2">
                  <input
                    type="text"
                    value={semanticQuery}
                    onChange={(e) => setSemanticQuery(e.target.value)}
                    placeholder="Find passages by concept or meaning across your indexed documents..."
                    className="flex-1 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
                  />
                  <button
                    type="submit"
                    disabled={searchingSemantic || !semanticQuery.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-teal-500/40 text-teal-600 dark:text-teal-300 hover:bg-teal-500/10 text-xs font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{searchingSemantic ? 'Matching...' : 'Match'}</span>
                  </button>
                </form>
                {semanticMatches.length > 0 && (
                  <div className="space-y-2 pt-2">
                    {semanticMatches.map((m) => (
                      <div
                        key={m.id}
                        className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-teal-600 dark:text-teal-400">
                            {m.title}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                            {(m.similarity * 100).toFixed(1)}% match
                          </span>
                        </div>
                        <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed line-clamp-3">
                          {m.excerpt}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedFile && (
                <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-teal-500" />
                      <span className="text-sm font-semibold">{selectedFile.originalName}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-500 tabular-nums">
                      {selectedFile.previewJson?.pages ? (
                        <span>{selectedFile.previewJson.pages} pages</span>
                      ) : null}
                      {selectedFile.previewJson?.tablesDetected ? (
                        <span>{selectedFile.previewJson.tablesDetected} tables detected</span>
                      ) : null}
                      {selectedFile.previewJson?.extractionMethod && (
                        <span>Mode: {selectedFile.previewJson.extractionMethod}</span>
                      )}
                      <span>{selectedFile.mimeType}</span>
                    </div>
                  </div>
                  <pre className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0D0E12] border border-neutral-200 dark:border-neutral-800 text-xs font-mono max-h-80 overflow-auto whitespace-pre-wrap">
                    {(selectedFile.extractedText || '').slice(0, 12000) ||
                      'Binary / empty text preview.'}
                  </pre>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="w-5 h-5 text-teal-500" />
                <select
                  value={profileData?.fileId ?? ''}
                  onChange={(e) => e.target.value && void loadDatasetProfile(Number(e.target.value))}
                  className="px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                >
                  <option value="">Select CSV or XLSX dataset...</option>
                  {files
                    .filter((f) => f.originalName.endsWith('.csv') || f.originalName.endsWith('.xlsx'))
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.originalName}
                      </option>
                    ))}
                </select>
              </div>
              {profileData && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunWorkerSummary}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Run Worker Sandbox Check</span>
                  </button>
                  <button
                    type="button"
                    onClick={exportSanitizedCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Safe CSV</span>
                  </button>
                </div>
              )}
            </div>

            {profileData && (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A]">
                    <h3 className="font-display text-sm font-semibold mb-3">
                      Column Statistics ({profileData.rowCount} rows)
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                            <th className="py-2 text-left">Column</th>
                            <th className="py-2 text-left">Type</th>
                            <th className="py-2 text-right">Non-Null</th>
                            <th className="py-2 text-right">Mean / Unique</th>
                            <th className="py-2 text-right">Min / Max</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 tabular-nums">
                          {profileData.columns.map((c) => (
                            <tr key={c.name}>
                              <td className="py-2 font-medium">{c.name}</td>
                              <td className="py-2 text-neutral-500">{c.type}</td>
                              <td className="py-2 text-right">{c.nonNullCount}</td>
                              <td className="py-2 text-right">
                                {c.type === 'numeric' ? c.mean : `${c.uniqueCount} unique`}
                              </td>
                              <td className="py-2 text-right">
                                {c.type === 'numeric' ? `${c.min} – ${c.max}` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold">Interactive Chart</h3>
                      <div className="flex items-center gap-2 text-xs">
                        <select
                          value={xKey}
                          onChange={(e) => setXKey(e.target.value)}
                          className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-transparent"
                        >
                          {profileData.headers.map((h) => (
                            <option key={h} value={h}>
                              X: {h}
                            </option>
                          ))}
                        </select>
                        <select
                          value={yKey}
                          onChange={(e) => setYKey(e.target.value)}
                          className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-transparent"
                        >
                          {profileData.headers.map((h) => (
                            <option key={h} value={h}>
                              Y: {h}
                            </option>
                          ))}
                        </select>
                        <select
                          value={chartType}
                          onChange={(e) => setChartType(e.target.value as 'bar' | 'line')}
                          className="px-2 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-transparent"
                        >
                          <option value="bar">Bar</option>
                          <option value="line">Line</option>
                        </select>
                      </div>
                    </div>
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        {chartType === 'bar' ? (
                          <BarChart data={chartRows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                            <XAxis dataKey={xKey} tick={{ fontSize: 11 }} />
                            <YAxis tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Bar dataKey={yKey} fill="#14B8A6" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        ) : (
                          <LineChart data={chartRows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                            <XAxis dataKey={xKey} tick={{ fontSize: 11 }} />
                            <YAxis tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Line type="monotone" dataKey={yKey} stroke="#14B8A6" strokeWidth={2} />
                          </LineChart>
                        )}
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <form
                  onSubmit={handleDataAssist}
                  className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold">AI Data Notebook Generator</h3>
                    <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Isolated Worker Sandbox</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={dataLanguage}
                      onChange={(e) => setDataLanguage(e.target.value as 'python' | 'sql')}
                      className="px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
                    >
                      <option value="python">Python (pandas)</option>
                      <option value="sql">SQL Query</option>
                    </select>
                    <input
                      type="text"
                      value={dataQuestion}
                      onChange={(e) => setDataQuestion(e.target.value)}
                      placeholder="Ask for aggregations, outlier detection, or cohort breakdown..."
                      className="flex-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
                    />
                    <button
                      type="submit"
                      disabled={analyzingData || !dataQuestion.trim()}
                      className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      {analyzingData ? 'Analyzing...' : 'Analyze Dataset'}
                    </button>
                  </div>
                  {analysisSummary && <MarkdownRenderer content={analysisSummary} />}
                  {generatedCode && (
                    <pre className="p-3.5 rounded-xl bg-[#111318] text-neutral-100 text-xs font-mono overflow-x-auto">
                      {generatedCode}
                    </pre>
                  )}
                  {sandboxOutput && (
                    <pre className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs font-mono overflow-x-auto">
                      {sandboxOutput}
                    </pre>
                  )}
                </form>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
