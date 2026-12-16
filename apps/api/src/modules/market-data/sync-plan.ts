import { Prisma } from '@prisma/client';
import { dateOnly, toISODate } from '../../common/decimal';
import { harareDate, normaliseName } from './sources/html';
import { precedenceOf, type Exchange, type SourceRow } from './sources/types';

/**
 * The pure decision step of a market data run (no database, no network): given the rows of every source, the securities master and the
 * stored bars of the wanted dates, it decides what to create, update and insert. The sync service reads the inputs in two queries and
 * writes the result in a few bulk statements, so the cost does not grow with the number of securities.
 *
 * Rules, in order:
 *  1. one row per source, ticker and date (the last one wins inside a source);
 *  2. a row without a ticker is matched to the master by exact normalised company name, otherwise dropped with a warning (never creates);
 *  3. for the same ticker and date the source with the best precedence wins (ZSE website, African Markets, African Financials, afx.kwayisi.org);
 *     a loser that is more than `discrepancyPct` away from the winner is recorded as a discrepancy;
 *  4. CURRENCY RULE: a source never changes the currency of an existing security; a row quoted in another currency is skipped and listed
 *     under `conflicts` for a person to resolve;
 *  5. a stored bar of the same day written by a higher-precedence source is never replaced (a discrepancy is recorded when it disagrees);
 *  6. unchanged rows are true no-ops.
 */

export interface ExistingSecurity {
  id: string;
  ticker: string;
  name: string;
  exchange: string | null;
  currency: string;
  sector: string | null;
  isActive: boolean;
  priceDate: Date;
  lastPrice: Prisma.Decimal;
  priceSource: string;
  lastSeenAt: Date | null;
  missedSyncs: number;
  assetClass: string;
}

export interface PriorBar {
  id: string;
  securityId: string;
  date: Date;
  open: Prisma.Decimal;
  high: Prisma.Decimal;
  low: Prisma.Decimal;
  close: Prisma.Decimal;
  volume: Prisma.Decimal;
  source: string;
}

export interface PlanInput {
  sourceKey: string;
  rows: SourceRow[];
}

export interface Conflict {
  ticker: string;
  name: string;
  existingCurrency: string;
  sourceCurrency: string;
  sourcePrice: string;
  source: string;
}

export interface Discrepancy {
  ticker: string;
  date: string;
  kept: { source: string; price: string };
  other: { source: string; price: string };
  diffPct: number;
  note: string;
}

export interface RowDecision {
  ticker: string;
  name: string;
  exchange: Exchange;
  currency: string;
  price: string;
  volume: string;
  quoteDate: string;
  sourceKey: string;
  status: 'NEW' | 'UPDATE' | 'UNCHANGED' | 'CONFLICT' | 'KEPT_HIGHER';
  existingCurrency?: string;
  existingPrice?: string;
}

export interface SecurityUpdate {
  id: string;
  name: string;
  exchange: string;
  sector: string | null;
  promote: boolean;
  lastPrice: string;
  priceDate: string;
  priceSource: string;
}

export interface SourceStats {
  rowsRead: number;
  securitiesCreated: number;
  securitiesUpdated: number;
  pricesInserted: number;
  pricesUpdated: number;
  conflicts: number;
  perExchange: Partial<Record<Exchange, { read: number; written: number; created: number }>>;
}

export interface Plan {
  rows: Array<SourceRow & { ticker: string; sourceKey: string }>;
  creates: Map<string, Prisma.SecurityCreateManyInput>;
  secUpdates: Map<string, SecurityUpdate>;
  priceInserts: Array<{ ticker: string; securityId: string | null; row: SourceRow; sourceKey: string }>;
  priceUpdates: Array<{ id: string; row: SourceRow; sourceKey: string }>;
  /** Existing securities that some source listed in this run (any row, even a conflict or a lower-precedence one). */
  seenIds: Set<string>;
  conflicts: Conflict[];
  discrepancies: Discrepancy[];
  warnings: string[];
  rejected: Array<{ source: string; reason: string }>;
  decisions: RowDecision[];
  stats: Map<string, SourceStats>;
  asOf: string | null;
}

const emptyStats = (): SourceStats => ({ rowsRead: 0, securitiesCreated: 0, securitiesUpdated: 0, pricesInserted: 0, pricesUpdated: 0, conflicts: 0, perExchange: {} });
const ex = (s: SourceStats, e: Exchange) => (s.perExchange[e] ??= { read: 0, written: 0, created: 0 });

/** Rows that carry a ticker, name-matched ones included. Rows that cannot be matched are dropped with a warning. */
export function resolveRows(inputs: PlanInput[], securities: ExistingSecurity[], warnings: string[]): Array<SourceRow & { ticker: string; sourceKey: string }> {
  const byName = new Map<string, ExistingSecurity | null>();
  for (const s of securities) {
    const k = `${s.exchange ?? ''}|${normaliseName(s.name)}`;
    byName.set(k, byName.has(k) ? null : s);
  }
  const out: Array<SourceRow & { ticker: string; sourceKey: string }> = [];
  for (const inp of inputs) {
    const last = new Map<string, SourceRow & { ticker: string; sourceKey: string }>();
    for (const r of inp.rows) {
      let ticker = r.ticker;
      if (!ticker) {
        const hit = byName.get(`${r.exchange}|${normaliseName(r.name)}`);
        if (!hit) {
          warnings.push(`${inp.sourceKey}: "${r.name}" has no ticker on the page and does not match one security by name; skipped`);
          continue;
        }
        ticker = hit.ticker;
      }
      last.set(`${ticker}|${r.quoteDate}`, { ...r, ticker, sourceKey: inp.sourceKey });
    }
    out.push(...last.values());
  }
  return out;
}

const pctDiff = (a: Prisma.Decimal, b: Prisma.Decimal): number => (b.isZero() ? 0 : Math.round(a.sub(b).abs().div(b).mul(100).toNumber() * 100) / 100);

export function planRun(rows: Array<SourceRow & { ticker: string; sourceKey: string }>, securities: ExistingSecurity[], prior: PriorBar[], opts: { discrepancyPct: number; now: Date }): Plan {
  const plan: Plan = { rows, creates: new Map(), secUpdates: new Map(), priceInserts: [], priceUpdates: [], seenIds: new Set(), conflicts: [], discrepancies: [], warnings: [], rejected: [], decisions: [], stats: new Map(), asOf: null };
  const stat = (k: string) => {
    let s = plan.stats.get(k);
    if (!s) plan.stats.set(k, (s = emptyStats()));
    return s;
  };
  const existingByTicker = new Map(securities.map((x) => [x.ticker, x]));
  const priorByKey = new Map(prior.map((x) => [`${x.securityId}|${toISODate(x.date)}`, x]));
  const today = harareDate(opts.now);

  // 1. future dates are dropped; count what each source read
  const valid = rows.filter((r) => {
    if (r.quoteDate > today) {
      plan.rejected.push({ source: r.sourceKey, reason: `${r.ticker}: date ${r.quoteDate} is in the future` });
      return false;
    }
    const s = stat(r.sourceKey);
    s.rowsRead += 1;
    ex(s, r.exchange).read += 1;
    const sec = existingByTicker.get(r.ticker);
    if (sec) plan.seenIds.add(sec.id);
    return true;
  });
  plan.asOf = valid.reduce<string | null>((a, r) => (!a || r.quoteDate > a ? r.quoteDate : a), null);

  // 2. winner per ticker and date, discrepancies for the others
  const groups = new Map<string, typeof valid>();
  for (const r of valid) {
    const k = `${r.ticker}|${r.quoteDate}`;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const winners: typeof valid = [];
  let mixedCurrency = 0;
  for (const g of groups.values()) {
    const sorted = [...g].sort((a, b) => precedenceOf(a.rawSource) - precedenceOf(b.rawSource));
    const w = sorted[0]!;
    winners.push(w);
    for (const o of sorted.slice(1)) {
      if (o.currency !== w.currency) {
        mixedCurrency += 1;
        continue;
      }
      const d = pctDiff(o.close, w.close);
      if (d > opts.discrepancyPct) {
        plan.discrepancies.push({
          ticker: w.ticker,
          date: w.quoteDate,
          kept: { source: w.rawSource, price: w.close.toString() },
          other: { source: o.rawSource, price: o.close.toString() },
          diffPct: d,
          note: `${o.rawSource} differs from ${w.rawSource} by ${d}% (limit ${opts.discrepancyPct}%); the higher-precedence price is kept`,
        });
      }
    }
  }
  if (mixedCurrency) plan.warnings.push(`${mixedCurrency} ticker${mixedCurrency === 1 ? '' : 's'} quoted in different currencies by different sources; the higher-precedence quote was used`);

  // 3. decisions, oldest date first so the newest row becomes the master record
  const ordered = [...winners].sort((x, y) => (x.quoteDate < y.quoteDate ? -1 : x.quoteDate > y.quoteDate ? 1 : 0));
  const conflictSeen = new Set<string>();
  for (const r of ordered) {
    const s = stat(r.sourceKey);
    const existing = existingByTicker.get(r.ticker);
    const R = precedenceOf(r.rawSource);
    const base: Omit<RowDecision, 'status'> = { ticker: r.ticker, name: r.name || existing?.name || r.ticker, exchange: r.exchange, currency: r.currency, price: r.close.toString(), volume: r.volume.toString(), quoteDate: r.quoteDate, sourceKey: r.sourceKey, existingCurrency: existing?.currency, existingPrice: existing?.lastPrice.toString() };

    if (existing && existing.currency !== r.currency) {
      // Never overwrite the currency (or the price scale) of a security that already exists: portfolios hold it in that currency.
      const ck = `${r.ticker}|${r.sourceKey}`;
      if (!conflictSeen.has(ck)) {
        conflictSeen.add(ck);
        plan.conflicts.push({ ticker: r.ticker, name: existing.name, existingCurrency: existing.currency, sourceCurrency: r.currency, sourcePrice: r.close.toString(), source: r.rawSource });
        s.conflicts += 1;
      }
      plan.decisions.push({ ...base, status: 'CONFLICT' });
      continue;
    }

    if (!existing) {
      if (!r.name.trim()) {
        plan.warnings.push(`${r.ticker}: the source gives no company name; not created`);
        continue;
      }
      const wasQueued = plan.creates.has(r.ticker);
      plan.creates.set(r.ticker, {
        ticker: r.ticker,
        name: r.name,
        assetClass: 'EQUITY',
        currency: r.currency,
        exchange: r.exchange,
        sector: r.sector,
        isActive: true,
        lastPrice: r.close,
        priceDate: dateOnly(r.quoteDate),
        priceSource: r.rawSource,
        lastSeenAt: opts.now,
        missedSyncs: 0,
      });
      plan.priceInserts.push({ ticker: r.ticker, securityId: null, row: r, sourceKey: r.sourceKey });
      if (!wasQueued) {
        s.securitiesCreated += 1;
        ex(s, r.exchange).created += 1;
      }
      s.pricesInserted += 1;
      ex(s, r.exchange).written += 1;
      plan.decisions.push({ ...base, status: 'NEW' });
      continue;
    }

    // existing security, same currency
    const existingPriceDate = existing.priceDate ? toISODate(existing.priceDate) : null;
    const masterRank = precedenceOf(existing.priceSource);
    // the master price moves to a newer date from any source, and within the same date only to a source that is at least as authoritative
    const promote = !existingPriceDate || existingPriceDate < r.quoteDate || (existingPriceDate === r.quoteDate && masterRank >= R);
    const masterDiffers = !existing.lastPrice.eq(r.close) || existingPriceDate !== r.quoteDate || existing.priceSource !== r.rawSource;
    // names, exchange and sector are only changed by a source at least as authoritative as the one that last wrote the security, and never by the
    // lowest-precedence aggregator (afx.kwayisi.org): it may only FILL a missing sector or exchange, so a rename does not flip between sources
    // (a `fillOnly` source, such as the Mansa API with its upper-case names, names only the securities it creates)
    const mayDescribe = r.fillOnly !== true && masterRank >= R && R <= 3;
    const newName = mayDescribe && r.name.trim() ? r.name : existing.name;
    const newExchange = mayDescribe || !existing.exchange ? r.exchange : existing.exchange;
    const newSector = mayDescribe && r.sector ? r.sector : (existing.sector ?? r.sector ?? null);
    const describeChanged = newName !== existing.name || newExchange !== existing.exchange || (newSector ?? null) !== (existing.sector ?? null);
    if (describeChanged || !existing.isActive || (promote && masterDiffers)) {
      const prev = plan.secUpdates.get(existing.id);
      if (!prev) s.securitiesUpdated += 1;
      plan.secUpdates.set(existing.id, { id: existing.id, name: newName, exchange: newExchange, sector: newSector, promote, lastPrice: r.close.toString(), priceDate: r.quoteDate, priceSource: r.rawSource });
    }

    const bar = priorByKey.get(`${existing.id}|${r.quoteDate}`);
    if (!bar) {
      plan.priceInserts.push({ ticker: r.ticker, securityId: existing.id, row: r, sourceKey: r.sourceKey });
      s.pricesInserted += 1;
      ex(s, r.exchange).written += 1;
      plan.decisions.push({ ...base, status: 'NEW' });
    } else if (precedenceOf(bar.source) < R) {
      const d = pctDiff(r.close, bar.close);
      if (d > opts.discrepancyPct) {
        plan.discrepancies.push({
          ticker: r.ticker,
          date: r.quoteDate,
          kept: { source: bar.source, price: bar.close.toString() },
          other: { source: r.rawSource, price: r.close.toString() },
          diffPct: d,
          note: `${r.rawSource} differs from the stored ${bar.source} price by ${d}% (limit ${opts.discrepancyPct}%); the stored higher-precedence price is kept`,
        });
      }
      plan.decisions.push({ ...base, status: 'KEPT_HIGHER' });
    } else {
      // A source that publishes only a close (no open, high, low) is read several times a day (the Mansa API every 30 minutes). Keep what the
      // earlier readings of that day established instead of flattening the bar: the open stays the day's first reading and the high and low
      // widen with every reading, so the stored bar becomes a real candle. Two exceptions keep a feed disagreement from drawing a fake range:
      // a bar written by ANOTHER source is merged only when it already has a range (open, high and low not all equal), never when it is flat.
      const closeOnly = r.open == null && r.high == null && r.low == null;
      const ranged = !bar.high.eq(bar.low) || !bar.open.eq(bar.close);
      const merge = closeOnly && (bar.source === r.rawSource || ranged);
      const o = r.open ?? (merge ? bar.open : r.close);
      const h = r.high ?? (merge ? Prisma.Decimal.max(bar.high, r.close) : r.close);
      const l = r.low ?? (merge ? Prisma.Decimal.min(bar.low, r.close) : r.close);
      const same = bar.open.eq(o) && bar.high.eq(h) && bar.low.eq(l) && bar.close.eq(r.close) && bar.volume.eq(r.volume) && bar.source === r.rawSource;
      if (same) plan.decisions.push({ ...base, status: 'UNCHANGED' });
      else {
        plan.priceUpdates.push({ id: bar.id, row: { ...r, open: o, high: h, low: l }, sourceKey: r.sourceKey });
        s.pricesUpdated += 1;
        ex(s, r.exchange).written += 1;
        plan.decisions.push({ ...base, status: 'UPDATE' });
      }
    }
  }
  return plan;
}
