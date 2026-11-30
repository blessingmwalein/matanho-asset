'use client';

import * as React from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { OsButton, OsCard, StatusChip } from '@/components/os/os-ui';
import { Skeleton } from '@/components/ui/controls';
import { roleShort, type AccessInsight } from './types';

/** Live segregation-of-duties scan over the current role permissions. */
export function SodPanel({ data, scanning, onScan }: { data: AccessInsight | undefined; scanning: boolean; onScan: () => void }) {
  const findings = data?.sod.findings ?? [];
  const blocking = findings.filter((f) => f.severity === 'blocking');
  const controlled = findings.filter((f) => f.severity === 'controlled');
  const scannedAt = data ? new Date(data.sod.scannedAt).toLocaleTimeString('en-GB', { timeZone: 'Africa/Harare', hour: '2-digit', minute: '2-digit', hour12: false }) : null;

  return (
    <OsCard className="flex flex-col overflow-hidden">
      <div className="border-b border-[#eceff4] px-[22px] py-[16px]">
        <h2 className="flex items-center gap-2.5 text-[18px] font-extrabold tracking-[-0.02em]">
          <i className="size-[7px] rounded-full bg-[#2e3a4d]" aria-hidden />
          Segregation of duties
        </h2>
      </div>
      <div className="grid flex-1 content-start gap-3 p-[18px]">
        {!data ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            {blocking.length === 0 ? (
              <div className="flex gap-3 rounded-[12px] border border-[#dde4ed] p-3.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#e6f6ef] text-[#087f5b]">
                  <Check className="size-4" strokeWidth={3} />
                </span>
                <div>
                  <div className="text-[14.5px] font-extrabold">No blocking SoD conflicts</div>
                  <p className="mt-0.5 text-[13.5px] leading-snug text-[#4a5568]">No role combines administration with transaction making or approval authority, or recording a trade with resolving its reconciliation break.</p>
                </div>
              </div>
            ) : (
              <div className="flex gap-3 rounded-[12px] border border-[#f2b8c2] bg-[#fff6f7] p-3.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ffe3e8] text-[#b32b43]">
                  <TriangleAlert className="size-4" />
                </span>
                <div>
                  <div className="text-[14.5px] font-extrabold">
                    {blocking.length} blocking conflict{blocking.length === 1 ? '' : 's'}
                  </div>
                  <p className="mt-0.5 text-[13.5px] leading-snug text-[#4a5568]">Remove one of the conflicting permissions from the role in the matrix, then run the scan again.</p>
                </div>
              </div>
            )}

            {findings.length > 0 && (
              <ul className="grid gap-2.5">
                {findings.map((f) => (
                  <li key={f.id} className="rounded-[12px] border border-[#dde4ed] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] font-extrabold">{f.title}</span>
                      <StatusChip tone={f.severity === 'blocking' ? 'red' : 'amber'} className="h-[24px] text-[11.5px]">
                        {f.severity === 'blocking' ? 'Blocking' : 'Controlled'}
                      </StatusChip>
                    </div>
                    <div className="mt-1 text-[13px] font-semibold text-[#2e3a4d]">{roleShort(f.roleKey, f.roleName)}</div>
                    <p className="mt-1 text-[13px] leading-snug text-[#4a5568]">{f.description}</p>
                    <p className="mt-1.5 break-words font-mono text-[11.5px] text-[#6d7a8f]">{f.permissions.join(' + ')}</p>
                    {f.mitigation && <p className="mt-1.5 text-[12.5px] font-semibold leading-snug text-[#8c5a0b]">{f.mitigation}</p>}
                  </li>
                ))}
              </ul>
            )}
            {blocking.length === 0 && controlled.length === 0 && <p className="text-[13px] text-[#6d7a8f]">No conflicting combinations found.</p>}
          </>
        )}
        <OsButton className="h-[44px] w-full rounded-[10px] text-[14px]" onClick={onScan} loading={scanning}>
          Run SoD scan
        </OsButton>
        {data && (
          <p className="text-center text-[12.5px] text-[#6d7a8f]">
            Last scan {scannedAt} CAT · {data.sod.rulesChecked} rules across {data.sod.rolesScanned} roles
          </p>
        )}
      </div>
    </OsCard>
  );
}
