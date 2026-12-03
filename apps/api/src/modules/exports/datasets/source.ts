import { EXPORT_LIMITS, titleCase, type ExportColumnType } from '@nexus/shared';
import type { Prisma } from '@prisma/client';
import type { ExportChunk, ExportColumn, ExportRow } from '../export.types';

/**
 * Row sources. A dataset never re-implements a filter: it calls the module's own list method (the same call the page makes) and these
 * helpers loop its pages. The page size is larger than the page's own (the services only validate `pageSize` in their controller), so
 * a 1,000-row export is two calls instead of fifty. One query set per page of rows; nothing here queries per row.
 */
export const EXPORT_PAGE_SIZE = 500;

interface PagedResult<R> {
  data: R[];
  meta: { total: number };
}

/**
 * Pages through `fetch` until the filtered result is exhausted. Offset paging over a table that other users are writing to can show a
 * row twice (a new row pushes it onto the next page), so a row whose `id` was already exported is skipped.
 */
export async function* pagedSource<R extends { id?: string }>(opts: {
  fetch: (page: number, pageSize: number) => Promise<PagedResult<R>>;
  map: (r: R) => ExportRow;
  pageSize?: number;
}): AsyncGenerator<ExportChunk, void, void> {
  const pageSize = opts.pageSize ?? EXPORT_PAGE_SIZE;
  const seen = new Set<string>();
  for (let page = 1; ; page += 1) {
    const res = await opts.fetch(page, pageSize);
    const rows: ExportRow[] = [];
    for (const r of res.data) {
      if (r.id) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
      }
      rows.push(opts.map(r));
    }
    yield { rows, total: page === 1 ? res.meta.total : undefined };
    if (res.data.length < pageSize || page * pageSize >= res.meta.total) return;
  }
}

/** A source whose service returns the whole filtered result at once (limits, benchmarks, runbook, role matrix). */
export async function* wholeSource<R>(load: () => Promise<R[]>, map: (r: R) => ExportRow | ExportRow[]): AsyncGenerator<ExportChunk, void, void> {
  const rows = (await load()).flatMap((r) => {
    const m = map(r);
    return Array.isArray(m) ? m : [m];
  });
  yield { rows, total: rows.length };
}

/**
 * Every row of a paged list in memory, for the few registers whose page filters rows in the browser (so a SQL filter cannot reproduce them).
 * Bounded: one row past the export cap is read, which the runner turns into the 413.
 */
export async function loadAll<R>(fetch: (page: number, pageSize: number) => Promise<PagedResult<R>>, limit = EXPORT_LIMITS.maxRows + 1): Promise<R[]> {
  const out: R[] = [];
  for (let page = 1; out.length < limit; page += 1) {
    const res = await fetch(page, EXPORT_PAGE_SIZE);
    out.push(...res.data);
    if (res.data.length < EXPORT_PAGE_SIZE || page * EXPORT_PAGE_SIZE >= res.meta.total) break;
  }
  return out.slice(0, limit);
}

const KEY_CONCURRENCY = 6;

/**
 * One list per key (the cash tabs are per account: with no account chosen the export covers every account). The first page of every key
 * is fetched up front, a few at a time, so the total is known before the first byte; the rest of each key follows in order.
 */
export async function* perKeySource<K, R extends { id?: string }>(opts: {
  keys: () => Promise<K[]>;
  fetch: (key: K, page: number, pageSize: number) => Promise<PagedResult<R>>;
  map: (r: R, key: K) => ExportRow;
  pageSize?: number;
}): AsyncGenerator<ExportChunk, void, void> {
  const pageSize = opts.pageSize ?? EXPORT_PAGE_SIZE;
  const keys = await opts.keys();
  if (!keys.length) {
    yield { rows: [], total: 0 };
    return;
  }
  const firsts: Array<PagedResult<R>> = [];
  for (let i = 0; i < keys.length; i += KEY_CONCURRENCY) {
    firsts.push(...(await Promise.all(keys.slice(i, i + KEY_CONCURRENCY).map((k) => opts.fetch(k, 1, pageSize)))));
  }
  const total = firsts.reduce((a, f) => a + f.meta.total, 0);
  let first = true;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    const seen = new Set<string>();
    const emit = (res: PagedResult<R>): ExportRow[] => {
      const rows: ExportRow[] = [];
      for (const r of res.data) {
        if (r.id) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
        }
        rows.push(opts.map(r, key));
      }
      return rows;
    };
    let res = firsts[i]!;
    for (let page = 1; ; page += 1) {
      yield { rows: emit(res), total: first ? total : undefined };
      first = false;
      if (res.data.length < pageSize || page * pageSize >= res.meta.total) break;
      res = await opts.fetch(key, page + 1, pageSize);
    }
  }
}

// ── small mapping helpers ────────────────────────────────────────────────────

export const col = (key: string, header: string, type: ExportColumnType = 'text', width?: number, pdf?: boolean): ExportColumn => ({ key, header, type, ...(width ? { width } : {}), ...(pdf === false ? { pdf: false } : {}) });

/** A column left out of the PDF (CSV and Excel keep it). */
export const wide = (key: string, header: string, type: ExportColumnType = 'text', width?: number): ExportColumn => col(key, header, type, width, false);

/** The label of an enum value, or the value in sentence case when the label map has no entry (a status added later still prints). */
export const label = (map: Record<string, string>, v: string | null | undefined): string | null => (v ? (map[v] ?? titleCase(v)) : null);

/** A Prisma Decimal, a decimal string or a number as a plain decimal string (null stays null). */
export const dec = (v: Prisma.Decimal | string | number | null | undefined): string | null => (v === null || v === undefined ? null : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : v.toFixed());

export const yesNo = (b: boolean | null | undefined): string | null => (b === null || b === undefined ? null : b ? 'Yes' : 'No');

/** Joins non-empty parts. */
export const joinParts = (parts: Array<string | null | undefined>, sep = '; '): string | null => {
  const p = parts.filter((x): x is string => !!x);
  return p.length ? p.join(sep) : null;
};
