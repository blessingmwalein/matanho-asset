import type { QueryClient } from '@tanstack/react-query';
import { formatDate, formatMoney, formatNumber, type ExpectedMovementView, type JournalSource, type LedgerJournalView } from '@nexus/shared';
import { PORTFOLIO_QUERY_KEYS } from '@/components/features/portfolios/types';

/* Cash & Ledgers: query keys, tolerant response readers, exact-cents arithmetic and CAT time helpers.
 * Contract: packages/shared/src/schemas/cash.ts, routes under /cash (docs/WAVE2.md). */

export const CASH_ROOT = ['cash'] as const;
export const CASH_KEYS = {
  accounts: ['cash', 'accounts'] as const,
  position: (id: string, asOf?: string) => ['cash', 'position', id, asOf ?? 'now'] as const,
  ledger: (id: string, params: object) => ['cash', 'ledger', id, params] as const,
  journal: (id: string) => ['cash', 'journal', id] as const,
  reservations: (id: string, status?: string) => ['cash', 'reservations', id, status ?? 'all'] as const,
  expected: (id: string) => ['cash', 'expected', id] as const,
  holds: (id: string) => ['cash', 'holds', id] as const,
  withdrawals: (id: string, status?: string) => ['cash', 'withdrawals', id, status ?? 'all'] as const,
  statements: (id: string) => ['cash', 'statements', id] as const,
  statement: (id: string) => ['cash', 'statement', id] as const,
  investorBank: (investorId: string) => ['cash', 'investor-bank', investorId] as const,
};

/** Every cash read refetches, the sidebar badge refreshes, and (when cash was booked) the portfolio views that show the CASH holding. */
export function invalidateCash(qc: QueryClient, opts?: { booked?: boolean }) {
  void qc.invalidateQueries({ queryKey: CASH_ROOT });
  void qc.invalidateQueries({ queryKey: ['nav-counts'] });
  if (opts?.booked) for (const k of PORTFOLIO_QUERY_KEYS) void qc.invalidateQueries({ queryKey: k });
}

export type CashTab = 'ledger' | 'reservations' | 'expected' | 'statements' | 'holds' | 'withdrawals';
export const CASH_TABS: ReadonlyArray<{ key: CashTab; label: string }> = [
  { key: 'ledger', label: 'Cash Ledger' },
  { key: 'reservations', label: 'Reservations' },
  { key: 'expected', label: 'Expected Cash' },
  { key: 'statements', label: 'Statement Imports' },
  { key: 'holds', label: 'Holds' },
  { key: 'withdrawals', label: 'Withdrawals' },
];
export const isCashTab = (v: string | null): v is CashTab => !!v && CASH_TABS.some((t) => t.key === v);

/** List endpoints may answer a bare array or the paged shape `{ data, meta }`; read both. */
export function rowsOf<T>(r: unknown): T[] {
  if (Array.isArray(r)) return r as T[];
  const d = (r as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(d) ? (d as T[]) : [];
}

/* ── exact cents (money in payloads is a decimal string; never add floats) ─────────────────────────── */
export function toCents(v: string | number | null | undefined): bigint {
  if (v === null || v === undefined || v === '') return 0n;
  const s = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? BigInt(Math.round(n * 100)) : 0n;
  }
  const neg = s.startsWith('-');
  const [i = '0', f = ''] = (neg ? s.slice(1) : s).split('.');
  const cents = BigInt(i) * 100n + BigInt(`${f}00`.slice(0, 2));
  return neg ? -cents : cents;
}
export function fromCents(c: bigint): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
}
export const sumCents = (xs: Array<string | number | null | undefined>): bigint => xs.reduce<bigint>((a, x) => a + toCents(x), 0n);
export const isNeg = (v: string | number | null | undefined) => toCents(v) < 0n;
export const isZero = (v: string | number | null | undefined) => toCents(v) === 0n;

/* ── money text (always the record's own currency: cash is never converted) ────────────────────────── */
export const money = (v: string | number | null | undefined, currency: string) => formatMoney(v, currency, { native: true });
/** "+US$ 480.00" / "−US$ 3,005.00" */
export function signedMoney(v: string | number | null | undefined, currency: string, plus = true): string {
  const c = toCents(v);
  if (c === 0n) return money(0, currency);
  return `${c > 0n ? (plus ? '+' : '') : ''}${money(v, currency)}`;
}
/** Ledger-table style: "USD 3,005.00", "−USD 3,005.00" (the code, as on the reference screen). */
export function codeAmount(v: string | number | null | undefined, currency: string, plus = false): string {
  const c = toCents(v);
  const abs = formatNumber(fromCents(c < 0n ? -c : c), 2);
  return `${c < 0n ? '−' : plus && c > 0n ? '+' : ''}${currency} ${abs}`;
}

/* ── CAT time ─────────────────────────────────────────────────────────────────────────────────────── */
const TZ = 'Africa/Harare';
/** Today in CAT as YYYY-MM-DD. */
export function catToday(now = new Date()): string {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** "15:02:11" (CAT) */
export function catTime(iso: string | null | undefined, seconds = false): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: false }).format(d);
}
/** "26 Aug 2026, 15:26 CAT" */
export function catDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(d);
  return `${date}, ${catTime(iso)} CAT`;
}
/** Whether an instant falls on today's CAT calendar day. */
export const sameCatDay = (iso: string | null | undefined, today = catToday()) => !!iso && catToday(new Date(iso)) === today;

/* ── labels ───────────────────────────────────────────────────────────────────────────────────────── */
/** "Chipo Dube" → "C. Dube" (as on the reference screen). */
export function shortName(name: string | null | undefined): string {
  const n = (name ?? '').trim();
  if (!n) return '—';
  const parts = n.split(/\s+/);
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]![0]!.toUpperCase()}. ${parts.slice(1).join(' ')}`;
}

/** Two-line "source event" cell: `ORD-000022 BUY_SETTLEMENT` → ["ORD-000022", "BUY_SETTLEMENT"]; otherwise the source reference over the source code. */
export function sourceEvent(j: Pick<LedgerJournalView, 'sourceRef' | 'source' | 'description'>): [string, string] {
  const ref = (j.sourceRef ?? '').trim();
  const rev = /^REVERSAL OF (\S+)$/.exec(ref);
  if (rev) return [rev[1]!, 'REVERSAL'];
  if (ref.includes(' ')) {
    const [a, ...rest] = ref.split(/\s+/);
    return [a!, rest.join(' ')];
  }
  return [ref || j.description || '—', j.source];
}

export const RECON_LABEL: Record<LedgerJournalView['reconStatus'], string> = { MATCHED: 'Matched', SUGGESTED: 'Suggested', UNMATCHED: 'Unmatched external' };

/** Counter-account of a manual journal (see JOURNAL_TEMPLATES and the posting rules in docs/WAVE2.md). */
export function manualCounterAccount(source: JournalSource): 'CLIENT_FUNDS_CONTROL' | 'DIVIDEND_INCOME' | 'BANK_FEES' | 'ADJUSTMENT' {
  if (source === 'DIVIDEND') return 'DIVIDEND_INCOME';
  if (source === 'EXTERNAL_FEE') return 'BANK_FEES';
  if (source === 'MANUAL_ADJUSTMENT') return 'ADJUSTMENT';
  return 'CLIENT_FUNDS_CONTROL';
}

export const EXPECTED_KIND_LABEL: Record<ExpectedMovementView['kind'], string> = {
  FUTURE_JOURNAL: 'Future-dated journal',
  UNSETTLED_TRADE: 'Unsettled trade',
  PENDING_WITHDRAWAL: 'Pending withdrawal',
  PENDING_JOURNAL: 'Pending journal',
};

export const fmtDate = formatDate;
