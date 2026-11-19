import { currencySymbol } from '@nexus/shared';

/** "US$ 7.20m" (reference screenshot style for cards, waterfall and chart footer). Small values fall back to "k". */
export function usdM(value: number | string | null | undefined, currency = 'USD', opts?: { signed?: boolean }): string {
  const n = typeof value === 'string' ? Number(value) : value;
  if (n == null || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const body = abs >= 100_000 || abs === 0 ? `${(abs / 1e6).toFixed(2)}m` : abs >= 1000 ? `${(abs / 1e3).toFixed(0)}k` : abs.toFixed(0);
  const sign = n < 0 ? '−' : opts?.signed && n > 0 ? '+' : '';
  return `${sign}${currencySymbol(currency)} ${body}`.replace('  ', ' ');
}

/** Plain-number axis tick in millions ("1.2"). */
export const tickM = (v: number): string => (v / 1e6).toFixed(1);

/** Download rows as a CSV file in the browser. Cells are quoted; formulas are neutralised. */
export function downloadCsv(filename: string, header: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const cell = (v: string | number | null | undefined): string => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const csv = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
