import { PDFDocument, PDFFont, PDFName, PDFPage, beginText, endText, moveText, rgb, setFillingColor, setFontAndSize, showText, StandardFonts, type Color } from 'pdf-lib';
import type { Response } from 'express';
import { pdfSafeText, pdfWrapText } from '../../../common/pdf-text';
import { isNumericType, pdfText, widthOf } from '../export.format';
import type { ExportColumn } from '../export.types';
import { send, type WriteJob } from './sink';

/** A4 landscape. */
const PAGE: [number, number] = [841.89, 595.28];
const MARGIN_X = 34;
const TOP = 34;
const BOTTOM = 46;
const PAD = 3;
const MAX_CELL_LINES = 4;

const INK = rgb(0.06, 0.11, 0.18);
const MUTED = rgb(0.4, 0.45, 0.52);
const RULE = rgb(0.86, 0.89, 0.93);
const HEAD_FILL = rgb(0.94, 0.96, 1);
const BLUE = rgb(0.14, 0.36, 1);

/** One piece of text to place on a page. Runs are written as one text object per page (see `flushText`). */
interface Run {
  x: number;
  y: number;
  text: string;
  bold: boolean;
  size: number;
  color: Color;
}

/** Font size by the number of columns: a wide dataset prints smaller rather than overflowing the page. */
const sizeFor = (n: number): number => (n <= 7 ? 8.5 : n <= 10 ? 8 : n <= 13 ? 7.2 : 6.5);

/**
 * Builds the PDF table report with pdf-lib (the PDF is capped at a few thousand rows by the caller, so it is built in memory):
 * landscape A4, the title, the generation stamp and applied filters on the first page, the column headers repeated on every page,
 * numbers right aligned, wrapped text cells and "Page x of y" on every page.
 */
export async function writePdf(res: Response, job: WriteJob): Promise<number> {
  const cols: ExportColumn[] = job.layout.columns.filter((c) => c.pdf !== false);
  const pdf = await PDFDocument.create();
  pdf.setTitle(job.title);
  pdf.setAuthor('Matanho Nexus');
  pdf.setCreator('Matanho Nexus exports');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [W, H] = PAGE;
  const contentW = W - 2 * MARGIN_X;
  const size = sizeFor(cols.length);
  const lineH = size + 2.6;

  // column widths: the dataset's relative widths scaled to the page, but never narrower than the header's longest word (a header wraps at
  // spaces, not in the middle of a word); the columns that give the room up are the ones with room to spare
  const totalRel = cols.reduce((a, c) => a + widthOf(c), 0);
  const widths = cols.map((c) => (widthOf(c) / totalRel) * contentW);
  const floors = cols.map((c) => Math.max(...c.header.split(/\s+/).map((w) => bold.widthOfTextAtSize(pdfSafeText(bold, w), size))) + 2 * PAD + 2);
  const deficit = widths.reduce((a, w, i) => a + Math.max(0, floors[i]! - w), 0);
  if (deficit > 0) {
    const spare = widths.reduce((a, w, i) => a + Math.max(0, w - floors[i]!), 0);
    const keep = spare > deficit ? 1 - deficit / spare : 0;
    for (let i = 0; i < widths.length; i += 1) widths[i] = widths[i]! < floors[i]! ? floors[i]! : floors[i]! + (widths[i]! - floors[i]!) * keep;
  }

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  // Text is collected per page and written once per page as a single text object (a move and a show per piece). pdf-lib's own drawText
  // adds about ten operator objects per call, which at 5,000 rows is hundreds of MB of heap; this is a fifth of that.
  const runs = new Map<PDFPage, Run[]>();
  const draw = (p: PDFPage, text: string, x: number, yy: number, f: PDFFont, s: number, color: Color = INK) => {
    const list = runs.get(p) ?? [];
    list.push({ x, y: yy, text: pdfSafeText(f, text), bold: f === bold, size: s, color });
    runs.set(p, list);
  };
  const flushText = () => {
    for (const [p, list] of runs) {
      const boldKey: PDFName = p.node.newFontDictionary(bold.name, bold.ref);
      const regularKey: PDFName = p.node.newFontDictionary(font.name, font.ref);
      const ops = [beginText()];
      let lastX = 0;
      let lastY = 0;
      let cur: Run | undefined;
      for (const r of list) {
        if (!cur || r.bold !== cur.bold || r.size !== cur.size) ops.push(setFontAndSize(r.bold ? boldKey : regularKey, r.size));
        if (!cur || r.color !== cur.color) ops.push(setFillingColor(r.color));
        ops.push(moveText(r.x - lastX, r.y - lastY), showText((r.bold ? bold : font).encodeText(r.text)));
        lastX = r.x;
        lastY = r.y;
        cur = r;
      }
      ops.push(endText());
      p.pushOperators(...ops);
    }
    runs.clear();
  };

  const runningHeader = (p: PDFPage) => {
    draw(p, 'matanho', MARGIN_X, H - TOP - 8, bold, 12);
    const t = pdfSafeText(font, job.title);
    draw(p, t, W - MARGIN_X - font.widthOfTextAtSize(t, 8.5), H - TOP - 6, font, 8.5, MUTED);
    p.drawLine({ start: { x: MARGIN_X, y: H - TOP - 14 }, end: { x: W - MARGIN_X, y: H - TOP - 14 }, thickness: 1, color: INK });
  };

  const tableHeader = () => {
    const wrapped = cols.map((c, i) => pdfWrapText(bold, c.header, size, widths[i]! - 2 * PAD).slice(0, 3));
    const h = Math.max(...wrapped.map((w) => w.length)) * lineH + 6;
    page.drawRectangle({ x: MARGIN_X, y: y - h, width: contentW, height: h, color: HEAD_FILL });
    let x = MARGIN_X;
    wrapped.forEach((lines, i) => {
      const right = isNumericType(cols[i]!.type);
      lines.forEach((l, li) => {
        const tw = bold.widthOfTextAtSize(l, size);
        draw(page, l, right ? x + widths[i]! - PAD - tw : x + PAD, y - lineH - li * lineH + 1, bold, size, MUTED);
      });
      x += widths[i]!;
    });
    page.drawLine({ start: { x: MARGIN_X, y: y - h }, end: { x: W - MARGIN_X, y: y - h }, thickness: 0.8, color: INK });
    y -= h;
  };

  const newPage = (first: boolean) => {
    page = pdf.addPage(PAGE);
    pages.push(page);
    runningHeader(page);
    y = H - TOP - 24;
    if (first) {
      draw(page, job.title, MARGIN_X, y - 12, bold, 16);
      y -= 30;
      for (const l of job.layout.headerBlock) {
        const label = `${l.label}: `;
        draw(page, label, MARGIN_X, y, bold, 8, MUTED);
        const lw = bold.widthOfTextAtSize(pdfSafeText(bold, label), 8);
        const valueLines = pdfWrapText(font, l.value, 8, contentW - lw);
        valueLines.forEach((vl, i) => {
          draw(page, vl, MARGIN_X + lw, y - i * 10.5, font, 8, INK);
        });
        y -= Math.max(1, valueLines.length) * 10.5 + 1;
      }
      y -= 8;
    }
    tableHeader();
  };

  newPage(true);

  let count = 0;
  for await (const rows of job.rows) {
    for (const row of rows) {
      const cells = cols.map((c, i) => {
        const lines = pdfWrapText(font, pdfText(c, row[c.key]), size, widths[i]! - 2 * PAD);
        if (lines.length > MAX_CELL_LINES) {
          const cut = lines.slice(0, MAX_CELL_LINES);
          cut[MAX_CELL_LINES - 1] = `${cut[MAX_CELL_LINES - 1]!.replace(/.{0,3}$/, '')}...`;
          return cut;
        }
        return lines;
      });
      const h = Math.max(...cells.map((l) => l.length)) * lineH + 5;
      if (y - h < BOTTOM) newPage(false);
      let x = MARGIN_X;
      cells.forEach((lines, i) => {
        const right = isNumericType(cols[i]!.type);
        lines.forEach((l, li) => {
          const tw = font.widthOfTextAtSize(l, size);
          draw(page, l, right ? x + widths[i]! - PAD - tw : x + PAD, y - lineH - li * lineH + 2, font, size);
        });
        x += widths[i]!;
      });
      page.drawLine({ start: { x: MARGIN_X, y: y - h }, end: { x: W - MARGIN_X, y: y - h }, thickness: 0.4, color: RULE });
      y -= h;
      count += 1;
    }
  }

  const total = pages.length;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: MARGIN_X, y: 34 }, end: { x: W - MARGIN_X, y: 34 }, thickness: 0.4, color: RULE });
    draw(p, `Confidential · Matanho Asset Management · ${job.title}`, MARGIN_X, 22, font, 7.5, MUTED);
    const t = `Page ${i + 1} of ${total}`;
    draw(p, t, W - MARGIN_X - font.widthOfTextAtSize(t, 7.5), 22, font, 7.5, BLUE);
  });
  flushText();

  const bytes = Buffer.from(await pdf.save());
  await job.beforeEnd(count);
  res.setHeader('Content-Length', String(bytes.length));
  await send(res, bytes);
  res.end();
  return count;
}
