import { Prisma } from '@prisma/client';
import { looseDate } from './sources/html';

/**
 * Parser of a table pasted from a browser (the manual route for VFEX and for ZSE when automatic collection is blocked). Pure: no database
 * and never the network. Tab-separated or whitespace-aligned text, flexible header mapping (name or ticker, price, change, volume, sector,
 * currency, date), with hard limits and no formulas or control characters.
 */
export const PASTE_MAX_ROWS = 500;
export const PASTE_MAX_BYTES = 200 * 1024;

export interface PastedRow {
  line: number;
  raw: string;
  name: string;
  /** stem as typed (no suffix), upper case, or null */
  tickerStem: string | null;
  price: Prisma.Decimal;
  change: string | null;
  volume: Prisma.Decimal;
  sector: string | null;
  currency: string | null;
  date: string | null;
}

export interface PasteRejection {
  line: number;
  reason: string;
  raw: string;
}

export interface PasteParse {
  /** data lines seen (blank lines and the header are not counted) */
  rowsRead: number;
  rows: PastedRow[];
  rejected: PasteRejection[];
  /** how the columns were understood, for the preview ("Column 2 is the price") */
  columns: string[];
  headerFound: boolean;
}

export class PasteError extends Error {}

const SYN: Array<[string, RegExp]> = [
  ['ticker', /^(ticker|symbol|code|epic|mnemonic|market code)\b/i],
  ['name', /^(name|company|security|stock|issuer|counter|description)\b/i],
  ['price', /^(price|last|last price|close|closing|closing price|last traded|value|mid)\b/i],
  ['change', /^(change|chg|%\s*change|change %|% chg|movement)\b/i],
  ['volume', /^(volume|vol|shares traded|traded)\b/i],
  ['sector', /^(sector|industry)\b/i],
  ['currency', /^(currency|ccy|cur)\b/i],
  ['date', /^(date|updated|last updated|as of|trade date)\b/i],
];
const fieldOf = (h: string): string | null => SYN.find(([, re]) => re.test(h.trim()))?.[0] ?? null;

const NUMERIC = /^[+-]?[\d]+(?:[\d,]*)(?:\.\d+)?%?$|^[+-]?\.\d+%?$/;

function cleanNumber(v: string): string | null {
  const t = v.trim().replace(/^(zwg|zwl|usd|us\$|\$)\s*/i, '').replace(/\s+/g, '');
  if (!t || !NUMERIC.test(t)) return null;
  return t.replace(/,/g, '').replace(/%$/, '');
}

function splitLine(line: string, tabbed: boolean): string[] {
  if (tabbed) return line.split('\t').map((c) => c.trim());
  const cols = line.split(/\s{2,}/).map((c) => c.trim()).filter((c) => c !== '');
  if (cols.length >= 2) return cols;
  // "Delta Corporation Limited 33.005357 +0.07 156,200": the name, then the numbers
  const m = /^(.*?[A-Za-z)])\s+((?:[+-]?[\d,]*\.?\d+%?\s*)+)$/.exec(line.trim());
  return m ? [m[1]!.trim(), ...m[2]!.trim().split(/\s+/)] : cols;
}

export function parsePaste(text: string, opts: { exchange: 'ZSE' | 'VFEX'; priceInCents: boolean }): PasteParse {
  if (Buffer.byteLength(text, 'utf8') > PASTE_MAX_BYTES) throw new PasteError(`The pasted text is larger than ${PASTE_MAX_BYTES / 1024} KB`);
  // control characters (everything below space except tab, line feed and carriage return, and DEL) are refused outright
  // eslint-disable-next-line no-control-regex
  const bad = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.exec(text);
  if (bad) {
    const line = text.slice(0, bad.index).split(/\r\n|\n|\r/).length;
    throw new PasteError(`The pasted text contains a control character on line ${line}; paste the table as plain text`);
  }
  const lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/);
  const tabbed = lines.some((l) => l.includes('\t'));
  const rows: PastedRow[] = [];
  const rejected: PasteRejection[] = [];
  let map: Record<string, number> | null = null;
  let columns: string[] = [];
  let headerFound = false;
  let rowsRead = 0;
  const seen = new Map<string, number>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim() === '') continue;
    const cells = splitLine(raw, tabbed);
    if (!map) {
      const found: Record<string, number> = {};
      cells.forEach((c, ci) => {
        const f = fieldOf(c);
        if (f && found[f] === undefined) found[f] = ci;
      });
      if ((found.name !== undefined || found.ticker !== undefined) && found.price !== undefined) {
        map = found;
        headerFound = true;
        columns = cells.map((c, ci) => `Column ${ci + 1}: ${Object.entries(found).find(([, v]) => v === ci)?.[0] ?? 'ignored'}`);
        continue;
      }
      // no header: the standard order name, price, change, volume
      map = { name: 0, price: 1, change: 2, volume: 3 };
      columns = ['Column 1: name', 'Column 2: price', 'Column 3: change', 'Column 4: volume'];
    }
    rowsRead += 1;
    if (rowsRead > PASTE_MAX_ROWS) throw new PasteError(`The pasted table has more than ${PASTE_MAX_ROWS} rows; split it and import in parts`);
    const line = i + 1;
    const short = raw.slice(0, 200);
    const reject = (reason: string) => rejected.push({ line, reason, raw: short });
    const bareFormula = cells.find((c) => /^[=@]/.test(c) || (c.length > 1 && /^[+-]/.test(c) && !/^[+-]\s*[\d.,]/.test(c)));
    if (bareFormula !== undefined) {
      reject(`Cell "${bareFormula.slice(0, 40)}" looks like a formula; formulas are not accepted`);
      continue;
    }
    const cell = (f: string) => (map![f] !== undefined ? (cells[map![f]!] ?? '') : '');
    const tickerCell = cell('ticker').trim();
    const nameCell = cell('name').trim();
    if (!tickerCell && !nameCell) {
      reject('No company name or ticker');
      continue;
    }
    let stem: string | null = null;
    if (tickerCell) {
      const m = /^([A-Za-z0-9]{1,10})(?:\.[A-Za-z]{2})?$/.exec(tickerCell);
      if (!m) {
        reject(`Ticker "${tickerCell.slice(0, 20)}" is not valid`);
        continue;
      }
      stem = m[1]!.toUpperCase();
    }
    const px = cleanNumber(cell('price'));
    if (px === null) {
      reject(`Price "${cell('price').slice(0, 20)}" is not a number`);
      continue;
    }
    let price = new Prisma.Decimal(px);
    if (price.lte(0)) {
      reject('Price must be greater than zero');
      continue;
    }
    if (opts.priceInCents) price = price.div(100);
    if (price.gte(new Prisma.Decimal('1000000000000'))) {
      reject('Price is too large');
      continue;
    }
    const volRaw = cell('volume').trim();
    let volume = new Prisma.Decimal(0);
    if (volRaw && volRaw !== '-' && volRaw !== '—') {
      const v = cleanNumber(volRaw);
      if (v === null || v.startsWith('-')) {
        reject(`Volume "${volRaw.slice(0, 20)}" is not a number`);
        continue;
      }
      volume = new Prisma.Decimal(v);
    }
    const cur = cell('currency').trim().toUpperCase();
    if (cur && !/^[A-Z]{3}$/.test(cur)) {
      reject(`Currency "${cur.slice(0, 10)}" is not a 3-letter code`);
      continue;
    }
    const dateRaw = cell('date').trim();
    const date = dateRaw ? looseDate(dateRaw) : null;
    if (dateRaw && !date) {
      reject(`Date "${dateRaw.slice(0, 20)}" is not valid`);
      continue;
    }
    const key = stem ?? nameCell.toLowerCase();
    const dup = seen.get(key);
    if (dup) {
      reject(`Duplicate of line ${dup}`);
      continue;
    }
    seen.set(key, line);
    rows.push({ line, raw: short, name: nameCell, tickerStem: stem, price: price.toDecimalPlaces(6), change: cell('change').trim() || null, volume: volume.toDecimalPlaces(2), sector: cell('sector').trim() || null, currency: cur || null, date });
  }
  if (!rowsRead) throw new PasteError('Nothing to read: paste the price table (with its header row) into the box');
  return { rowsRead, rows, rejected, columns, headerFound };
}
