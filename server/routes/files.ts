import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Type } from '@google/genai';
import { Router } from 'express';
import { and, desc, eq, ilike, inArray } from 'drizzle-orm';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import multer from 'multer';
import { PDFParse } from 'pdf-parse';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { documentChunks, uploadedFiles } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { createGeminiClient, generateTextUnary } from '../ai/adapters.ts';
import { resolveSafePath } from '../utils/security.ts';

const router = Router();
const UPLOADS_DIR = path.resolve(process.cwd(), 'storage', 'uploads');
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED_BYTES = 35 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 6,
  },
});

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.slice(0, 2000);
}

function decodeXmlEntities(str: string): string {
  return str
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

async function loadZipSafely(buffer: Buffer): Promise<JSZip> {
  const zip = await JSZip.loadAsync(buffer);
  let totalUncompressed = 0;
  for (const file of Object.values(zip.files)) {
    if (file.dir) continue;
    const data = await file.async('uint8array');
    totalUncompressed += data.byteLength;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds uncompressed safety limit (possible ZIP bomb).');
    }
  }
  return zip;
}

async function extractPptxText(buffer: Buffer): Promise<string> {
  const zip = await loadZipSafely(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const out: string[] = [];
  for (const name of slideNames.slice(0, 80)) {
    const xml = await zip.files[name].async('string');
    const texts = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
      decodeXmlEntities(m[1]),
    );
    if (texts.length > 0) {
      out.push(`[${path.basename(name, '.xml')}] ${texts.join(' ')}`);
    }
  }
  return out.join('\n\n');
}

async function extractXlsxSafe(buffer: Buffer): Promise<{
  text: string;
  tables: Array<{ name: string; rows: string[][] }>;
}> {
  const zip = await loadZipSafely(buffer);
  const sharedStringsXml = await zip.files['xl/sharedStrings.xml']?.async('string');
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    for (const siMatch of sharedStringsXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      const parts = Array.from(siMatch[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)).map((m) =>
        decodeXmlEntities(m[1]),
      );
      sharedStrings.push(parts.join(''));
    }
  }

  const sheetNames = Object.keys(zip.files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const tables: Array<{ name: string; rows: string[][] }> = [];
  const textSections: string[] = [];

  for (const sName of sheetNames.slice(0, 10)) {
    const xml = await zip.files[sName].async('string');
    const rows: string[][] = [];
    for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cellMatch[1];
        const body = cellMatch[2];
        const typeMatch = attrs.match(/t="([^"]+)"/);
        const cellType = typeMatch?.[1] ?? '';
        const valMatch = body.match(/<v>([\s\S]*?)<\/v>/);
        const inlineMatch = body.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        let value = '';
        if (cellType === 's' && valMatch) {
          const idx = Number(valMatch[1]);
          value = sharedStrings[idx] ?? '';
        } else if (cellType === 'inlineStr' && inlineMatch) {
          value = decodeXmlEntities(inlineMatch[1]);
        } else if (valMatch) {
          value = decodeXmlEntities(valMatch[1]);
        }
        cells.push(value);
      }
      if (cells.length > 0) rows.push(cells);
      if (rows.length >= 1000) break;
    }
    const label = path.basename(sName, '.xml');
    tables.push({ name: label, rows: rows.slice(0, 200) });
    textSections.push(
      `Sheet ${label}:\n` + rows.slice(0, 120).map((r) => r.join(' | ')).join('\n'),
    );
  }

  return { text: textSections.join('\n\n'), tables };
}

export interface PdfPageSection {
  pageNumber: number;
  text: string;
  tablesDetected: number;
  unreadable?: boolean;
}

export function detectStructuredTablesInText(text: string): Array<{ name: string; rows: string[][] }> {
  const tables: Array<{ name: string; rows: string[][] }> = [];
  const lines = text.split('\n');
  let buffer: string[][] = [];

  const flush = () => {
    if (buffer.length >= 2) {
      tables.push({ name: `Table ${tables.length + 1}`, rows: buffer.slice(0, 100) });
    }
    buffer = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    // Markdown pipe table or multi-space tabular line
    if (line.includes('|') && line.split('|').length >= 3) {
      if (/^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line)) continue;
      const cells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      buffer.push(cells);
    } else if (/\S+\s{3,}\S+/.test(line) && line.split(/\s{3,}/).length >= 3) {
      buffer.push(line.split(/\s{3,}/).map((c) => c.trim()));
    } else {
      flush();
    }
  }
  flush();
  return tables.slice(0, 12);
}

export function buildPageAwareChunks(
  pages: PdfPageSection[],
  maxChars = 1800,
  overlap = 180,
): string[] {
  const chunks: string[] = [];
  for (const p of pages) {
    const clean = p.text.trim();
    if (!clean) continue;
    const prefix = `[Page ${p.pageNumber}]\n`;
    if (clean.length + prefix.length <= maxChars) {
      chunks.push(`${prefix}${clean}`);
    } else {
      let idx = 0;
      const step = Math.max(400, maxChars - prefix.length - overlap);
      while (idx < clean.length && chunks.length < 250) {
        chunks.push(`${prefix}${clean.slice(idx, idx + (maxChars - prefix.length))}`);
        if (idx + (maxChars - prefix.length) >= clean.length) break;
        idx += step;
      }
    }
  }
  return chunks;
}

export function chunkText(text: string, maxChars = 1800, overlap = 200): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let idx = 0;
  while (idx < clean.length && chunks.length < 250) {
    chunks.push(clean.slice(idx, idx + maxChars));
    if (idx + maxChars >= clean.length) break;
    idx += maxChars - overlap;
  }
  return chunks;
}

async function runGeminiPdfOcr(buffer: Buffer): Promise<{
  pages: PdfPageSection[];
  confidence: number;
  unreadablePages: number[];
}> {
  const ai = createGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: buffer.toString('base64'),
          },
        },
        {
          text: 'Perform high-accuracy OCR and layout extraction on this PDF. Preserve headings, lists, and convert any tables into Markdown pipe tables. Describe charts/diagrams succinctly. If any page or region is blurry or illegible, mark unreadable=true and never invent text.',
        },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          confidence: {
            type: Type.NUMBER,
            description: 'Overall OCR readability confidence between 0 and 1.',
          },
          pages: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                pageNumber: { type: Type.INTEGER },
                markdownText: { type: Type.STRING },
                tablesDetected: { type: Type.INTEGER },
                unreadable: { type: Type.BOOLEAN },
              },
            },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    confidence?: number;
    pages?: Array<{
      pageNumber?: number;
      markdownText?: string;
      tablesDetected?: number;
      unreadable?: boolean;
    }>;
  };

  const pages: PdfPageSection[] = (parsed.pages ?? []).map((p, idx) => ({
    pageNumber: Number(p.pageNumber) || idx + 1,
    text: String(p.markdownText || '').trim(),
    tablesDetected: Number(p.tablesDetected) || 0,
    unreadable: Boolean(p.unreadable),
  }));

  return {
    pages,
    confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.85,
    unreadablePages: pages.filter((p) => p.unreadable).map((p) => p.pageNumber),
  };
}

export async function extractPdfDocument(
  buffer: Buffer,
  options: { forceOcr?: boolean } = {},
): Promise<{
  text: string;
  chunks: string[];
  previewJson: Record<string, unknown>;
}> {
  const parser = new PDFParse({ data: buffer });
  let pageSections: PdfPageSection[] = [];
  let pageCount = 1;

  try {
    const result = await parser.getText();
    const rawPages = Array.isArray(result.pages) ? result.pages : [];
    pageCount = Math.max(1, rawPages.length || 1);

    if (rawPages.length > 0) {
      pageSections = rawPages.map((pg, idx) => {
        const text = typeof pg === 'string' ? pg : String((pg as { text?: string })?.text || '');
        const tables = detectStructuredTablesInText(text);
        return {
          pageNumber: Number((pg as { num?: number })?.num) || idx + 1,
          text: text.trim(),
          tablesDetected: tables.length,
        };
      });
    } else {
      const splitByFormFeed = (result.text || '')
        .split('\f')
        .map((t) => t.trim())
        .filter(Boolean);
      const segments = splitByFormFeed.length > 0 ? splitByFormFeed : [(result.text || '').trim()];
      pageCount = Math.max(1, segments.length);
      pageSections = segments.map((txt, idx) => ({
        pageNumber: idx + 1,
        text: txt,
        tablesDetected: detectStructuredTablesInText(txt).length,
      }));
    }
  } finally {
    await parser.destroy().catch(() => {});
  }

  const totalNonWs = pageSections.reduce((sum, p) => sum + p.text.replace(/\s+/g, '').length, 0);
  const charsPerPage = totalNonWs / Math.max(1, pageCount);
  const isScannedOrSparse = charsPerPage < 40 || totalNonWs < 60;

  let extractionMethod: 'text' | 'gemini-ocr' | 'mixed' | 'ocr_unavailable' = 'text';
  let confidence = isScannedOrSparse ? 0.25 : 0.96;
  let status: 'ready' | 'ocr_unavailable' | 'partial' = 'ready';
  let unreadablePages: number[] = [];
  let ocrError: string | undefined;

  if (options.forceOcr || isScannedOrSparse) {
    if (process.env.GEMINI_API_KEY?.trim() && buffer.byteLength <= 15 * 1024 * 1024) {
      try {
        const ocr = await runGeminiPdfOcr(buffer);
        if (ocr.pages.length > 0 && ocr.pages.some((p) => p.text.length > 0)) {
          pageSections = ocr.pages;
          pageCount = Math.max(pageCount, ocr.pages.length);
          extractionMethod = options.forceOcr && totalNonWs > 120 ? 'mixed' : 'gemini-ocr';
          confidence = ocr.confidence;
          unreadablePages = ocr.unreadablePages;
          status = unreadablePages.length > 0 ? 'partial' : 'ready';
        }
      } catch (err) {
        extractionMethod = isScannedOrSparse ? 'ocr_unavailable' : 'text';
        status = isScannedOrSparse ? 'ocr_unavailable' : 'ready';
        ocrError = err instanceof Error ? err.message : 'Multimodal OCR failed.';
      }
    } else if (isScannedOrSparse) {
      extractionMethod = 'ocr_unavailable';
      status = 'ocr_unavailable';
      ocrError = !process.env.GEMINI_API_KEY?.trim()
        ? 'Scanned/image PDF detected with sparse selectable text. Configure GEMINI_API_KEY to enable multimodal OCR.'
        : 'PDF exceeds 15MB inline OCR threshold.';
    }
  }

  const formattedPages = pageSections.map(
    (p) => `[Page ${p.pageNumber}]\n${p.text || '(No readable text detected on this page)'}`,
  );
  const fullText = formattedPages.join('\n\n');
  const detectedTables = detectStructuredTablesInText(fullText);
  const chunks = buildPageAwareChunks(pageSections);

  return {
    text: fullText.trim(),
    chunks,
    previewJson: {
      kind: 'pdf',
      pages: pageCount,
      extractionMethod,
      confidence: Number(confidence.toFixed(2)),
      status,
      unreadablePages,
      tablesDetected: detectedTables.length,
      ...(detectedTables.length > 0 ? { tables: detectedTables.slice(0, 6) } : {}),
      ...(ocrError ? { error: ocrError } : {}),
    },
  };
}

function extractLegacyDocText(buffer: Buffer): { text: string; status: 'ready' | 'partial' } {
  const asciiMatches = buffer.toString('latin1').match(/[\x20-\x7E\r\n]{6,}/g) || [];
  const filtered = asciiMatches
    .map((s) => s.trim())
    .filter((s) => !/^(Root Entry|WordDocument|1Table|SummaryInformation|Microsoft)/i.test(s));
  const combined = filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return {
    text: combined.slice(0, 120_000),
    status: combined.length > 40 ? 'partial' : 'partial',
  };
}

const CODE_OR_TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.json', '.ts', '.tsx', '.js', '.jsx', '.py', '.sql',
  '.html', '.css', '.scss', '.yaml', '.yml', '.xml', '.sh', '.java', '.go', '.rs', '.c', '.cpp',
]);

async function extractDocumentContent(
  buffer: Buffer,
  originalName: string,
  mimeType: string,
  options: { forceOcr?: boolean } = {},
): Promise<{ text: string; chunks?: string[]; previewJson: Record<string, unknown> }> {
  const ext = path.extname(originalName).toLowerCase();
  const mime = mimeType.toLowerCase();

  if (ext === '.pdf' || mime === 'application/pdf') {
    return extractPdfDocument(buffer, options);
  }

  if (ext === '.docx' || mime.includes('wordprocessingml')) {
    const result = await mammoth.extractRawText({ buffer });
    return {
      text: (result.value || '').trim(),
      previewJson: { kind: 'docx', extractionMethod: 'text', status: 'ready' },
    };
  }

  if (ext === '.doc' || mime === 'application/msword') {
    const legacy = extractLegacyDocText(buffer);
    return {
      text: legacy.text,
      previewJson: {
        kind: 'doc',
        extractionMethod: 'text',
        status: legacy.status,
        ...(legacy.text.length < 40
          ? { error: 'Legacy binary .doc extracted minimal ASCII text; convert to .docx or .pdf for full fidelity.' }
          : {}),
      },
    };
  }

  if (ext === '.xlsx' || mime.includes('spreadsheetml')) {
    const extracted = await extractXlsxSafe(buffer);
    return {
      text: extracted.text,
      previewJson: {
        kind: 'table',
        extractionMethod: 'text',
        status: 'ready',
        tablesDetected: extracted.tables.length,
        tables: extracted.tables,
      },
    };
  }

  if (ext === '.xls' || mime === 'application/vnd.ms-excel') {
    // Some .xls exports are actually CSV/TSV/HTML or Zip XML; try safe detection before falling back
    const head = buffer.subarray(0, 4).toString('hex');
    if (head === '504b0304') {
      const extracted = await extractXlsxSafe(buffer);
      return {
        text: extracted.text,
        previewJson: { kind: 'table', extractionMethod: 'text', status: 'ready', tables: extracted.tables },
      };
    }
    const asText = buffer.toString('utf8');
    if (!/\x00/.test(asText.slice(0, 512))) {
      const rows = parseCsvRows(asText);
      return {
        text: asText.slice(0, 120_000),
        previewJson: {
          kind: 'table',
          extractionMethod: 'text',
          status: 'ready',
          tables: [{ name: originalName, rows: rows.slice(0, 200) }],
          totalRows: rows.length,
          headers: rows[0] ?? [],
        },
      };
    }
    throw new Error(
      'Legacy binary BIFF8 .xls workbooks cannot be safely parsed; save/export as .xlsx or .csv and re-upload.',
    );
  }

  if (ext === '.pptx' || mime.includes('presentationml')) {
    const text = await extractPptxText(buffer);
    return {
      text,
      previewJson: { kind: 'pptx', extractionMethod: 'text', status: 'ready' },
    };
  }

  if (ext === '.csv' || mime === 'text/csv') {
    const raw = buffer.toString('utf8');
    const rows = parseCsvRows(raw);
    return {
      text: raw.slice(0, 200_000),
      previewJson: {
        kind: 'table',
        extractionMethod: 'text',
        status: 'ready',
        tablesDetected: 1,
        tables: [{ name: originalName, rows: rows.slice(0, 200) }],
        totalRows: rows.length,
        headers: rows[0] ?? [],
      },
    };
  }

  if (ext === '.zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
    const zip = await loadZipSafely(buffer);
    const extractedParts: string[] = [];
    const fileNames: string[] = [];
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir || name.includes('node_modules/') || name.startsWith('__MACOSX/')) continue;
      fileNames.push(name);
      const entryExt = path.extname(name).toLowerCase();
      if ((CODE_OR_TEXT_EXTS.has(entryExt) || entryExt === '.csv') && extractedParts.length < 40) {
        const content = await entry.async('string');
        extractedParts.push(`=== File: ${name} ===\n${content.slice(0, 12000)}`);
      }
    }
    return {
      text: `Archive contents (${fileNames.length} files):\n${fileNames.slice(0, 100).join('\n')}\n\n${extractedParts.join('\n\n')}`.slice(
        0,
        240_000,
      ),
      previewJson: { kind: 'zip', extractionMethod: 'text', status: 'ready', pages: fileNames.length },
    };
  }

  if (mime.startsWith('image/')) {
    return {
      text: `[Image attachment: ${originalName} (${mime})]`,
      previewJson: { kind: 'image', extractionMethod: 'none', status: 'ready' },
    };
  }

  if (CODE_OR_TEXT_EXTS.has(ext) || mime.startsWith('text/')) {
    const text = buffer.toString('utf8');
    return {
      text: text.slice(0, 240_000),
      previewJson: { kind: 'code', language: ext.replace('.', '') || 'text', status: 'ready' },
    };
  }

  throw new Error(`Unsupported file type: ${ext || mime}`);
}

router.get('/files', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const projectId = req.query.projectId ? Number(req.query.projectId) : null;

    const conds = [eq(uploadedFiles.userId, u.id)];
    if (projectId && Number.isFinite(projectId)) {
      conds.push(eq(uploadedFiles.projectId, projectId));
    }
    if (q) {
      conds.push(ilike(uploadedFiles.originalName, `%${q}%`));
    }

    const list = await db
      .select({
        id: uploadedFiles.id,
        projectId: uploadedFiles.projectId,
        originalName: uploadedFiles.originalName,
        mimeType: uploadedFiles.mimeType,
        sizeBytes: uploadedFiles.sizeBytes,
        chunkCount: uploadedFiles.chunkCount,
        previewJson: uploadedFiles.previewJson,
        createdAt: uploadedFiles.createdAt,
      })
      .from(uploadedFiles)
      .where(and(...conds))
      .orderBy(desc(uploadedFiles.createdAt))
      .limit(100);

    res.json({ files: list });
  } catch (err) {
    console.error('Failed to list files:', err);
    res.status(500).json({ error: 'Failed to list files.' });
  }
});

router.post('/files', requireAuth, upload.array('files', 6), async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const uploaded = (req.files as Express.Multer.File[]) || [];
    if (uploaded.length === 0) {
      res.status(400).json({ error: 'No files provided.' });
      return;
    }

    const projectId = req.body?.projectId ? Number(req.body.projectId) : null;
    const forceOcr = req.body?.forceOcr === 'true';
    const userDir = resolveSafePath(UPLOADS_DIR, String(u.id));
    await fs.mkdir(userDir, { recursive: true });

    const savedFiles = [];
    for (const file of uploaded) {
      const cleanName = path.basename(file.originalname).replace(/[^\w.\- ()]/g, '_');
      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
      const relPath = path.join(String(u.id), `${crypto.randomUUID()}-${cleanName}`);
      const absPath = resolveSafePath(UPLOADS_DIR, relPath);

      const extracted = await extractDocumentContent(
        file.buffer,
        file.originalname,
        file.mimetype || 'application/octet-stream',
        { forceOcr },
      );
      await fs.writeFile(absPath, file.buffer);

      const chunks = extracted.chunks ?? chunkText(extracted.text);

      const [record] = await db
        .insert(uploadedFiles)
        .values({
          userId: u.id,
          projectId: projectId && Number.isFinite(projectId) ? projectId : null,
          originalName: cleanName,
          mimeType: file.mimetype || 'application/octet-stream',
          sizeBytes: file.size,
          sha256,
          storagePath: relPath,
          extractedText: extracted.text,
          previewJson: extracted.previewJson,
          chunkCount: chunks.length,
        })
        .returning();

      if (chunks.length > 0) {
        await db.insert(documentChunks).values(
          chunks.map((c, idx) => ({
            fileId: record.id,
            userId: u.id,
            chunkIndex: idx,
            content: c,
            tokenEstimate: Math.ceil(c.length / 4),
          })),
        );
      }

      savedFiles.push(record);
    }

    res.status(201).json({ files: savedFiles });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'File upload and extraction failed.',
    });
  }
});

router.get('/files/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const fileId = Number(req.params.id);
    const [file] = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, u.id)))
      .limit(1);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.json({ file });
  } catch (err) {
    console.error('Failed to get file:', err);
    res.status(500).json({ error: 'Failed to inspect file.' });
  }
});

const renameSchema = z.object({
  originalName: z.string().min(1).max(180),
});

router.patch('/files/:id', requireAuth, async (req: AuthRequest, res) => {
  const parsed = renameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid file name (1-180 chars).' });
    return;
  }
  try {
    const u = req.dbUser!;
    const fileId = Number(req.params.id);
    const cleanName = path.basename(parsed.data.originalName).replace(/[^\w.\- ()]/g, '_');
    const [updated] = await db
      .update(uploadedFiles)
      .set({ originalName: cleanName })
      .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, u.id)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.json({ file: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to rename file.' });
  }
});

router.post('/files/:id/reprocess', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const fileId = Number(req.params.id);
    const forceOcr = Boolean(req.body?.forceOcr);
    const [existing] = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, u.id)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const safePath = resolveSafePath(UPLOADS_DIR, existing.storagePath);
    const buf = await fs.readFile(safePath);
    const extracted = await extractDocumentContent(buf, existing.originalName, existing.mimeType, {
      forceOcr,
    });
    const chunks = extracted.chunks ?? chunkText(extracted.text);

    await db.delete(documentChunks).where(eq(documentChunks.fileId, existing.id));
    if (chunks.length > 0) {
      await db.insert(documentChunks).values(
        chunks.map((c, idx) => ({
          fileId: existing.id,
          userId: u.id,
          chunkIndex: idx,
          content: c,
          tokenEstimate: Math.ceil(c.length / 4),
        })),
      );
    }

    const [updated] = await db
      .update(uploadedFiles)
      .set({
        extractedText: extracted.text,
        previewJson: extracted.previewJson,
        chunkCount: chunks.length,
      })
      .where(eq(uploadedFiles.id, existing.id))
      .returning();

    res.json({ file: updated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to reprocess file.',
    });
  }
});

router.get('/files/:id/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const fileId = Number(req.params.id);
    const [file] = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, u.id)))
      .limit(1);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const safePath = resolveSafePath(UPLOADS_DIR, file.storagePath);
    const buf = await fs.readFile(safePath);
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.originalName.replaceAll('"', '')}"`,
    );
    res.send(buf);
  } catch (err) {
    console.error('File download failed:', err);
    res.status(404).json({ error: 'File payload missing from storage.' });
  }
});

function extractPageLabel(chunkContent: string): string | null {
  const m = chunkContent.match(/^\[Page\s+(\d+)\]/i);
  return m ? `Page ${m[1]}` : null;
}

const qaSchema = z.object({
  fileIds: z.array(z.number().int().positive()).min(1).max(8),
  question: z.string().min(2).max(4000),
  model: z.string().max(120).optional(),
});

router.post('/files/qa', requireAuth, async (req: AuthRequest, res) => {
  const parsed = qaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select at least one document and enter a question.' });
    return;
  }
  try {
    const u = req.dbUser!;
    const files = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.userId, u.id), inArray(uploadedFiles.id, parsed.data.fileIds)));
    if (files.length === 0) {
      res.status(404).json({ error: 'Selected files not found.' });
      return;
    }

    const keywords = parsed.data.question
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 2);

    const chunks = await db
      .select()
      .from(documentChunks)
      .where(
        and(eq(documentChunks.userId, u.id), inArray(documentChunks.fileId, files.map((f) => f.id))),
      );

    const fileMap = new Map(files.map((f) => [f.id, f.originalName]));
    const scored = chunks
      .map((ch) => {
        const lower = ch.content.toLowerCase();
        const score = keywords.reduce((acc, k) => acc + (lower.includes(k) ? 1 : 0), 0);
        return { ch, score };
      })
      .sort((a, b) => b.score - a.score || a.ch.chunkIndex - b.ch.chunkIndex)
      .slice(0, 14);

    const evidence = scored
      .map(({ ch }) => {
        const pageLabel = extractPageLabel(ch.content);
        const loc = pageLabel ? `${pageLabel}, chunk ${ch.chunkIndex + 1}` : `chunk ${ch.chunkIndex + 1}`;
        return `[Source: ${fileMap.get(ch.fileId) || 'Document'}, ${loc}]\n${ch.content}`;
      })
      .join('\n\n---\n\n');

    const answer = await generateTextUnary({
      userId: u.id,
      modelId: parsed.data.model || 'gemini-4-hydrogen',
      feature: 'docs',
      systemInstruction:
        'Answer using ONLY the provided document excerpts. Cite exact source filenames and page numbers whenever present (e.g., [report.pdf, Page 3]). If an answer is not in the documents, state that explicitly and never invent facts.',
      prompt: `Documents:\n${evidence}\n\nQuestion: ${parsed.data.question}`,
    });

    res.json({
      answer: answer.text,
      sources: scored.map(({ ch }) => ({
        fileId: ch.fileId,
        fileName: fileMap.get(ch.fileId) || 'Document',
        chunkIndex: ch.chunkIndex,
        pageLabel: extractPageLabel(ch.content),
      })),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Document Q&A failed.' });
  }
});

const docActionSchema = z.object({
  fileIds: z.array(z.number().int().positive()).min(1).max(8),
  action: z.enum([
    'summarize',
    'explain_chapters',
    'extract_tables',
    'generate_mcqs',
    'extract_numbers',
    'compare_pdfs',
    'convert_json_csv',
  ]),
  model: z.string().max(120).optional(),
});

const DOC_ACTION_PROMPTS: Record<z.infer<typeof docActionSchema>['action'], string> = {
  summarize:
    'Produce an executive summary of the document(s) with key takeaways, decisions, risks, and exact page citations.',
  explain_chapters:
    'Break down the document chapter by chapter / section by section (with page ranges) and explain each major concept clearly.',
  extract_tables:
    'Extract every table, schedule, and structured matrix from the provided pages as clean Markdown tables with page citations.',
  generate_mcqs:
    'Generate 8 challenging multiple-choice questions (with 4 options A–D, correct answer key, and page-cited explanations) strictly grounded in the text.',
  extract_numbers:
    'Extract every key numerical metric, financial figure, percentage, date, measurement, and KPI into a structured Markdown table citing page numbers.',
  compare_pdfs:
    'Compare the selected documents side-by-side: shared themes, factual differences, contradictions, unique sections, and exact page citations.',
  convert_json_csv:
    'Convert the core structured entities, records, or tables in the document(s) into valid JSON AND a CSV block, citing the pages they came from.',
};

router.post('/files/action', requireAuth, async (req: AuthRequest, res) => {
  const parsed = docActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select one or more files and a valid document action.' });
    return;
  }
  try {
    const u = req.dbUser!;
    const files = await db
      .select()
      .from(uploadedFiles)
      .where(and(eq(uploadedFiles.userId, u.id), inArray(uploadedFiles.id, parsed.data.fileIds)));
    if (files.length === 0) {
      res.status(404).json({ error: 'Selected files not found.' });
      return;
    }
    if (parsed.data.action === 'compare_pdfs' && files.length < 2) {
      res.status(400).json({ error: 'Select at least 2 documents to compare.' });
      return;
    }

    const chunks = await db
      .select()
      .from(documentChunks)
      .where(
        and(eq(documentChunks.userId, u.id), inArray(documentChunks.fileId, files.map((f) => f.id))),
      );

    const fileMap = new Map(files.map((f) => [f.id, f.originalName]));
    const ordered = [...chunks]
      .sort((a, b) => a.fileId - b.fileId || a.chunkIndex - b.chunkIndex)
      .slice(0, 48);

    const contextBlock = ordered
      .map((ch) => `[Source: ${fileMap.get(ch.fileId) || 'Document'}, chunk ${ch.chunkIndex + 1}]\n${ch.content}`)
      .join('\n\n---\n\n')
      .slice(0, 120_000);

    const out = await generateTextUnary({
      userId: u.id,
      modelId: parsed.data.model || 'gemini-4-hydrogen',
      feature: 'docs',
      systemInstruction:
        'You are a precision Document Intelligence engine. Work ONLY from provided document content. Always cite filename and page number. State explicitly if something is missing or unreadable.',
      prompt: `Documents (${files.map((f) => f.originalName).join(', ')}):\n${contextBlock}\n\nTask:\n${DOC_ACTION_PROMPTS[parsed.data.action]}`,
    });

    res.json({
      action: parsed.data.action,
      resultMarkdown: out.text,
      filesAnalyzed: files.map((f) => f.originalName),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Document intelligence action failed.',
    });
  }
});

router.delete('/files/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const u = req.dbUser!;
    const fileId = Number(req.params.id);
    const [deleted] = await db
      .delete(uploadedFiles)
      .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.userId, u.id)))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const safePath = resolveSafePath(UPLOADS_DIR, deleted.storagePath);
    await fs.unlink(safePath).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    console.error('Failed to delete file:', err);
    res.status(500).json({ error: 'Failed to delete file.' });
  }
});

export default router;
