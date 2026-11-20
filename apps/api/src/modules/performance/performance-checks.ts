import type { Prisma } from '@prisma/client';
import { formatMoney, type PerformanceCheck } from '@nexus/shared';

/** Prices older than this (calendar days before the period end) are reported as stale. */
export const STALE_PRICE_DAYS = 7;
/** A valuation sub-period longer than this makes the modified-Dietz approximation coarse. */
export const LONG_SUBPERIOD_DAYS = 35;

export interface CheckInput {
  currency: string;
  start: string;
  end: string;
  /** valuation points in the window (inclusive) */
  window: { valid: boolean; points: number; hasStart: boolean; hasEnd: boolean; seeded: number; longestSubPeriodDays: number; nearestStart: string | null; nearestEnd: string | null };
  holdings: { total: number; confirmed: number };
  /** OPEN reconciliation exceptions of the portfolio, dated by the reconciliation batch business date */
  openExceptions: Array<{ date: string }>;
  dayEnd: { ref: string; date: string; status: string; open: number } | null;
  flows: {
    externalCount: number;
    externalNet: Prisma.Decimal;
    externalPending: number;
    feeCount: number;
    feeTotal: Prisma.Decimal;
    dividendCount: number;
    dividendTotal: Prisma.Decimal;
    pendingTrades: number;
    unreconciledTrades: number;
  };
  freshness: { checked: number; stale: Array<{ ticker: string; date: string | null; days: number | null }>; unpriced: number };
  benchmark: {
    assigned: { key: string; name: string } | null;
    startStale: number | null;
    endStale: number | null;
    reason: string | null;
    latestIndexDate: string | null;
  };
}

const notAssessed = (key: string, label: string): PerformanceCheck => ({ key, label, state: 'warn', detail: 'Not assessed: the period is not between two stored valuation points.' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The governance checks stored with a lock and shown on the Performance page. Computed from records, never sample text. */
export function buildChecks(i: CheckInput): PerformanceCheck[] {
  const checks: PerformanceCheck[] = [];

  // 1 valuation points at both ends
  {
    const w = i.window;
    if (!w.hasStart || !w.hasEnd) {
      const miss = [!w.hasStart ? `start ${i.start}${w.nearestStart ? ` (nearest valuation date ${w.nearestStart})` : ''}` : null, !w.hasEnd ? `end ${i.end}${w.nearestEnd ? ` (nearest valuation date ${w.nearestEnd})` : ''}` : null].filter(Boolean).join(' and ');
      checks.push({ key: 'valuation-points', label: 'Valuation points at both period ends', state: 'fail', detail: `No valuation point at the period ${miss}. A return can only be struck between two stored valuation points.` });
    } else {
      const notes: string[] = [`Valuation points present at ${i.start} and ${i.end} (${plural(w.points, 'point')} in the period).`];
      let state: PerformanceCheck['state'] = 'ok';
      if (w.longestSubPeriodDays > LONG_SUBPERIOD_DAYS) {
        state = 'warn';
        notes.push(`The longest gap between valuation points is ${w.longestSubPeriodDays} days, so the Dietz approximation is coarse.`);
      }
      if (w.seeded > 0) {
        state = 'warn';
        notes.push(`${plural(w.seeded, 'point')} ${w.seeded === 1 ? 'is a' : 'are'} seeded demonstration value${w.seeded === 1 ? '' : 's'} rather than an administrator or custodian valuation.`);
      }
      checks.push({ key: 'valuation-points', label: 'Valuation points at both period ends', state, detail: notes.join(' ') });
    }
  }

  // 2 positions confirmed
  {
    const { total, confirmed } = i.holdings;
    const ok = total > 0 && confirmed === total;
    checks.push({
      key: 'positions',
      label: 'IBOR positions confirmed',
      state: ok ? 'ok' : 'warn',
      detail: total === 0 ? 'The portfolio has no holdings recorded.' : `${confirmed} of ${total} positions are confirmed${ok ? '' : `; ${total - confirmed} still in draft`}.`,
    });
  }

  // 3 open reconciliation exceptions
  {
    const inPeriod = i.openExceptions.filter((e) => e.date >= i.start && e.date <= i.end).length;
    const other = i.openExceptions.length - inPeriod;
    checks.push({
      key: 'recon-exceptions',
      label: 'Open reconciliation exceptions',
      state: inPeriod > 0 ? 'fail' : other > 0 ? 'warn' : 'ok',
      detail:
        inPeriod > 0
          ? `${plural(inPeriod, 'open exception')} dated inside the period${other ? ` and ${other} outside it` : ''}. Resolve them before the return is locked.`
          : other > 0
            ? `${plural(other, 'open exception')} dated outside the period (none inside it).`
            : 'No open reconciliation exceptions for this portfolio.',
    });
  }

  // 4 custodian cash
  {
    const d = i.dayEnd;
    const good = d && (d.status === 'MATCHED' || d.status === 'RESOLVED') && d.open === 0;
    checks.push({
      key: 'cash',
      label: 'Cash reconciled to the custodian',
      state: good ? 'ok' : 'warn',
      detail: !d ? 'No custodian day-end statement has been reconciled for this portfolio yet.' : good ? `Day-end ${d.date} (${d.ref}) reconciled to the custodian.` : `Day-end ${d.date} (${d.ref}): ${d.status.toLowerCase().replace('_', ' ')}, ${plural(d.open, 'open exception')}.`,
    });
  }

  // 5 flows and fees
  {
    const f = i.flows;
    const parts = [
      f.externalCount
        ? `${plural(f.externalCount, 'external cash flow')} (net ${formatMoney(f.externalNet.toFixed(2), i.currency)}) neutralised in the return, weighted by days outstanding.`
        : 'No external cash flows in the period.',
      f.feeCount ? `${plural(f.feeCount, 'fee posting')} (${formatMoney(f.feeTotal.toFixed(2), i.currency)}) ${f.feeCount === 1 ? 'stays' : 'stay'} inside the return, so it is net of management fees.` : 'No fee postings in the period.',
      f.dividendCount ? `${plural(f.dividendCount, 'dividend')} (${formatMoney(f.dividendTotal.toFixed(2), i.currency)}) ${f.dividendCount === 1 ? 'is' : 'are'} income and ${f.dividendCount === 1 ? 'stays' : 'stay'} inside the return.` : '',
    ].filter(Boolean);
    const issues: string[] = [];
    if (f.externalPending) issues.push(`${plural(f.externalPending, 'external cash flow')} in the period ${f.externalPending === 1 ? 'is' : 'are'} not completed, so the return would change when ${f.externalPending === 1 ? 'it settles' : 'they settle'}.`);
    if (f.pendingTrades) issues.push(`${plural(f.pendingTrades, 'trade')} in the period ${f.pendingTrades === 1 ? 'is' : 'are'} pending settlement.`);
    if (f.unreconciledTrades) issues.push(`${plural(f.unreconciledTrades, 'trade')} in the period ${f.unreconciledTrades === 1 ? 'is' : 'are'} not reconciled to the custodian.`);
    checks.push(i.window.valid ? { key: 'flows', label: 'Flows and fees validated', state: f.externalPending ? 'fail' : issues.length ? 'warn' : 'ok', detail: [...issues, ...parts].join(' ') } : notAssessed('flows', 'Flows and fees validated'));
  }

  // 6 price freshness
  {
    const fr = i.freshness;
    const bad = fr.stale.length + fr.unpriced;
    const list = fr.stale
      .slice(0, 4)
      .map((s) => `${s.ticker} ${s.date ? `${s.days}d old (${s.date})` : 'no price'}`)
      .join(', ');
    checks.push(!i.window.valid ? notAssessed('price-freshness', 'Price freshness of held securities') : {
      key: 'price-freshness',
      label: 'Price freshness of held securities',
      state: bad ? 'warn' : 'ok',
      detail: fr.checked === 0 ? 'No priced securities are held at the period end.' : bad ? `${plural(bad, 'position')} priced more than ${STALE_PRICE_DAYS} days before ${i.end} or without price history${list ? `: ${list}${fr.stale.length > 4 ? ', ...' : ''}` : ''}.` : `All ${plural(fr.checked, 'held security', 'held securities')} have a close within ${STALE_PRICE_DAYS} days of ${i.end}.`,
    });
  }

  // 7 benchmark
  {
    const b = i.benchmark;
    if (!i.window.valid && b.assigned) {
      checks.push(notAssessed('benchmark', 'Benchmark assigned and index data covering the period'));
    } else if (!b.assigned) {
      checks.push({ key: 'benchmark', label: 'Benchmark assigned and index data covering the period', state: 'warn', detail: 'No benchmark is assigned to this portfolio, so there is no benchmark or active return. Assign one under Benchmarks to record it.' });
    } else if (b.reason) {
      checks.push({ key: 'benchmark', label: 'Benchmark assigned and index data covering the period', state: 'fail', detail: `${b.assigned.name}: ${b.reason} Import index levels (Benchmarks) or unassign the benchmark.` });
    } else {
      const stale = Math.max(b.startStale ?? 0, b.endStale ?? 0);
      checks.push({
        key: 'benchmark',
        label: 'Benchmark assigned and index data covering the period',
        state: stale > 0 ? 'warn' : 'ok',
        detail: stale > 0 ? `${b.assigned.name}: index levels are ${stale} day${stale === 1 ? '' : 's'} older than a period end (start ${b.startStale ?? 0}d, end ${b.endStale ?? 0}d).` : `${b.assigned.name}: index levels exist at both period ends${b.latestIndexDate ? ` (data runs to ${b.latestIndexDate})` : ''}.`,
      });
    }
  }

  // 8 composite membership: an explicit "not modelled" warning
  checks.push({
    key: 'composite',
    label: 'Composite membership review',
    state: 'warn',
    detail: 'Composite membership is not modelled: this is the return of one portfolio, not of a composite. Confirm the mandate belongs to the composite it is reported in.',
  });

  return checks;
}
