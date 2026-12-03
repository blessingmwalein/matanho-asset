import { formatDate, formatDateTime, formatMoney, formatPercent, formatPrice, formatQuantity, SIMPLIFIED_VALUATION_NOTICE } from '@nexus/shared';

/**
 * "Fees and charges" section contract (NX-014). Built from RELEASED NAV runs and COMPLETED FEE transactions by
 * `reports/statement-fees.ts`; this file only PRESENTS it. Every amount is a decimal string in the portfolio currency
 * (`currency`, never converted); dates are YYYY-MM-DD (calendar dates, Africa/Harare) or ISO instants (printed in CAT).
 * `renderFeesSection` is self-contained (its own CSS block, FEES_STYLE) so the client's statement template can restyle it.
 */
export interface StatementFeeRun {
  /** NAV-2026-10-30.2 */
  ref: string;
  version: number;
  valuationDate: string;
  /** First day the run's fee figures cover (the day after the previous NAV date); null when the run has no previous NAV. */
  coversFrom: string | null;
  releasedAt: string | null;
  policyVersion: number | null;
  policyPct: string | null;
  /** NavRun.periodAccrual: management fee accrued over the run's window. */
  managementFeeAccrued: string;
  /** NavRun.feesPaid: COMPLETED FEE transactions in the window (already out of cash). */
  feesPaid: string;
  /** NavRun.feesSettled: the part of feesPaid that settled the accrued management fee (not a second charge). */
  feesSettled: string;
  /** feesPaid - feesSettled. */
  otherFees: string;
  /** managementFeeAccrued + otherFees = minus the run's fees and accruals line in the NAV bridge. */
  totalCharged: string;
  /** NavRun.accruedFees: management fee accrued and not yet paid at the valuation date. */
  accruedFeesAtDate: string;
}
export interface StatementFeeLine {
  date: string;
  ref: string;
  description: string;
  amount: string;
  /** The released NAV run whose window contains the transaction; null when none does. */
  runRef: string | null;
  effect: 'SETTLES_ACCRUAL' | 'PARTLY_SETTLES_ACCRUAL' | 'CHARGED' | 'TRANSACTION_ONLY';
  effectNote: string;
}
export interface StatementFeePolicy {
  version: number;
  status: string;
  managementFeePct: string;
  performanceFeePct: string;
  basisLabel: string;
  effectiveFrom: string;
  /** ISO instant the policy was approved. */
  approvedAt: string | null;
}
export interface StatementFeesSection {
  portfolio: { ref: string; name: string };
  currency: string;
  periodStart: string;
  periodEnd: string;
  hasReleasedNav: boolean;
  runs: StatementFeeRun[];
  /** Column totals of `runs` (exact decimal sums). */
  runTotals: { managementFeeAccrued: string; feesPaid: string; feesSettled: string; totalCharged: string };
  /** Sum of the runs' management fee accrued; null when the period has no released NAV (not confirmed). */
  managementFee: string | null;
  performanceFee: string;
  performanceNote: string | null;
  /** Sum of the runs' feesPaid - feesSettled. */
  otherFeesInRuns: string;
  /** COMPLETED FEE transactions of the period that no released NAV run covers. */
  transactionFees: string;
  totalPeriod: string;
  sinceInception: { total: string; basis: string };
  /** Accrued management fee not yet paid at the last released NAV on or before the reporting date. */
  accruedUnpaid: { amount: string; asOf: string; runRef: string } | null;
  transactions: StatementFeeLine[];
  policy: StatementFeePolicy | null;
  policyNote: string | null;
  /** `amount` is the sum of the runs' fees-and-accruals bridge line (zero or negative). */
  bridge: { amount: string; chargedFromRuns: string; difference: string; reconciles: boolean } | null;
  /** Integrity findings shown to the reviewer (a recorded figure that disagrees with its inputs). */
  flags: string[];
  notes: string[];
}

/**
 * Pure HTML renderers for investor-facing documents. They return a COMPLETE, self-contained,
 * printable document (inline CSS only, no scripts, no external assets), in the "paper" style of
 * client-portal.html (Matanho letterhead, hairline tables). Used by the seed and by the reports module:
 * the generated HTML is frozen into DocumentVersion bytes, so it must never depend on live data.
 *
 * Money arguments accept numbers or numeric strings (API Decimals serialise as strings); they are
 * formatted for display only.
 */

type Num = string | number | null | undefined;

export interface StatementInput {
  /** Document reference printed in the letterhead (e.g. STM-BGF-2026-09-30). */
  reference: string;
  title?: string;
  investor: { name: string; ref?: string; registrationNumber?: string; contactName?: string; address?: string };
  /** YYYY-MM-DD */
  reportingDate: string;
  periodStart?: string;
  currency: string;
  generatedAt?: string | Date;
  preparedBy?: string;
  /** How the period return was measured (printed under the portfolio summary). Required wherever a return is shown. */
  returnMethod?: string;
  portfolios: Array<{
    ref: string;
    name: string;
    type?: string;
    openingValue?: Num;
    closingValue: Num;
    periodReturnPct?: Num;
    benchmarkReturnPct?: Num;
    /** The valuation window the return was measured over, e.g. "30 Sep 2026 to 31 Oct 2026". */
    returnWindow?: string;
    /** Why a return is not shown (never replaced by a different method). */
    returnNote?: string;
  }>;
  holdings: Array<{ portfolio: string; ticker: string; name: string; assetClass: string; quantity: Num; price: Num; marketValue: Num; weightPct?: Num }>;
  activity: Array<{ date: string; portfolio: string; description: string; amount?: Num }>;
  privateCapital?: Array<{ fund: string; commitment: Num; called: Num; unfunded: Num; distributed: Num; nav: Num; irr?: Num; tvpi?: Num; dpi?: Num }>;
  /** Fees and charges, one block per portfolio (each in its own currency). Omitted for documents that carry no fee data. */
  fees?: StatementFeesSection[];
  totalValue: Num;
  notes?: string[];
}

export interface NoticeInput {
  kind: 'CALL' | 'DISTRIBUTION';
  reference: string;
  investor: { name: string; ref?: string };
  fund: { name: string; ref?: string };
  /** YYYY-MM-DD */
  issueDate: string;
  /** Call: payment due date. Distribution: value date. */
  dueDate?: string | null;
  amount: Num;
  currency: string;
  commitment: Num;
  /** Called capital BEFORE this notice (calls only) */
  calledBefore?: Num;
  distributedToDate?: Num;
  funding?: { beneficiary?: string; bank?: string; accountMasked?: string; reference?: string };
  generatedAt?: string | Date;
  notes?: string[];
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const e = escapeHtml;
const num = (v: Num): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/* Fees and charges: the only styles the fees section adds. Restyle here when the client's template arrives. */
const FEES_STYLE = `
.fees h3{font-size:10.5px;margin:14px 0 4px;color:#444;letter-spacing:.02em}
.fees table{margin:4px 0 12px}
.fees .flag{border:1px solid #e7cf9f;background:#fff9ec;padding:10px 12px;margin:10px 0;font-size:10.5px;line-height:1.55}
.fees .flag b{letter-spacing:.03em}
.fees .scope{font-size:9.5px;color:#777;margin:0 0 6px}
.fees td.r,.fees td.nw{white-space:nowrap}
`;

const STYLE = `
*{box-sizing:border-box}
html{background:#f2f3f5}
body{margin:0;padding:28px 12px;font-family:Inter,"Segoe UI",Helvetica,Arial,sans-serif;color:#16191f;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.paper{max-width:780px;margin:0 auto;background:#fff;padding:48px 56px;border:1px solid #e1e4e8}
.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:16px;margin-bottom:26px}
.brand{font-size:26px;font-weight:800;letter-spacing:-.06em;line-height:1}
.brand small{display:block;font-size:9px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#666;margin-top:6px}
.meta{text-align:right;font-size:10px;color:#555;line-height:1.65}
h1{font-size:21px;margin:0 0 6px;letter-spacing:-.02em}
h2{font-size:11px;text-transform:uppercase;letter-spacing:.09em;margin:26px 0 8px;color:#222}
p{font-size:11px;line-height:1.6;margin:0 0 8px}
.party{font-size:11px;line-height:1.7;margin:10px 0 4px}
table{width:100%;border-collapse:collapse;margin:6px 0 18px}
th{text-align:left;background:#f5f6f8;color:#626b77;font-weight:700;font-size:9.5px;text-transform:uppercase;letter-spacing:.05em}
th,td{padding:8px 9px;border-bottom:1px solid #e8eaed;font-size:10.5px;line-height:1.45;vertical-align:top}
td.r,th.r{text-align:right;font-variant-numeric:tabular-nums}
tr.total td{border-top:1.5px solid #16191f;border-bottom:0;font-weight:700}
.sub{display:block;color:#777;font-size:9.5px;margin-top:2px}
.notice{border:1px solid #dfe3e8;background:#fafbfc;padding:12px 14px;margin:16px 0;font-size:10.5px;line-height:1.55}
.notice strong{letter-spacing:.04em}
.kpis{display:flex;border:1px solid #e1e4e8;margin:12px 0 4px}
.kpis div{flex:1;padding:11px 13px;border-right:1px solid #e1e4e8}
.kpis div:last-child{border-right:0}
.kpis span{display:block;font-size:9px;text-transform:uppercase;letter-spacing:.07em;color:#777}
.kpis b{display:block;font-size:15px;margin-top:4px;font-variant-numeric:tabular-nums}
.foot{margin-top:38px;border-top:1px solid #e4e6e9;padding-top:14px;font-size:9px;color:#777;line-height:1.55}
.up{color:#138a68}.down{color:#b84758}
@page{size:A4;margin:14mm}
@media print{html,body{background:#fff}body{padding:0}.paper{border:0;padding:0;max-width:none}h2{break-after:avoid}table{break-inside:auto}tr{break-inside:avoid}}
@media(max-width:640px){.paper{padding:28px 18px}.kpis{flex-direction:column}.kpis div{border-right:0;border-bottom:1px solid #e1e4e8}}
${FEES_STYLE}
`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><style>${STYLE}</style></head>
<body><article class="paper">${body}</article></body></html>`;
}

function letterhead(reference: string, dateLine: string, generatedAt?: string | Date): string {
  return `<div class="head"><div class="brand">matanho<small>Investor Services</small></div>
<div class="meta">Document ID ${e(reference)}<br>${e(dateLine)}${generatedAt ? `<br>Generated ${e(formatDateTime(typeof generatedAt === 'string' ? generatedAt : generatedAt.toISOString()))}` : ''}<br>Confidential investor record</div></div>`;
}

const pct = (v: Num) => (v === null || v === undefined || v === '' ? '—' : formatPercent(v, 2, { signed: true }));
const signClass = (v: Num) => (num(v) > 0 ? 'up' : num(v) < 0 ? 'down' : '');

/* ── Fees and charges (NX-014) ───────────────────────────────────────────────── */
const catDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Harare' }) : '—');
/** 0.5 -> "0.50%", 1.2345 -> "1.2345%": at least two decimals, at most four, never padded beyond what is stored. */
const pctText = (v: Num) => {
  const n = num(v);
  const trimmed = n.toFixed(4).replace(/0+$/, '');
  const decimals = Math.max(2, trimmed.length - trimmed.indexOf('.') - 1);
  return `${n.toFixed(decimals)}%`;
};

/**
 * Self-contained "Fees and charges" section: management fee, performance fee, other fees, totals, the policy in force, the NAV runs
 * the figures come from, the fee transactions line by line and the reconciliation to the NAV bridge. All amounts are in the section's
 * own currency, shown with its code and never converted. Returns '' when there is nothing to show.
 */
export function renderFeesSection(sections: StatementFeesSection[] | undefined): string {
  if (!sections?.length) return '';
  return sections
    .map((f) => {
      const cur = f.currency;
      const m = (v: Num) => {
        const n = num(v);
        return `${n < 0 ? '−' : ''}${cur} ${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      };
      const period = `${formatDate(f.periodStart)} to ${formatDate(f.periodEnd)}`;

      const noNav = f.hasReleasedNav
        ? ''
        : `<div class="notice"><strong>No released NAV in this period:</strong> fees shown are transaction fees only; accrued management fees are not yet confirmed.</div>`;

      const summaryRows = [
        `<tr><td>Management fee charged in the period${f.managementFee === null ? '' : '<span class="sub">Accrued per the fee policy and confirmed by the released NAV runs below</span>'}</td><td class="r">${f.managementFee === null ? 'Not confirmed' : m(f.managementFee)}</td></tr>`,
        `<tr><td>Performance fee charged in the period${f.performanceNote ? `<span class="sub">${e(f.performanceNote)}</span>` : ''}</td><td class="r">${m(f.performanceFee)}</td></tr>`,
        f.hasReleasedNav ? `<tr><td>Other fees charged in the period<span class="sub">Fee transactions in the NAV runs' windows that do not settle the accrued management fee</span></td><td class="r">${m(f.otherFeesInRuns)}</td></tr>` : '',
        !f.hasReleasedNav || num(f.transactionFees) !== 0 ? `<tr><td>Fee transactions${f.hasReleasedNav ? ' outside the released NAV runs' : ' in the period'}<span class="sub">Completed FEE transactions, listed below</span></td><td class="r">${m(f.transactionFees)}</td></tr>` : '',
        `<tr class="total"><td>Total fees in the period</td><td class="r">${m(f.totalPeriod)}</td></tr>`,
        `<tr><td>Total fees since inception<span class="sub">${e(f.sinceInception.basis)}</span></td><td class="r"><strong>${m(f.sinceInception.total)}</strong></td></tr>`,
        f.accruedUnpaid ? `<tr><td>Management fee accrued and not yet paid<span class="sub">At ${e(formatDate(f.accruedUnpaid.asOf))}, released NAV ${e(f.accruedUnpaid.runRef)} (a liability already deducted from NAV)</span></td><td class="r">${m(f.accruedUnpaid.amount)}</td></tr>` : '',
      ].join('');

      const runRows = f.runs
        .map(
          (r) => `<tr><td><strong>${e(r.ref)}</strong><span class="sub">Valued ${e(formatDate(r.valuationDate))}${r.coversFrom ? ` · covers ${e(formatDate(r.coversFrom))} to ${e(formatDate(r.valuationDate))}` : ' · first NAV, no earlier NAV date'}${r.releasedAt ? ` · released ${e(formatDateTime(r.releasedAt))}` : ''}</span>${r.policyVersion !== null ? `<span class="sub">Fee policy v${r.policyVersion}${r.policyPct !== null ? ` · ${e(pctText(r.policyPct))} a year` : ''}</span>` : '<span class="sub">No approved fee policy applied</span>'}</td>
<td class="r">${m(r.managementFeeAccrued)}</td><td class="r">${m(r.feesPaid)}</td><td class="r">${m(r.feesSettled)}</td><td class="r">${m(r.totalCharged)}</td></tr>`,
        )
        .join('');
      const runsTable = f.runs.length
        ? `<h3>Released NAV runs the figures come from</h3>
<table><thead><tr><th>NAV run</th><th class="r">Management fee accrued</th><th class="r">Fees paid in cash</th><th class="r">Settles accrued fee</th><th class="r">Total charged</th></tr></thead><tbody>${runRows}
<tr class="total"><td>Total</td><td class="r">${m(f.runTotals.managementFeeAccrued)}</td><td class="r">${m(f.runTotals.feesPaid)}</td><td class="r">${m(f.runTotals.feesSettled)}</td><td class="r">${m(f.runTotals.totalCharged)}</td></tr></tbody></table>
<p class="scope">Total charged = management fee accrued + fees paid in cash that do not settle the accrued fee. A fee paid in cash that settles the accrued management fee is not charged a second time.</p>`
        : '';

      const txRows = f.transactions
        .map(
          (t) => `<tr><td class="nw">${e(formatDate(t.date))}</td><td class="nw">${e(t.ref)}</td><td>${e(t.description)}<span class="sub">${e(t.effectNote)}${t.runRef ? ` · NAV run ${e(t.runRef)}` : ''}</span></td><td class="r">${m(t.amount)}</td></tr>`,
        )
        .join('');
      const txTable = `<h3>Fee transactions</h3>
<table><thead><tr><th>Date</th><th>Reference</th><th>Description</th><th class="r">Amount</th></tr></thead><tbody>${txRows || '<tr><td colspan="4">No completed fee transactions in the period.</td></tr>'}</tbody></table>`;

      const p = f.policy;
      const policyBlock = p
        ? `<h3>Fee policy in force</h3>
<p>Management fee <strong>${e(pctText(p.managementFeePct))} a year</strong> · basis: ${e(p.basisLabel)} · performance fee ${e(pctText(p.performanceFeePct))}${num(p.performanceFeePct) > 0 ? ' (recorded in the policy; not accrued or charged by the NAV calculation)' : ''} · policy version <strong>${p.version}</strong> (${p.status === 'SUPERSEDED' ? 'approved; a later version has since replaced it' : 'approved'}), effective ${e(formatDate(p.effectiveFrom))}${p.approvedAt ? `, approved ${e(catDate(p.approvedAt))}` : ''}.</p>`
        : `<h3>Fee policy in force</h3><p>${e(f.policyNote ?? 'No approved fee policy is on record for this portfolio.')}</p>`;

      const b = f.bridge;
      const bridgeBlock = b
        ? `<h3>Reconciliation to the NAV bridge</h3>
<p>Fees and accruals in the NAV bridge: <strong>${m(b.amount)}</strong> (sum of the fees-and-accruals line of the NAV runs above). Fees charged from those runs: ${m(b.chargedFromRuns)}. ${b.reconciles ? 'The two agree to the cent.' : `<strong>Difference ${m(b.difference)}: they do not agree.</strong>`}</p>`
        : '<h3>Reconciliation to the NAV bridge</h3><p>Not applicable: no released NAV run in this period, so there is no NAV bridge to reconcile to.</p>';

      const flags = f.flags.length ? `<div class="flag"><b>REVIEW BEFORE APPROVING.</b><br>${f.flags.map((x) => e(x)).join('<br>')}</div>` : '';
      const notes = f.notes.map((n) => `<p class="scope">${e(n)}</p>`).join('');

      return `<section class="fees"><h2>Fees and charges · ${e(f.portfolio.name)} (${e(f.portfolio.ref)})</h2>
<p class="scope">Period ${e(period)} · amounts in ${e(cur)}, the portfolio currency, not converted · dates Africa/Harare.</p>
${noNav}
<table><tbody>${summaryRows}</tbody></table>
${runsTable}${txTable}${policyBlock}${bridgeBlock}${flags}${notes}</section>`;
    })
    .join('\n');
}

/** Quarterly / periodic investor statement (portfolio summary, holdings, activity, private capital). */
export function renderStatementHtml(input: StatementInput): string {
  const cur = input.currency;
  const money = (v: Num, d = 2) => formatMoney(num(v), cur, { decimals: d });
  const period = input.periodStart ? `${formatDate(input.periodStart)} to ${formatDate(input.reportingDate)}` : `As at ${formatDate(input.reportingDate)}`;

  const portfolioRows = input.portfolios
    .map(
      (p) => `<tr><td><strong>${e(p.name)}</strong><span class="sub">${e(p.ref)}${p.type ? ` · ${e(p.type)}` : ''}</span></td>
<td class="r">${p.openingValue === undefined ? '—' : money(p.openingValue, 0)}</td><td class="r">${money(p.closingValue, 0)}</td>
<td class="r ${signClass(p.periodReturnPct)}">${pct(p.periodReturnPct)}${p.returnWindow ? `<span class="sub">${e(p.returnWindow)}</span>` : ''}${p.returnNote ? `<span class="sub">${e(p.returnNote)}</span>` : ''}</td><td class="r">${pct(p.benchmarkReturnPct)}</td></tr>`,
    )
    .join('');

  const holdingRows = input.holdings
    .map(
      (h) => `<tr><td><strong>${e(h.ticker)}</strong><span class="sub">${e(h.name)} · ${e(h.portfolio)}</span></td><td>${e(h.assetClass)}</td>
<td class="r">${formatQuantity(num(h.quantity))}</td><td class="r">${formatPrice(num(h.price))}</td><td class="r">${money(h.marketValue, 0)}</td>
<td class="r">${h.weightPct === undefined || h.weightPct === null ? '—' : formatPercent(num(h.weightPct), 1)}</td></tr>`,
    )
    .join('');

  const activityRows = input.activity
    .map(
      (a) => `<tr><td>${e(formatDate(a.date))}</td><td>${e(a.portfolio)}</td><td>${e(a.description)}</td><td class="r">${a.amount === undefined || a.amount === null ? '—' : money(a.amount, 0)}</td></tr>`,
    )
    .join('');

  const priv = input.privateCapital ?? [];
  const privateSection = priv.length
    ? `<h2>Private capital account</h2><table><thead><tr><th>Fund</th><th class="r">Commitment</th><th class="r">Called</th><th class="r">Unfunded</th><th class="r">Distributed</th><th class="r">NAV</th><th class="r">IRR</th><th class="r">TVPI / DPI</th></tr></thead><tbody>${priv
        .map(
          (f) => `<tr><td><strong>${e(f.fund)}</strong></td><td class="r">${money(f.commitment, 0)}</td><td class="r">${money(f.called, 0)}</td><td class="r">${money(f.unfunded, 0)}</td><td class="r">${money(f.distributed, 0)}</td><td class="r">${money(f.nav, 0)}</td><td class="r">${f.irr == null ? '—' : formatPercent(num(f.irr), 1)}</td><td class="r">${f.tvpi == null ? '—' : `${num(f.tvpi).toFixed(2)}x`} / ${f.dpi == null ? '—' : `${num(f.dpi).toFixed(2)}x`}</td></tr>`,
        )
        .join('')}</tbody></table><p>IRR, TVPI and DPI are administrator-reported figures as at the capital account date and are not recalculated in this statement.</p>`
    : '';

  const notes = (input.notes ?? []).map((n) => `<p>${e(n)}</p>`).join('');

  const body = `${letterhead(input.reference, period, input.generatedAt)}
<h1>${e(input.title ?? 'Investor Statement')}</h1>
<div class="party">Investor: <strong>${e(input.investor.name)}</strong>${input.investor.ref ? ` (${e(input.investor.ref)})` : ''}<br>
${input.investor.registrationNumber ? `Registration: ${e(input.investor.registrationNumber)}<br>` : ''}${input.investor.address ? `${e(input.investor.address)}<br>` : ''}Reporting date: <strong>${e(formatDate(input.reportingDate))}</strong> · Reporting currency: <strong>${e(cur)}</strong></div>
<div class="kpis"><div><span>Total value</span><b>${money(input.totalValue, 0)}</b></div><div><span>Mandates</span><b>${input.portfolios.length}</b></div><div><span>Private funds</span><b>${priv.length}</b></div></div>
<h2>Portfolio summary</h2>
<table><thead><tr><th>Mandate</th><th class="r">Opening value</th><th class="r">Closing value</th><th class="r">Period return</th><th class="r">Benchmark</th></tr></thead><tbody>${portfolioRows || '<tr><td colspan="5">No active mandates.</td></tr>'}
<tr class="total"><td>Total mandates</td><td class="r"></td><td class="r">${money(input.portfolios.reduce((a, p) => a + num(p.closingValue), 0), 0)}</td><td class="r"></td><td class="r"></td></tr></tbody></table>
${input.returnMethod ? `<p><strong>Return method.</strong> ${e(input.returnMethod)}</p>` : ''}
<h2>Holdings</h2>
<table><thead><tr><th>Security</th><th>Asset class</th><th class="r">Quantity</th><th class="r">Price</th><th class="r">Market value</th><th class="r">Weight</th></tr></thead><tbody>${holdingRows || '<tr><td colspan="6">No holdings at the reporting date.</td></tr>'}</tbody></table>
<h2>Activity in the period</h2>
<table><thead><tr><th>Date</th><th>Mandate</th><th>Description</th><th class="r">Amount</th></tr></thead><tbody>${activityRows || '<tr><td colspan="4">No activity recorded in the period.</td></tr>'}</tbody></table>
${renderFeesSection(input.fees)}
${privateSection}
<table><tbody><tr class="total"><td>Total value of the relationship</td><td class="r">${money(input.totalValue, 2)}</td></tr></tbody></table>
<div class="notice"><strong>VALUATION BASIS.</strong> ${e(SIMPLIFIED_VALUATION_NOTICE)} Figures are an investor copy for information only.</div>
${notes}
<div class="foot">This document is an authenticated investor copy${input.preparedBy ? `, prepared by ${e(input.preparedBy)}` : ''}. Amounts in the reporting currency are shown for convenience; the governing legal record is the signed source document or custodian record. Matanho Asset Management (Private) Limited.</div>`;

  return shell(`${input.title ?? 'Investor Statement'} · ${input.investor.name}`, body);
}

/** Capital-call or distribution notice. */
export function renderNoticeHtml(input: NoticeInput): string {
  const cur = input.currency;
  const money = (v: Num) => formatMoney(num(v), cur, { decimals: 2 });
  const isCall = input.kind === 'CALL';
  const heading = isCall ? 'CAPITAL CALL NOTICE' : 'DISTRIBUTION NOTICE';
  const amount = num(input.amount);
  const called = num(input.calledBefore);
  const commitment = num(input.commitment);

  const summaryRows = isCall
    ? `<tr><td>Total commitment</td><td class="r">${money(commitment)}</td></tr>
<tr><td>Called capital before this notice</td><td class="r">${money(called)}</td></tr>
<tr><td>Current drawdown</td><td class="r">${money(amount)}</td></tr>
<tr class="total"><td>Remaining unfunded commitment after this call</td><td class="r">${money(commitment - called - amount)}</td></tr>`
    : `<tr><td>Total commitment</td><td class="r">${money(commitment)}</td></tr>
<tr><td>Distributions to date (before this notice)</td><td class="r">${money(input.distributedToDate)}</td></tr>
<tr><td>Current distribution</td><td class="r">${money(amount)}</td></tr>
<tr class="total"><td>Distributions to date (after this notice)</td><td class="r">${money(num(input.distributedToDate) + amount)}</td></tr>`;

  const f = input.funding;
  const instructions = f
    ? `<h2>${isCall ? 'Funding instructions' : 'Payment details'}</h2>
<p>${f.beneficiary ? `Beneficiary: ${e(f.beneficiary)}<br>` : ''}${f.bank ? `Bank: ${e(f.bank)}<br>` : ''}${f.accountMasked ? `Account: ${e(f.accountMasked)}<br>` : ''}${f.reference ? `Reference: ${e(f.reference)}` : ''}</p>`
    : '';

  const body = `${letterhead(input.reference, formatDate(input.issueDate), input.generatedAt)}
<h1>${e(isCall ? `Capital Call Notice ${input.reference}` : `Distribution Notice ${input.reference}`)}</h1>
<div class="party">Investor: <strong>${e(input.investor.name)}</strong>${input.investor.ref ? ` (${e(input.investor.ref)})` : ''}<br>Fund: <strong>${e(input.fund.name)}</strong>${input.fund.ref ? ` (${e(input.fund.ref)})` : ''}</div>
<div class="notice"><strong>${heading}</strong><br>${isCall ? 'Amount due' : 'Distribution amount'}: <strong>${money(amount)}</strong> · ${isCall ? 'Due date' : 'Value date'}: <strong>${input.dueDate ? e(formatDate(input.dueDate)) : '—'}</strong> · Issued: ${e(formatDate(input.issueDate))}</div>
<h2>Capital account summary</h2>
<table><thead><tr><th>Item</th><th class="r">Amount</th></tr></thead><tbody>${summaryRows}</tbody></table>
${instructions}
${isCall ? '<p>Acknowledging this notice in the investor portal confirms receipt only. It is not evidence of payment and does not change your called capital, which is updated by the fund administrator when funds are received.</p>' : ''}
${(input.notes ?? []).map((n) => `<p>${e(n)}</p>`).join('')}
<div class="foot">This portal document is an authenticated investor copy. Amounts may be shown in a reporting currency for convenience; the governing legal record is the signed source document in its original currency.</div>`;

  return shell(`${isCall ? 'Capital call' : 'Distribution'} notice ${input.reference}`, body);
}
