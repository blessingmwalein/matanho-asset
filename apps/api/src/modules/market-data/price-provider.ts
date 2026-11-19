import { BadRequestException } from '@nestjs/common';
import { PRICE_CSV_COLUMNS } from '@nexus/shared';

/** One price row exactly as a provider delivered it (text). The import service validates the values. */
export interface RawPriceRow {
  /** 1-based line in the source (the header is line 1) */
  line: number;
  raw: string;
  ticker: string;
  date: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

export interface PriceRejection {
  line: number;
  reason: string;
  raw: string;
}

export interface ProviderRead {
  /** data rows seen (blank lines are not counted) */
  rowsRead: number;
  rows: RawPriceRow[];
  rejected: PriceRejection[];
}

/**
 * Where prices come from. Today a CSV that someone uploads (`CsvPriceProvider`); a licensed feed would implement the
 * same interface and hand the service the same raw rows, so validation, upsert, alerts and audit stay identical.
 */
export interface PriceProvider {
  readonly id: string;
  readonly label: string;
  read(payload: string): ProviderRead;
}

/** Splits one CSV line honouring double quotes ("a,b" and "" escapes). */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const REQUIRED = PRICE_CSV_COLUMNS.filter((c) => c !== 'volume');

/** CSV: header row required, columns `ticker,date,open,high,low,close,volume` (volume optional, any column order). */
export class CsvPriceProvider implements PriceProvider {
  readonly id = 'csv';
  readonly label = 'CSV import';

  read(payload: string): ProviderRead {
    const lines = payload.replace(/^﻿/, '').split(/\r\n|\n|\r/);
    let headerAt = lines.findIndex((l) => l.trim() !== '');
    if (headerAt < 0) throw new BadRequestException('The CSV is empty. Expected a header row: ticker,date,open,high,low,close,volume');
    const header = splitCsvLine(lines[headerAt]!).map((h) => h.toLowerCase());
    const index = new Map<string, number>();
    header.forEach((h, i) => {
      if (!index.has(h)) index.set(h, i);
    });
    const missing = REQUIRED.filter((c) => !index.has(c));
    if (missing.length) throw new BadRequestException(`The first row must be a header with these columns: ${PRICE_CSV_COLUMNS.join(',')}. Missing: ${missing.join(', ')}.`);

    const rows: RawPriceRow[] = [];
    const rejected: PriceRejection[] = [];
    let rowsRead = 0;
    headerAt += 1;
    for (let i = headerAt; i < lines.length; i++) {
      const raw = lines[i]!;
      if (raw.trim() === '') continue;
      rowsRead += 1;
      const line = i + 1;
      const cells = splitCsvLine(raw);
      if (cells.length < header.length) {
        rejected.push({ line, reason: `Expected ${header.length} columns, found ${cells.length}`, raw: raw.slice(0, 200) });
        continue;
      }
      const at = (c: string) => (index.has(c) ? (cells[index.get(c)!] ?? '') : '');
      rows.push({ line, raw: raw.slice(0, 200), ticker: at('ticker'), date: at('date'), open: at('open'), high: at('high'), low: at('low'), close: at('close'), volume: at('volume') });
    }
    return { rowsRead, rows, rejected };
  }
}

export const PRICE_CSV_TEMPLATE = `${PRICE_CSV_COLUMNS.join(',')}\nDLTA.ZW,2026-11-18,0.1830,0.1860,0.1815,0.1845,1250000\n`;
