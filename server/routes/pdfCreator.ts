import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import PDFDocument from 'pdfkit';
import { PDFParse } from 'pdf-parse';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { generatedPdfs } from '../../src/db/schema.ts';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { executeWithModelRouting } from '../ai/modelRouter.ts';
import { parseStructuredJson, scrubSecrets } from '../ai/securityGuard.ts';
import { resolveSafePath } from '../utils/security.ts';

const router = Router();
const PDF_STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'pdfs');

export const PdfSectionSchema = z.object({
  heading: z.string().min(1).max(200),
  paragraphs: z.array(z.string()).default([]),
  bullets: z.array(z.string()).default([]),
  table: z
    .object({
      headers: z.array(z.string()).min(1).max(8),
      rows: z.array(z.array(z.string())).max(60),
    })
    .optional(),
});

export const PdfDocumentSchema = z.object({
  title: z.string().min(2).max(220),
  subtitle: z.string().max(300).optional().default(''),
  template: z
    .enum([
      'report',
      'research_summary',
      'study_notes',
      'business_report',
      'invoice',
      'technical_doc',
      'proposal',
    ])
    .optional()
    .default('report'),
  author: z.string().max(120).optional().default('NEXUS AI'),
  executiveSummary: z.string().max(3000).optional().default(''),
  sections: z.array(PdfSectionSchema).min(1).max(25),
  invoiceMeta: z
    .object({
      invoiceNumber: z.string().optional(),
      billTo: z.string().optional(),
      dueDate: z.string().optional(),
      currency: z.string().optional().default('$'),
      taxRatePercent: z.number().min(0).max(50).optional().default(0),
      lineItems: z
        .array(
          z.object({
            description: z.string(),
            qty: z.number(),
            unitPrice: z.number(),
          }),
        )
        .default([]),
    })
    .optional(),
});

export type PdfDocumentInput = z.infer<typeof PdfDocumentSchema>;

export async function renderStructuredPdfBuffer(input: PdfDocumentInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 54, bottom: 54, left: 54, right: 54 },
      bufferPages: true,
      info: {
        Title: input.title,
        Author: input.author || 'NEXUS AI',
        Creator: 'NEXUS AI PDF Engine',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage();
      }
    };

    // Header accent bar & title block
    doc.save();
    doc.rect(doc.page.margins.left, doc.y, pageWidth, 4).fill('#0D9488');
    doc.restore();
    doc.moveDown(0.7);

    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#0D9488')
      .text(input.template.replace(/_/g, ' ').toUpperCase());

    doc.moveDown(0.2);
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0F172A').text(input.title, {
      width: pageWidth,
    });

    if (input.subtitle) {
      doc.moveDown(0.25);
      doc.font('Helvetica').fontSize(11).fillColor('#475569').text(input.subtitle, {
        width: pageWidth,
      });
    }

    doc.moveDown(0.4);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#64748B')
      .text(
        `Generated ${new Date().toISOString().slice(0, 10)}  ·  Author: ${input.author || 'NEXUS AI'}`,
      );

    doc.moveDown(0.5);
    doc
      .moveTo(doc.page.margins.left, doc.y)
      .lineTo(doc.page.margins.left + pageWidth, doc.y)
      .strokeColor('#E2E8F0')
      .lineWidth(1)
      .stroke();
    doc.moveDown(0.8);

    if (input.executiveSummary) {
      ensureSpace(70);
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text('Executive Summary');
      doc.moveDown(0.3);
      doc
        .font('Helvetica')
        .fontSize(10.5)
        .fillColor('#1E293B')
        .text(input.executiveSummary, { width: pageWidth, lineGap: 3 });
      doc.moveDown(0.9);
    }

    // Optional structured invoice block
    if (input.template === 'invoice' && input.invoiceMeta && input.invoiceMeta.lineItems.length > 0) {
      const meta = input.invoiceMeta;
      ensureSpace(90);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F172A');
      if (meta.invoiceNumber) doc.text(`Invoice #: ${meta.invoiceNumber}`);
      if (meta.billTo) doc.text(`Bill To: ${meta.billTo}`);
      if (meta.dueDate) doc.text(`Due Date: ${meta.dueDate}`);
      doc.moveDown(0.6);

      const cur = meta.currency || '$';
      const rows = meta.lineItems.map((it) => [
        it.description,
        String(it.qty),
        `${cur}${it.unitPrice.toFixed(2)}`,
        `${cur}${(it.qty * it.unitPrice).toFixed(2)}`,
      ]);
      const subtotal = meta.lineItems.reduce((s, it) => s + it.qty * it.unitPrice, 0);
      const tax = subtotal * ((meta.taxRatePercent || 0) / 100);
      const total = subtotal + tax;
      rows.push(['', '', 'Subtotal', `${cur}${subtotal.toFixed(2)}`]);
      if (tax > 0) {
        rows.push(['', '', `Tax (${meta.taxRatePercent}%)`, `${cur}${tax.toFixed(2)}`]);
      }
      rows.push(['', '', 'TOTAL', `${cur}${total.toFixed(2)}`]);

      renderPdfTable(doc, ['Description', 'Qty', 'Unit Price', 'Amount'], rows, pageWidth);
      doc.moveDown(0.8);
    }

    // Sections
    for (const sec of input.sections) {
      ensureSpace(60);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A').text(sec.heading, {
        width: pageWidth,
      });
      doc.moveDown(0.35);

      for (const para of sec.paragraphs) {
        if (!para.trim()) continue;
        ensureSpace(36);
        doc
          .font('Helvetica')
          .fontSize(10.5)
          .fillColor('#1E293B')
          .text(para.trim(), { width: pageWidth, lineGap: 3 });
        doc.moveDown(0.45);
      }

      for (const bullet of sec.bullets) {
        if (!bullet.trim()) continue;
        ensureSpace(24);
        const startX = doc.page.margins.left;
        const startY = doc.y;
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0D9488').text('•', startX + 6, startY);
        doc
          .font('Helvetica')
          .fontSize(10.5)
          .fillColor('#1E293B')
          .text(bullet.trim(), startX + 18, startY, {
            width: pageWidth - 18,
            lineGap: 2.5,
          });
        doc.x = doc.page.margins.left;
        doc.moveDown(0.3);
      }

      if (sec.table && sec.table.headers.length > 0 && sec.table.rows.length > 0) {
        doc.moveDown(0.3);
        renderPdfTable(doc, sec.table.headers, sec.table.rows, pageWidth);
      }

      doc.moveDown(0.7);
    }

    // Add page footers to every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - doc.page.margins.bottom + 14;
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#64748B')
        .text(
          `NEXUS AI Verified PDF  ·  Page ${i + 1} of ${range.count}`,
          doc.page.margins.left,
          footerY,
          { width: pageWidth, align: 'right' },
        );
    }

    doc.end();
  });
}

function renderPdfTable(
  doc: PDFKit.PDFDocument,
  headers: string[],
  rows: string[][],
  pageWidth: number,
) {
  const colCount = Math.max(1, headers.length);
  const colWidth = pageWidth / colCount;
  const startX = doc.page.margins.left;
  const rowHeightMin = 22;

  const drawRow = (cells: string[], isHeader: boolean, altBg: boolean) => {
    const heights = cells.slice(0, colCount).map((cell) =>
      doc.heightOfString(String(cell ?? ''), {
        width: colWidth - 10,
      }),
    );
    const rowH = Math.max(rowHeightMin, ...heights) + 10;

    if (doc.y + rowH > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
    }

    const rowY = doc.y;
    doc.save();
    doc
      .rect(startX, rowY, pageWidth, rowH)
      .fill(isHeader ? '#0F172A' : altBg ? '#F8FAFC' : '#FFFFFF');
    doc
      .rect(startX, rowY, pageWidth, rowH)
      .strokeColor('#CBD5E1')
      .lineWidth(0.5)
      .stroke();
    doc.restore();

    for (let c = 0; c < colCount; c++) {
      const cellText = String(cells[c] ?? '');
      doc
        .font(isHeader ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9)
        .fillColor(isHeader ? '#FFFFFF' : '#1E293B')
        .text(cellText, startX + c * colWidth + 5, rowY + 5, {
          width: colWidth - 10,
        });
    }
    doc.x = startX;
    doc.y = rowY + rowH;
  };

  drawRow(headers, true, false);
  rows.forEach((row, idx) => drawRow(row, false, idx % 2 === 1));
}

export async function validatePdfBuffer(buffer: Buffer): Promise<{
  valid: boolean;
  pageCount: number;
  extractedChars: number;
  error?: string;
}> {
  if (!buffer || buffer.length < 300) {
    return { valid: false, pageCount: 0, extractedChars: 0, error: 'Generated PDF buffer is empty.' };
  }
  const header = buffer.subarray(0, 5).toString('utf8');
  if (header !== '%PDF-') {
    return { valid: false, pageCount: 0, extractedChars: 0, error: `Invalid PDF magic header "${header}".` };
  }
  const parser = new PDFParse({ data: buffer });
  try {
    const parsed = await parser.getText();
    const pageCount = Math.max(1, Array.isArray(parsed.pages) ? parsed.pages.length : 1);
    const extractedChars = (parsed.text || '').trim().length;
    return {
      valid: extractedChars > 0,
      pageCount,
      extractedChars,
      ...(extractedChars === 0 ? { error: 'PDF rendered 0 characters of readable text.' } : {}),
    };
  } catch (err) {
    return {
      valid: false,
      pageCount: 0,
      extractedChars: 0,
      error: err instanceof Error ? err.message : 'PDF parser validation failed.',
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

export function markdownToPdfDocument(
  title: string,
  markdown: string,
  template: PdfDocumentInput['template'] = 'report',
): PdfDocumentInput {
  const lines = (markdown || '').replace(/\r/g, '').split('\n');
  const sections: PdfDocumentInput['sections'] = [];
  let current: PdfDocumentInput['sections'][number] = {
    heading: 'Overview',
    paragraphs: [],
    bullets: [],
  };

  const flush = () => {
    if (current.paragraphs.length > 0 || current.bullets.length > 0 || current.table) {
      sections.push(current);
    }
  };

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i].trim();
    if (!raw) {
      i++;
      continue;
    }
    const hMatch = raw.match(/^#{1,3}\s+(.+)/);
    if (hMatch) {
      flush();
      current = {
        heading: hMatch[1].replace(/\*\*/g, '').trim().slice(0, 180),
        paragraphs: [],
        bullets: [],
      };
      i++;
      continue;
    }

    // Markdown pipe table detection
    if (raw.includes('|') && raw.split('|').length >= 3) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        const tl = lines[i].trim();
        if (!/^\|?[\s:-]+\|[\s|:-]+\|?$/.test(tl)) {
          tableLines.push(tl);
        }
        i++;
      }
      if (tableLines.length >= 2) {
        const parseRow = (row: string) =>
          row
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        current.table = {
          headers: parseRow(tableLines[0]).slice(0, 8),
          rows: tableLines.slice(1).map((r) => parseRow(r).slice(0, 8)),
        };
        continue;
      }
    }

    if (/^[-*+]\s+/.test(raw) || /^\d+\.\s+/.test(raw)) {
      current.bullets.push(raw.replace(/^([-*+]|\d+\.)\s+/, '').replace(/\*\*/g, ''));
      i++;
      continue;
    }

    current.paragraphs.push(raw.replace(/\*\*/g, ''));
    i++;
  }
  flush();

  if (sections.length === 0) {
    sections.push({
      heading: title,
      paragraphs: [markdown.trim() || 'Generated report content.'],
      bullets: [],
    });
  }

  return {
    title: title.slice(0, 200),
    subtitle: 'Exported from NEXUS AI',
    template,
    author: 'NEXUS AI',
    executiveSummary: '',
    sections,
  };
}

async function saveValidatedPdfForUser(params: {
  userId: number;
  docInput: PdfDocumentInput;
}) {
  const buffer = await renderStructuredPdfBuffer(params.docInput);
  const validation = await validatePdfBuffer(buffer);
  if (!validation.valid) {
    throw new Error(`Generated PDF failed validation: ${validation.error || 'invalid structure'}`);
  }

  const userDir = path.join(PDF_STORAGE_DIR, String(params.userId));
  await fs.mkdir(userDir, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.pdf`;
  const absPath = resolveSafePath(PDF_STORAGE_DIR, path.join(String(params.userId), filename));
  await fs.writeFile(absPath, buffer);

  const [saved] = await db
    .insert(generatedPdfs)
    .values({
      userId: params.userId,
      title: params.docInput.title,
      template: params.docInput.template,
      filePath: absPath,
      fileSizeBytes: buffer.length,
      pageCount: validation.pageCount,
      validated: true,
      documentJson: params.docInput as unknown as Record<string, unknown>,
    })
    .returning();

  return { pdf: saved, validation };
}

router.get('/pdfs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(generatedPdfs)
      .where(eq(generatedPdfs.userId, req.dbUser!.id))
      .orderBy(desc(generatedPdfs.createdAt))
      .limit(40);
    res.json({ pdfs: rows });
  } catch {
    res.status(500).json({ error: 'Failed to load generated PDFs.' });
  }
});

const generatePdfRequestSchema = z.object({
  topic: z.string().min(3).max(16000),
  template: PdfDocumentSchema.shape.template.optional().default('report'),
  author: z.string().max(120).optional().default('NEXUS AI'),
  model: z.string().max(120).optional(),
});

router.post('/pdfs/generate', requireAuth, async (req: AuthRequest, res) => {
  const parsed = generatePdfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a clear topic or source content to build the PDF.' });
    return;
  }

  try {
    const u = req.dbUser!;
    const prompt = `Create a richly structured, executive-ready document for PDF rendering.
Template type: ${parsed.data.template}
Author: ${parsed.data.author}

Return ONLY valid JSON matching:
{
  "title": "Document Title",
  "subtitle": "Concise subtitle",
  "template": "${parsed.data.template}",
  "author": "${parsed.data.author}",
  "executiveSummary": "Concise 2-4 sentence summary",
  "sections": [
    {
      "heading": "Section Title",
      "paragraphs": ["Clear well-written paragraph..."],
      "bullets": ["Key bullet point..."],
      "table": { "headers": ["Column A", "Column B"], "rows": [["Row 1A", "Row 1B"]] }
    }
  ]${
    parsed.data.template === 'invoice'
      ? `,
  "invoiceMeta": {
    "invoiceNumber": "INV-2026-001",
    "billTo": "Client Name",
    "dueDate": "2026-12-31",
    "currency": "$",
    "taxRatePercent": 0,
    "lineItems": [{ "description": "Service", "qty": 1, "unitPrice": 500 }]
  }`
      : ''
  }
}

Include structured tables wherever comparisons, metrics, schedules, or itemized lines make the PDF clearer.
Request / Source Material:
${parsed.data.topic}`;

    const { result } = await executeWithModelRouting({
      userId: u.id,
      agentRole: 'Supervisor',
      complexity: 'analytical',
      preferredModel: parsed.data.model || u.preferredModel,
      prompt,
      systemInstruction:
        'You generate strictly valid JSON document schemas for binary PDF rendering. Do not output Markdown outside JSON.',
    });

    const docJson = parseStructuredJson(result.text, PdfDocumentSchema);
    docJson.template = parsed.data.template;
    docJson.author = parsed.data.author || docJson.author;

    const { pdf, validation } = await saveValidatedPdfForUser({
      userId: u.id,
      docInput: docJson,
    });

    res.status(201).json({ pdf, validation });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'PDF creation failed.',
    });
  }
});

const renderPdfRequestSchema = z.object({
  title: z.string().min(2).max(220),
  template: PdfDocumentSchema.shape.template.optional().default('report'),
  markdownContent: z.string().max(60000).optional(),
  document: PdfDocumentSchema.optional(),
});

router.post('/pdfs/render', requireAuth, async (req: AuthRequest, res) => {
  const parsed = renderPdfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide either structured document JSON or markdownContent.' });
    return;
  }
  try {
    const docInput =
      parsed.data.document ??
      markdownToPdfDocument(
        parsed.data.title,
        scrubSecrets(parsed.data.markdownContent || ''),
        parsed.data.template,
      );

    const { pdf, validation } = await saveValidatedPdfForUser({
      userId: req.dbUser!.id,
      docInput,
    });
    res.status(201).json({ pdf, validation });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to render PDF.',
    });
  }
});

router.get('/pdfs/:id/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [pdf] = await db
      .select()
      .from(generatedPdfs)
      .where(and(eq(generatedPdfs.id, id), eq(generatedPdfs.userId, req.dbUser!.id)))
      .limit(1);

    if (!pdf) {
      res.status(404).json({ error: 'PDF not found.' });
      return;
    }

    const buffer = await fs.readFile(pdf.filePath);
    const safeName = pdf.title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60) || `document-${pdf.id}`;
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}.pdf"`);
    res.send(buffer);
  } catch {
    res.status(404).json({ error: 'PDF file unavailable on disk.' });
  }
});

router.delete('/pdfs/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [pdf] = await db
      .select()
      .from(generatedPdfs)
      .where(and(eq(generatedPdfs.id, id), eq(generatedPdfs.userId, req.dbUser!.id)))
      .limit(1);
    if (pdf) {
      await fs.unlink(pdf.filePath).catch(() => {});
      await db.delete(generatedPdfs).where(eq(generatedPdfs.id, id));
    }
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete PDF.' });
  }
});

export default router;
