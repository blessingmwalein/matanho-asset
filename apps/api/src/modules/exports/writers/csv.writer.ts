import type { Response } from 'express';
import { csvText } from '../export.format';
import type { ExportColumn } from '../export.types';
import { send, type WriteJob } from './sink';

const FLUSH_AT = 64 * 1024;
/** Byte-order mark: tells Excel the file is UTF-8. */
const UTF8_BOM = String.fromCharCode(0xfeff);

/** One CSV field: quoted when it holds a comma, quote or line break. */
const field = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const line = (cells: string[]): string => `${cells.map(field).join(',')}\r\n`;

/**
 * Streams UTF-8 CSV (with a byte-order mark so Excel reads accented names) straight to the response, one chunk of rows at a time:
 * memory stays flat however many rows the export has. Headers first, then the rows; values are the raw decimals and ISO days.
 */
export async function writeCsv(res: Response, job: WriteJob): Promise<number> {
  const cols: ExportColumn[] = job.layout.columns;
  let buf: string = UTF8_BOM;
  if (job.layout.csvHeaderBlock) {
    buf += line([job.title]);
    for (const l of job.layout.headerBlock) buf += line([l.label, l.value]);
    buf += '\r\n';
  }
  buf += line(cols.map((c) => c.header));

  let count = 0;
  for await (const rows of job.rows) {
    for (const row of rows) {
      buf += line(cols.map((c) => csvText(c, row[c.key])));
      count += 1;
      if (buf.length >= FLUSH_AT) {
        await send(res, buf);
        buf = '';
      }
    }
  }
  if (buf) await send(res, buf);
  await job.beforeEnd(count);
  res.end();
  return count;
}
