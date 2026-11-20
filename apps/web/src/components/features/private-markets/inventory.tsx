'use client';

import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { SIMPLIFIED_VALUATION_NOTICE, formatCompactMoney, formatDate, formatMoney } from '@nexus/shared';
import { DataTable } from '@/components/nx/data-table';
import { FinancialSummary } from '@/components/nx/layout';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { downloadCsv } from './format';
import { EventStatusChip } from './ui-bits';
import type { PmInventoryRow, PmOverview, PmRealRow } from './types';

const money = (v: string | null | undefined): string => (v == null ? '—' : formatCompactMoney(v, 'USD'));
const irrText = (v: number | null | undefined): string => (v == null ? '—' : `${v.toFixed(1)}%`);

const head = (label: string) => <span className="text-[12px] font-bold uppercase tracking-[0.06em] text-[#2e3a4d]">{label}</span>;

const columns: ColumnDef<PmInventoryRow, any>[] = [
  {
    id: 'name',
    header: () => head('Investment'),
    cell: ({ row }) => (
      <div className="min-w-0">
        <div className="truncate text-[14.5px] font-extrabold">{row.original.name}</div>
        <div className="mt-0.5 text-[12.5px] text-[#5a677c]">{row.original.ref}</div>
      </div>
    ),
  },
  {
    id: 'type',
    header: () => head('Type'),
    cell: ({ row }) => (
      <div className="flex flex-wrap items-center gap-2 text-[#2e3a4d]">
        {row.original.type}
        {row.original.holder === 'house' && <StatusChip tone="violet" className="h-[20px] px-2 text-[11px]">House</StatusChip>}
      </div>
    ),
  },
  { id: 'commitment', header: () => head('Commitment / cost'), cell: ({ row }) => <span className="num">{money(row.original.commitment)}</span> },
  { id: 'nav', header: () => head('NAV / fair value'), cell: ({ row }) => <b className="num font-extrabold">{money(row.original.nav)}</b> },
  { id: 'unfunded', header: () => head('Unfunded'), cell: ({ row }) => <span className="num">{row.original.unfunded == null || Number(row.original.unfunded) === 0 ? '—' : money(row.original.unfunded)}</span> },
  { id: 'irr', header: () => head('IRR'), cell: ({ row }) => <span className="num">{irrText(row.original.irr)}</span> },
];

/** Every fund with a commitment: the clients' funds and the firm's own (house account) vehicles. */
export function inventoryRows(data: PmOverview | undefined): PmInventoryRow[] {
  return data ? data.inventory.real : [];
}

export function exportLookThrough(data: PmOverview): void {
  const header = ['Investment', 'Reference', 'Type', 'Held by', 'Commitment / cost (USD)', 'NAV / fair value (USD)', 'Unfunded (USD)', 'IRR %', 'As of'];
  const rows: Array<Array<string | number | null>> = [];
  for (const r of data.inventory.real) {
    rows.push([r.name, r.ref, r.type, r.holder === 'house' ? 'House account' : r.holder === 'mixed' ? 'House and clients' : 'Clients', r.commitment, r.nav, r.unfunded, r.irr, r.asOf]);
    for (const c of r.commitments) rows.push([`  ${c.investor}`, c.investorRef, 'Investor look-through', c.isHouse ? 'House account' : 'Clients', c.amount, c.nav, c.unfunded, c.irr, c.asOf]);
  }
  downloadCsv(`private-book-look-through-${data.asOf}.csv`, header, rows);
}

/** "WHOLE PRIVATE BOOK / Investment inventory" card. Rows open a vehicle sheet via `onOpen`. */
export function InventoryCard({ data, loading, onOpen }: { data: PmOverview | undefined; loading: boolean; onOpen: (key: string) => void }) {
  const rows = React.useMemo(() => inventoryRows(data), [data]);
  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader eyebrow="Whole private book" title="Investment inventory" link={data ? { label: 'Export look-through', onClick: () => exportLookThrough(data) } : undefined} />
      <div className="mt-4 border-t border-[#eef1f6]">
        <DataTable<PmInventoryRow> columns={columns} data={loading && !data ? undefined : rows} loading={loading && !data} getRowId={(r) => r.key} onRowClick={(r) => onOpen(r.key)} emptyTitle="No private vehicles" emptyDescription="Commitments appear here once a fund and an investor commitment exist." />
      </div>
      <p className="border-t border-[#eef1f6] px-[22px] py-3 text-[12.5px] leading-snug text-[#6d7a8f]">
        Every vehicle here is a stored record and counts in private NAV and the illiquid limit; vehicles tagged House are held by the firm's own account and never appear in a client register. {SIMPLIFIED_VALUATION_NOTICE}
      </p>
    </OsCard>
  );
}

/* ── Vehicle sheet: commitment details + capital-call history (real) ─────────── */
export function VehicleSheet({ row, onClose }: { row: PmInventoryRow | null; onClose: () => void }) {
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      {row && (
        <SheetContent eyebrow="Private vehicle" title={row.name} description={`${row.ref} · ${row.type}`} width="lg">
          <RealVehicle row={row} />
        </SheetContent>
      )}
    </Sheet>
  );
}

function RealVehicle({ row }: { row: PmRealRow }) {
  const th = 'h-8 whitespace-nowrap border-b border-border px-3 text-left text-[10.5px] font-bold uppercase tracking-[0.07em] text-ink-3';
  const td = 'px-3 py-2.5 text-[13px]';
  return (
    <div className="space-y-6 p-5">
      <FinancialSummary
        items={[
          { label: 'Commitment', value: formatMoney(row.commitment, 'USD', { decimals: 0 }) },
          { label: 'Called', value: formatMoney(row.called, 'USD', { decimals: 0 }) },
          { label: 'Unfunded', value: formatMoney(row.unfunded, 'USD', { decimals: 0 }) },
        ]}
      />
      {row.pacingLabel && (
        <p className="text-[12.5px] text-muted-foreground">
          {row.pacingLabel} pacing · {row.forecastCallItems ?? 0} forecast call{row.forecastCallItems === 1 ? '' : 's'}{row.forecastCalls && Number(row.forecastCalls) > 0 ? ` totalling ${formatMoney(row.forecastCalls, 'USD', { decimals: 0 })}` : ''}. Edit them under Cash planning.
        </p>
      )}
      <FinancialSummary
        items={[
          { label: 'NAV', value: formatMoney(row.nav, 'USD', { decimals: 0 }), hint: `as of ${formatDate(row.asOf)}` },
          { label: 'Distributed', value: formatMoney(row.distributed, 'USD', { decimals: 0 }) },
          { label: 'IRR', value: irrText(row.irr), hint: row.tvpi != null ? `TVPI ${row.tvpi.toFixed(2)}x · DPI ${(row.dpi ?? 0).toFixed(2)}x` : undefined },
        ]}
      />

      <section>
        <h3 className="mb-2 text-[13px] font-semibold">Commitments</h3>
        <div className="nx-scroll overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[560px] border-collapse">
            <thead className="bg-surface-2">
              <tr>
                <th className={th}>Investor</th>
                <th className={th}>Commitment</th>
                <th className={th}>Called</th>
                <th className={th}>NAV</th>
                <th className={th}>IRR</th>
                <th className={th}>As of</th>
              </tr>
            </thead>
            <tbody>
              {row.commitments.map((c) => (
                <tr key={c.id} className="border-b border-border-soft last:border-b-0">
                  <td className={td}>
                    <div className="font-semibold">{c.investor}</div>
                    <div className="text-[11.5px] text-muted-foreground">{c.investorRef}</div>
                  </td>
                  <td className={`${td} num`}>{formatMoney(c.amount, 'USD', { decimals: 0 })}</td>
                  <td className={`${td} num`}>{formatMoney(c.called, 'USD', { decimals: 0 })}</td>
                  <td className={`${td} num`}>{formatMoney(c.nav, 'USD', { decimals: 0 })}</td>
                  <td className={`${td} num`}>{irrText(c.irr)}</td>
                  <td className={`${td} num`}>{formatDate(c.asOf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-[13px] font-semibold">Capital-call and distribution history</h3>
        {row.events.length ? (
          <div className="nx-scroll overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[620px] border-collapse">
              <thead className="bg-surface-2">
                <tr>
                  <th className={th}>Reference</th>
                  <th className={th}>Type</th>
                  <th className={th}>Amount</th>
                  <th className={th}>Issued</th>
                  <th className={th}>Due</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {row.events.map((e) => (
                  <tr key={e.ref} className="border-b border-border-soft last:border-b-0">
                    <td className={`${td} font-semibold`}>{e.ref}</td>
                    <td className={td}>{e.kind === 'CALL' ? 'Capital call' : 'Distribution'}</td>
                    <td className={`${td} num`}>{formatMoney(e.amount, 'USD', { decimals: 0 })}</td>
                    <td className={`${td} num`}>{formatDate(e.issueDate)}</td>
                    <td className={`${td} num`}>{formatDate(e.dueDate)}</td>
                    <td className={td}>
                      <EventStatusChip status={e.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-[12.5px] text-muted-foreground">No capital events recorded for this vehicle.</p>
        )}
      </section>

      <p className="text-[11.5px] leading-snug text-muted-foreground">NAV and IRR are administrator-reported. {SIMPLIFIED_VALUATION_NOTICE}</p>
    </div>
  );
}
