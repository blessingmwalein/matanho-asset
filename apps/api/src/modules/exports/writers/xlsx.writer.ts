import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { XLSX_FORMAT, widthOf, xlsxValue } from '../export.format';
import { ClientGoneError, drained, type WriteJob } from './sink';

/** A worksheet name: at most 31 characters, none of `[]:*?/\`. */
const sheetName = (title: string): string => title.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Export';

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF3FF' } };
const HEADER_BORDER: Partial<ExcelJS.Borders> = { bottom: { style: 'thin', color: { argb: 'FF245CFF' } } };

/**
 * Streams a real .xlsx (OOXML) with exceljs' streaming WorkbookWriter: rows are written and released as they arrive, so a 100,000-row
 * export does not hold the workbook in memory. Money, numbers and percentages are real numeric cells with a number format (the currency
 * sits in its own column), dates are real dates, datetimes are CAT text. The title block, a frozen header row and a filter sit on top.
 */
export async function writeXlsx(res: Response, job: WriteJob): Promise<number> {
  const { layout } = job;
  const cols = layout.columns;
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
  wb.creator = 'Matanho Nexus';
  wb.created = new Date();

  const lines = [job.title, ...layout.headerBlock.map((l) => `${l.label}: ${l.value}`)];
  const headerRow = lines.length + 2; // a blank row separates the title block from the table
  const ws = wb.addWorksheet(sheetName(job.title), {
    views: [{ state: 'frozen', ySplit: headerRow, xSplit: 0 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = cols.map((c) => ({ key: c.key, width: widthOf(c), style: XLSX_FORMAT[c.type] ? { numFmt: XLSX_FORMAT[c.type] } : {} }));

  lines.forEach((text, i) => {
    const r = ws.addRow([text]);
    r.getCell(1).style = i === 0 ? { font: { bold: true, size: 14, color: { argb: 'FF0F2C52' } } } : { font: { size: 10, color: { argb: 'FF5A677C' } } };
    r.commit();
  });
  ws.addRow([]).commit();

  const head = ws.addRow(cols.map((c) => c.header));
  head.eachCell((cell) => {
    cell.style = { font: { bold: true, color: { argb: 'FF0F2C52' } }, fill: HEADER_FILL, border: HEADER_BORDER, alignment: { vertical: 'middle', wrapText: true } };
  });
  head.height = 22;
  head.commit();

  let count = 0;
  try {
    for await (const rows of job.rows) {
      if (res.destroyed) throw new ClientGoneError();
      for (const row of rows) {
        ws.addRow(cols.map((c) => xlsxValue(c, row[c.key]))).commit();
        count += 1;
      }
      // give the zip a turn when the socket is full, so a slow client cannot make the buffers grow
      if (res.writableNeedDrain) await drained(res);
    }
    ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + Math.max(count, 1), column: cols.length } };
    await ws.commit();
    await job.beforeEnd(count);
    await wb.commit();
    return count;
  } catch (e) {
    // stop the zip so nothing keeps writing to a response that is being torn down
    (wb as unknown as { zip?: { abort?: () => void } }).zip?.abort?.();
    throw e;
  }
}
