'use client';

import * as React from 'react';
import { NAV_FEE_BASIS_LABELS, NAV_EXCEPTION_SEVERITY_LABELS, NAV_EXCEPTION_STATUS_LABELS, formatDate, formatMoney, formatPercent, type NavRunDetail } from '@nexus/shared';
import { Button } from '@/components/ui/button';

/** Run money is in the portfolio base currency and is never converted to the display currency (an official NAV has one value). */
export const navMoney = (value: string | number | null | undefined, currency: string) => formatMoney(value, currency, { native: true });

function Line({ label, hint, value, strong, tone }: { label: React.ReactNode; hint?: React.ReactNode; value: React.ReactNode; strong?: boolean; tone?: 'red' | 'green' }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b py-1.5 last:border-b-0">
      <div className="min-w-0">
        <div className={strong ? 'font-semibold' : 'text-muted-foreground'}>{label}</div>
        {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}
      </div>
      <div className={`shrink-0 text-right tabular-nums ${strong ? 'font-semibold' : 'font-medium'} ${tone === 'red' ? 'text-red-700' : tone === 'green' ? 'text-green-700' : ''}`}>{value}</div>
    </div>
  );
}

/** The NAV bridge card of the valuation screen: previous official NAV, market movement, flows, fees and accruals, draft NAV. */
export function NavBridgePanel({ run }: { run: NavRunDetail }) {
  const { bridge, accrual, currency } = run;
  return (
    <div className="mt-3 rounded border p-3" data-testid="nav-bridge">
      <div className="mb-1 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">NAV bridge</h3>
          <p className="text-xs text-muted-foreground">How the draft moved from the previous official NAV.</p>
        </div>
        {bridge ? (
          <span className={`text-xs font-semibold ${bridge.foots ? 'text-green-700' : 'text-red-700'}`}>{bridge.foots ? 'Foots to the cent' : 'Does not foot'}</span>
        ) : null}
      </div>
      {!bridge ? (
        <p className="py-2 text-sm text-muted-foreground">First official NAV of this fund: there is no previous official NAV to bridge from, so no bridge and no fee accrual yet. Fees accrue from the day after it is released.</p>
      ) : (
        <div className="text-sm">
          {bridge.lines.map((line) => {
            const last = line.key === 'DRAFT_NAV';
            const fees = line.key === 'FEES_AND_ACCRUALS';
            const signed = !last && line.key !== 'PREVIOUS_NAV' && Number(line.amount) > 0 ? `+${navMoney(line.amount, currency)}` : navMoney(line.amount, currency);
            return (
              <Line
                key={line.key}
                label={line.key === 'PREVIOUS_NAV' ? `${line.label} · ${formatDate(bridge.previousNavDate)}` : line.label}
                hint={fees ? `Accrual ${navMoney(accrual.periodAccrual, currency)} + fees paid ${navMoney(accrual.feesPaid, currency)} − settled ${navMoney(accrual.feesSettled, currency)}` : undefined}
                value={signed}
                strong={last}
                tone={fees && Number(line.amount) < 0 ? 'red' : undefined}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** "Fee policy and accruals" evidence row of the run: the policy used, the accrual figures and a Preview of the daily rows. */
export function NavFeeEvidencePanel({ run }: { run: NavRunDetail }) {
  const [open, setOpen] = React.useState(false);
  const { accrual, currency } = run;
  const policy = accrual.policy;
  const rows = accrual.daily;
  return (
    <div className="mt-3 rounded border p-3" data-testid="nav-fee-evidence">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Fee policy and accruals</h3>
          <p className="text-xs text-muted-foreground">
            {policy
              ? `Policy v${policy.version} · ${formatPercent(Number(policy.managementFeePct), 4)} a year · ${NAV_FEE_BASIS_LABELS[policy.basis]}`
              : 'No approved fee policy in force on the valuation date: no management fee was accrued.'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={`text-xs font-semibold ${policy ? 'text-green-700' : 'text-red-700'}`}>{policy ? 'Current' : 'Missing'}</span>
          <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)} disabled={rows.length === 0} title={rows.length === 0 ? 'No daily accrual rows: nothing accrued on this run' : undefined}>
            {open ? 'Hide' : 'Preview'}
          </Button>
        </div>
      </div>

      <div className="mt-2 text-sm">
        <Line label="Fee period" hint={accrual.fromDate ? `Day after ${formatDate(accrual.fromDate)} to ${formatDate(accrual.toDate)}` : 'Fees accrue from the day after the first official NAV'} value={`${accrual.days} day${accrual.days === 1 ? '' : 's'}`} />
        <Line label="Basis: previous official NAV" value={accrual.basisNav ? navMoney(accrual.basisNav, currency) : '—'} />
        <Line label="Opening accrued fees" hint="Carried from the previous official NAV" value={navMoney(accrual.openingAccruedFees, currency)} />
        <Line label="Management fee accrued" hint={policy ? `previous NAV × ${policy.managementFeePct}% × ${accrual.days} / 365` : undefined} value={navMoney(accrual.periodAccrual, currency)} />
        <Line label="Fees paid in the period" hint="Completed fee transactions, already out of cash" value={navMoney(accrual.feesPaid, currency)} />
        <Line label="Of which settling the accrual" hint="Fee transactions marked management fee, up to the accrued amount" value={navMoney(accrual.feesSettled, currency)} />
        <Line label="Accrued fees at valuation date" hint="Liability deducted from gross assets" value={navMoney(accrual.accruedFees, currency)} strong />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">The performance fee is recorded on the policy, not accrued.</p>

      {open && rows.length > 0 ? (
        <div className="mt-2 max-h-64 overflow-auto rounded border">
          <table className="min-w-full text-xs">
            <thead className="sticky top-0 bg-background">
              <tr className="border-b text-left text-muted-foreground">
                <th className="px-2 py-1.5">Date</th>
                <th className="px-2 py-1.5 text-right">Basis NAV</th>
                <th className="px-2 py-1.5 text-right">Rate</th>
                <th className="px-2 py-1.5 text-right">Accrual</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date} className="border-b last:border-b-0">
                  <td className="px-2 py-1">{formatDate(row.date)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{navMoney(row.basisNav, currency)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{formatPercent(Number(row.ratePct), 4)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{navMoney(row.amount, currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="px-2 py-1.5" colSpan={3}>
                  {rows.length} day{rows.length === 1 ? '' : 's'} · period accrual
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{navMoney(accrual.periodAccrual, currency)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/** The exceptions of the run (a run without an approved fee policy carries a material one that blocks release). */
export function NavExceptionPanel({ run }: { run: NavRunDetail }) {
  if (run.exceptions.length === 0) return null;
  return (
    <div className="mt-3 rounded border border-red-200 bg-red-50/40 p-3" data-testid="nav-exceptions">
      <h3 className="text-sm font-semibold">What needs attention</h3>
      <ul className="mt-1 space-y-2 text-sm">
        {run.exceptions.map((e) => (
          <li key={e.id}>
            <div className="flex items-start justify-between gap-3">
              <span className="font-medium">{e.title}</span>
              <span className={`shrink-0 text-xs font-semibold ${e.severity === 'MATERIAL' ? 'text-red-700' : 'text-amber-700'}`}>
                {NAV_EXCEPTION_SEVERITY_LABELS[e.severity]} · {NAV_EXCEPTION_STATUS_LABELS[e.status]}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{e.detail}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
