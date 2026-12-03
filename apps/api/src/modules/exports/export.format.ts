import type { ExportColumnType } from '@nexus/shared';
import type { ExportCell, ExportColumn } from './export.types';

/**
 * Cell formatting shared by the three writers. Rules (QA wave Q1):
 *  - dates are `YYYY-MM-DD`; datetimes are shown in Africa/Harare with a `CAT` label (Zimbabwe has no daylight saving: always UTC+2);
 *  - money and numbers keep the decimal string the service produced (a plain decimal, never rounded through a float);
 *  - a text cell that starts with `=`, `+`, `-`, `@` (or a tab / carriage return) is prefixed with `'` so a spreadsheet never runs it as a formula;
 *  - a cell is cut at 32,000 characters (Excel's cell limit is 32,767).
 */

const CAT_OFFSET_MS = 2 * 60 * 60 * 1000;
export const MAX_CELL_CHARS = 32_000;
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** Default column widths (Excel characters) by type, used when a dataset does not set one. */
export const DEFAULT_WIDTH: Record<ExportColumnType, number> = { text: 26, number: 13, money: 16, percent: 10, date: 12, datetime: 22 };
export const widthOf = (c: ExportColumn): number => c.width ?? DEFAULT_WIDTH[c.type];

export const isNumericType = (t: ExportColumnType): boolean => t === 'number' || t === 'money' || t === 'percent';

/** A Date from a Date or ISO string; null when it is neither. */
export function toDate(v: ExportCell): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `YYYY-MM-DD` (the UTC calendar day of an instant, which is the stored day of a date-only column). */
export function isoDay(v: ExportCell): string {
  if (typeof v === 'string' && DATE_ONLY.test(v)) return v;
  const d = toDate(v);
  return d ? d.toISOString().slice(0, 10) : '';
}

/** `YYYY-MM-DD HH:mm CAT`; a bare date passes through unchanged (it has no time to convert). */
export function catDateTime(v: ExportCell): string {
  if (typeof v === 'string' && DATE_ONLY.test(v)) return v;
  const d = toDate(v);
  if (!d) return '';
  const c = new Date(d.getTime() + CAT_OFFSET_MS);
  return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())} ${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())} CAT`;
}

/** `YYYYMMDD-HHmm` in Africa/Harare, for file names. */
export function fileStamp(d: Date): string {
  const c = new Date(d.getTime() + CAT_OFFSET_MS);
  return `${c.getUTCFullYear()}${pad(c.getUTCMonth() + 1)}${pad(c.getUTCDate())}-${pad(c.getUTCHours())}${pad(c.getUTCMinutes())}`;
}

/** The decimal text of a numeric cell, or null when the value is not a number (it is then treated as text). */
export function plainNumber(v: ExportCell): string | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    if (Number.isInteger(v)) return String(v);
    const s = String(v);
    return /e/i.test(s) ? v.toFixed(12).replace(/0+$/, '').replace(/\.$/, '') : s;
  }
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (PLAIN_NUMBER.test(t)) return t.startsWith('+') ? t.slice(1) : t;
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && /^[+-]?[\d.]+(e[+-]?\d+)?$/i.test(t) ? plainNumber(n) : null;
}

/** Neutralises a spreadsheet formula and caps the length. */
export function safeText(s: string): string {
  const cut = s.length > MAX_CELL_CHARS ? `${s.slice(0, MAX_CELL_CHARS - 1)}…` : s;
  return FORMULA_START.test(cut) ? `'${cut}` : cut;
}

const asText = (v: ExportCell): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
  return String(v);
};

/** The text a CSV cell carries (raw decimals, ISO days, CAT datetimes). */
export function csvText(col: ExportColumn, v: ExportCell): string {
  if (v === null || v === undefined || v === '') return '';
  switch (col.type) {
    case 'number':
    case 'money':
    case 'percent':
      return plainNumber(v) ?? safeText(asText(v));
    case 'date':
      return isoDay(v) || safeText(asText(v));
    case 'datetime':
      return catDateTime(v) || safeText(asText(v));
    default:
      return safeText(asText(v));
  }
}

const group = (n: number, min: number, max: number) => n.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });

/** The text a PDF cell prints (grouped thousands, 2 decimals on money, % on percentages). */
export function pdfText(col: ExportColumn, v: ExportCell): string {
  if (v === null || v === undefined || v === '') return '';
  switch (col.type) {
    case 'money': {
      const n = Number(plainNumber(v));
      return Number.isFinite(n) ? group(n, 2, 2) : asText(v);
    }
    case 'number': {
      const n = Number(plainNumber(v));
      return Number.isFinite(n) ? group(n, 0, 6) : asText(v);
    }
    case 'percent': {
      const n = Number(plainNumber(v));
      return Number.isFinite(n) ? `${group(n, 2, 2)}%` : asText(v);
    }
    case 'date':
      return isoDay(v) || asText(v);
    case 'datetime':
      return catDateTime(v) || asText(v);
    default: {
      const s = asText(v);
      return s.length > 600 ? `${s.slice(0, 599)}…` : s;
    }
  }
}

/** Excel number formats by column type (a real number cell, formatted; the currency sits in its own column). */
export const XLSX_FORMAT: Partial<Record<ExportColumnType, string>> = {
  money: '#,##0.00',
  number: '#,##0.######',
  percent: '0.00"%"',
  date: 'yyyy-mm-dd',
};

/** The value an Excel cell stores: a real number, a real date, or safe text. */
export function xlsxValue(col: ExportColumn, v: ExportCell): string | number | Date | null {
  if (v === null || v === undefined || v === '') return null;
  switch (col.type) {
    case 'number':
    case 'money':
    case 'percent': {
      const p = plainNumber(v);
      return p === null ? safeText(asText(v)) : Number(p);
    }
    case 'date': {
      const day = isoDay(v);
      return day ? new Date(`${day}T00:00:00.000Z`) : safeText(asText(v));
    }
    case 'datetime':
      return catDateTime(v) || safeText(asText(v));
    default:
      return safeText(asText(v));
  }
}
