import { Prisma } from '@prisma/client';

const NUM = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'" };

/** Tags removed, the common entities decoded, white space collapsed. */
export function stripHtml(v: string): string {
  return v
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n: string) => NAMED[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

/** "1,234.50" to a Decimal; null when the text is not a plain number. */
export function numberFrom(v: string): Prisma.Decimal | null {
  const raw = v.replace(/,/g, '').trim();
  if (!raw || !NUM.test(raw)) return null;
  return new Prisma.Decimal(raw);
}

export interface TableRow {
  /** the attribute text of the <tr> tag (for example `class=ss`) */
  attrs: string;
  cells: Array<{ text: string; html: string }>;
  /** true when the row was made of <th> cells */
  header: boolean;
}

/**
 * Tolerant table reader for HTML5 markup in which rows and cells have no closing tags (`<tr><td>a<td>b<tr>...`): it splits on
 * `<table`, `<tr` and `<td`/`<th` and cuts every cell at the next structural tag, instead of matching closing tags.
 */
export function readTables(html: string): TableRow[][] {
  const out: TableRow[][] = [];
  for (const chunk of html.split(/<table\b/i).slice(1)) {
    const body = chunk.split(/<\/table\s*>/i)[0] ?? '';
    const rows: TableRow[] = [];
    for (const r of body.split(/<tr\b/i).slice(1)) {
      const open = /^([^>]*)>/.exec(r);
      const attrs = (open?.[1] ?? '').trim();
      const inner = open ? r.slice(open[0].length) : r;
      const cells: TableRow['cells'] = [];
      let header = false;
      for (const c of inner.split(/<t([dh])\b/i).slice(1).reduce<Array<[string, string]>>((acc, part, i, arr) => (i % 2 === 0 ? [...acc, [part, arr[i + 1] ?? '']] : acc), [])) {
        const [kind, rest] = c;
        if (kind.toLowerCase() === 'h') header = true;
        const afterOpen = rest.replace(/^[^>]*>/, '');
        const cellHtml = afterOpen.split(/<\/?(?:tbody|thead|tfoot|tr|td|th)\b/i)[0] ?? '';
        cells.push({ text: stripHtml(cellHtml), html: cellHtml });
      }
      if (cells.length) rows.push({ attrs, cells, header });
    }
    out.push(rows);
  }
  return out;
}

/** A date in the text ("Dec 2, 2026", "2 December 2026", "02 Dec 2026", "2026-12-02", "02/12/2026" as day first) to YYYY-MM-DD, or null. */
export function looseDate(text: string): string | null {
  const t = text.trim();
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(t);
  if (m) return valid(+m[3]!, +m[2]!, +m[1]!);
  m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/.exec(t);
  if (m) {
    const mo = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase());
    return mo >= 0 ? valid(+m[3]!, mo + 1, +m[1]!) : null;
  }
  m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(t);
  if (m) {
    const mo = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    return mo >= 0 ? valid(+m[3]!, mo + 1, +m[2]!) : null;
  }
  return null;
}

function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Harare (CAT, UTC+2, no daylight saving) calendar date of an instant. */
export function harareDate(d: Date): string {
  return new Date(d.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
}
export function harareMinutes(d: Date): number {
  const h = new Date(d.getTime() + 2 * 3_600_000);
  return h.getUTCHours() * 60 + h.getUTCMinutes();
}
/** 0 = Sunday .. 6 = Saturday, in Harare. */
export function harareWeekday(d: Date): number {
  return new Date(d.getTime() + 2 * 3_600_000).getUTCDay();
}

/** The last completed ZSE session date when a page states no date: today after 16:00 CAT on a weekday, otherwise the previous weekday. */
export function lastCompletedSession(now: Date): string {
  const t = new Date(now.getTime() + 2 * 3_600_000);
  let back = t.getUTCHours() * 60 + t.getUTCMinutes() >= 16 * 60 ? 0 : 1;
  const day = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - back);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) {
    day.setUTCDate(day.getUTCDate() - 1);
    back += 1;
  }
  return day.toISOString().slice(0, 10);
}

/** Letters and digits of a company name, without the legal suffixes, for an exact-match lookup against the master. */
export function normaliseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(limited|ltd|plc|holdings|holding|the|company|co|corporation|corp|zimbabwe|zim)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
}
