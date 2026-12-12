import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface PdfItem {
  id: number;
  title: string;
  template: string;
  fileSizeBytes: number;
  pageCount: number;
  validated: boolean;
  createdAt: string;
}

const PDF_TEMPLATES = [
  { id: 'report', label: 'Executive Report' },
  { id: 'research_summary', label: 'Research Summary' },
  { id: 'study_notes', label: 'Study Notes' },
  { id: 'business_report', label: 'Business Analysis' },
  { id: 'invoice', label: 'Invoice (Itemized Totals)' },
  { id: 'technical_doc', label: 'Technical Specification' },
  { id: 'proposal', label: 'Project Proposal' },
] as const;

export const PdfStudioView: React.FC = () => {
  const { apiFetch, models } = useAuth();
  const [mode, setMode] = useState<'ai' | 'markdown'>('ai');
  const [template, setTemplate] = useState('report');
  const [topic, setTopic] = useState('');
  const [author, setAuthor] = useState('NEXUS AI');
  const [model, setModel] = useState('gemini-4-hydrogen');

  const [mdTitle, setMdTitle] = useState('');
  const [mdContent, setMdContent] = useState('');

  const [generating, setGenerating] = useState(false);
  const [pdfs, setPdfs] = useState<PdfItem[]>([]);
  const [selectedPdf, setSelectedPdf] = useState<PdfItem | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPdfs = useCallback(async () => {
    const res = await apiFetch('/api/pdfs');
    if (res.ok) {
      const data = await res.json();
      setPdfs(data.pdfs || []);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadPdfs();
  }, [loadPdfs]);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const loadPreview = async (pdf: PdfItem) => {
    setSelectedPdf(pdf);
    const res = await apiFetch(`/api/pdfs/${pdf.id}/download?inline=1`);
    if (res.ok) {
      const blob = await res.blob();
      const nextUrl = URL.createObjectURL(blob);
      setPreviewBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
    }
  };

  const handleDownload = async (pdf: PdfItem) => {
    const res = await apiFetch(`/api/pdfs/${pdf.id}/download`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pdf.title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 50) || 'document'}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;
    setGenerating(true);
    setErrorMsg(null);

    try {
      const res =
        mode === 'ai'
          ? await apiFetch('/api/pdfs/generate', {
              method: 'POST',
              body: JSON.stringify({ topic, template, author, model }),
            })
          : await apiFetch('/api/pdfs/render', {
              method: 'POST',
              body: JSON.stringify({
                title: mdTitle.trim() || 'NEXUS Report',
                template,
                markdownContent: mdContent,
              }),
            });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'PDF creation failed.');
      await loadPdfs();
      if (data.pdf) {
        await loadPreview(data.pdf as PdfItem);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF generation error.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/pdfs/${id}`, { method: 'DELETE' });
    if (selectedPdf?.id === id) {
      setSelectedPdf(null);
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    await loadPdfs();
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">Real PDF Creator &amp; Export</h1>
            <p className="text-xs text-neutral-500 mt-1">
              Synthesizes structured reports, invoices, research briefs, and specs into validated binary .pdf files with tables and pagination.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#14151A] border border-neutral-200 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setMode('ai')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'ai' ? 'bg-teal-600 text-white' : 'text-neutral-500'
              }`}
            >
              AI Document Builder
            </button>
            <button
              type="button"
              onClick={() => setMode('markdown')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'markdown' ? 'bg-teal-600 text-white' : 'text-neutral-500'
              }`}
            >
              Markdown to PDF
            </button>
          </div>
        </div>

        <form
          onSubmit={handleGenerate}
          className="p-5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-neutral-500 mb-1">Document Template</label>
              <select
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              >
                {PDF_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-neutral-500 mb-1">Author / Org</label>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-500 mb-1">AI Model</label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                disabled={mode === 'markdown'}
                className="w-full px-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] disabled:opacity-50"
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

          {mode === 'ai' ? (
            <textarea
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              rows={4}
              placeholder="Describe the PDF report, invoice line items, technical architecture spec, or study guide to generate..."
              className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs focus:outline-none focus:ring-1 focus:ring-teal-500"
            />
          ) : (
            <div className="space-y-3">
              <input
                type="text"
                value={mdTitle}
                onChange={(e) => setMdTitle(e.target.value)}
                placeholder="PDF Title"
                className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] text-xs"
              />
              <textarea
                value={mdContent}
                onChange={(e) => setMdContent(e.target.value)}
                rows={6}
                placeholder="Paste Markdown headings, bullets, paragraphs, and | pipe | tables | to render into a real .pdf file..."
                className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0E12] font-mono text-xs"
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={generating || (mode === 'ai' ? !topic.trim() : !mdContent.trim())}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>{generating ? 'Rendering & Validating PDF...' : 'Create Validated PDF'}</span>
            </button>
          </div>
        </form>

        {errorMsg && (
          <div className="p-3.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <FileText className="w-4 h-4 text-teal-500" />
              <span>Generated PDFs ({pdfs.length})</span>
            </div>
            {pdfs.length === 0 ? (
              <div className="text-xs text-neutral-500 py-8 text-center">
                No generated PDFs yet. Create one above to verify &amp; download.
              </div>
            ) : (
              <div className="space-y-2 max-h-[480px] overflow-y-auto">
                {pdfs.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => void loadPreview(p)}
                    className={`p-3 rounded-xl border text-xs cursor-pointer space-y-1.5 ${
                      selectedPdf?.id === p.id
                        ? 'border-teal-500 bg-teal-500/10'
                        : 'border-neutral-200 dark:border-neutral-800 hover:border-teal-500/50'
                    }`}
                  >
                    <div className="font-semibold truncate">{p.title}</div>
                    <div className="flex items-center justify-between text-[11px] text-neutral-500 tabular-nums">
                      <span className="inline-flex items-center gap-1 text-emerald-500">
                        <CheckCircle2 className="w-3 h-3" />
                        {p.pageCount}p · {(p.fileSizeBytes / 1024).toFixed(1)} KB
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDownload(p);
                          }}
                          className="p-1 hover:text-teal-500 cursor-pointer"
                          title="Download PDF"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(p.id);
                          }}
                          className="p-1 hover:text-red-500 cursor-pointer"
                          title="Delete PDF"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-2 p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14151A] flex flex-col min-h-[520px]">
            {selectedPdf && previewBlobUrl ? (
              <>
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800 mb-3">
                  <div className="text-xs font-semibold truncate">{selectedPdf.title}.pdf</div>
                  <button
                    type="button"
                    onClick={() => void handleDownload(selectedPdf)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Binary .pdf</span>
                  </button>
                </div>
                <iframe
                  src={previewBlobUrl}
                  title={selectedPdf.title}
                  className="w-full flex-1 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100"
                />
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-neutral-500">
                Select or generate a PDF to inspect its rendered pages.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
