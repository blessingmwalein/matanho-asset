'use client';

import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import { formatPercent, ownershipError, ownershipTotal } from '@nexus/shared';
import { DataTable } from '@/components/nx/data-table';
import { CardHead, InnerCard, Pill, Tile } from './case-ui';
import type { ApplicationDetail } from './types';

type OwnerRow = { id: string; fullName: string; ownershipPercent: number; nationality: string; idReference: string; isController: boolean };

/** Parties & UBOs: beneficial owners with the ownership-total check, controllers and authorised signatories. */
export function PartiesTab({ app }: { app: ApplicationDetail }) {
  const p = app.payload;
  const owners: OwnerRow[] = app.owners.length
    ? app.owners.map((o) => ({ id: o.id, fullName: o.fullName, ownershipPercent: Number(o.ownershipPercent), nationality: o.nationality, idReference: o.idReference, isController: o.isController }))
    : (p.owners ?? []).map((o, i) => ({ id: String(i), fullName: o.fullName, ownershipPercent: o.ownershipPercent, nationality: o.nationality, idReference: o.idReference, isController: !!o.isController }));
  const signatories = app.signatories.length ? app.signatories : (p.signatories ?? []).map((s, i) => ({ id: String(i), fullName: s.fullName, role: s.role, email: s.email, authority: s.authority ?? null }));
  const total = ownershipTotal(owners);
  const error = ownershipError(p.investorType, owners);
  const controllers = owners.filter((o) => o.isController).length;

  const ownerCols: ColumnDef<OwnerRow>[] = [
    { id: 'name', header: 'Name', cell: ({ row }) => <span className="font-semibold">{row.original.fullName}</span> },
    { id: 'nat', header: 'Nationality', cell: ({ row }) => row.original.nationality },
    { id: 'idref', header: 'ID reference', cell: ({ row }) => <span className="num">{row.original.idReference}</span> },
    { id: 'ctl', header: 'Controller', cell: ({ row }) => (row.original.isController ? <Pill tone="blue" className="h-[22px] px-2 text-[11.5px]">Controller</Pill> : <span className="text-ink-3">No</span>) },
    { id: 'pct', header: 'Ownership', meta: { align: 'right' }, cell: ({ row }) => formatPercent(row.original.ownershipPercent, 2) },
  ];
  const sigCols: ColumnDef<(typeof signatories)[number]>[] = [
    { id: 'name', header: 'Name', cell: ({ row }) => <span className="font-semibold">{row.original.fullName}</span> },
    { id: 'role', header: 'Role', cell: ({ row }) => row.original.role },
    { id: 'email', header: 'Email', cell: ({ row }) => row.original.email },
    { id: 'auth', header: 'Authority', cell: ({ row }) => row.original.authority ?? '—' },
  ];

  return (
    <div className="grid gap-4">
      <InnerCard>
        <CardHead
          eyebrow="Beneficial owners"
          title="Ownership and control"
          sub="Ownership must total 100% for every investor except an individual. Controllers can hold 0%."
          right={
            <span className="inline-flex items-center gap-1.5 text-[13px] font-bold">
              {error ? <CircleAlert className="size-4 text-danger" /> : <CheckCircle2 className="size-4 text-success" />}
              <span className={error ? 'text-danger' : 'text-success'}>{formatPercent(total, 2)} declared</span>
            </span>
          }
        />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Declared ownership" value={<span className="num">{formatPercent(total, 2)}</span>} sub={error ? 'Does not meet the 100% rule' : 'Meets the ownership rule'} />
          <Tile label="Beneficial owners" value={<span className="num">{owners.length}</span>} sub="Natural persons or entities" />
          <Tile label="Controllers" value={<span className="num">{controllers}</span>} sub="Hold control without ownership" />
          <Tile label="Signatories" value={<span className="num">{signatories.length}</span>} sub="Authorised to instruct" />
        </div>
        <div className="mt-4 nx-scroll overflow-x-auto rounded-[12px] border border-[#e1e7f0]">
          <DataTable<OwnerRow> columns={ownerCols} data={owners} dense emptyTitle="No beneficial owners declared" />
        </div>
        {error && (
          <p role="alert" className="mt-2 text-[12.5px] font-semibold text-danger">
            {error}
          </p>
        )}
        {p.ownershipNarrative && <p className="mt-3 text-[13px] leading-relaxed text-[#6d7a8f]">{p.ownershipNarrative}</p>}
      </InnerCard>

      <InnerCard>
        <CardHead eyebrow="Authority" title="Authorised signatories" />
        <div className="mt-4 nx-scroll overflow-x-auto rounded-[12px] border border-[#e1e7f0]">
          <DataTable columns={sigCols} data={signatories} dense emptyTitle="No signatories declared" />
        </div>
        {p.authorityNarrative && <p className="mt-3 text-[13px] leading-relaxed text-[#6d7a8f]">{p.authorityNarrative}</p>}
      </InnerCard>
    </div>
  );
}
