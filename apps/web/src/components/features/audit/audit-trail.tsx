'use client';

import * as React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { formatDateTime, titleCase } from '@nexus/shared';
import { api, type Paged } from '@/lib/api';
import { useListState } from '@/lib/use-list-state';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { DataTable } from '@/components/nx/data-table';
import { FilterBar, FilterSelect, SearchInput } from '@/components/nx/filters';
import { InfoList, InfoRow } from '@/components/nx/layout';
import { DetailSection } from '@/components/nx/blocks';
import { ExportMenu } from '@/components/os/export-menu';
import { OsCard, OsCardHeader } from '@/components/os/os-ui';

export interface AuditRow {
  id: string;
  createdAt: string;
  actorEmail: string | null;
  actorRole: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  before: unknown;
  after: unknown;
  metadata: unknown;
  ip: string | null;
}

const dateInput = 'h-9 rounded-md border border-input bg-surface px-2.5 text-[12.5px] outline-none hover:border-[#c9c5bb] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12';

/**
 * Immutable audit trail: server-side search, entity and date filters, and an event drawer with before/after/metadata.
 * (Moved out of the settings page; shown at /internal/admin/audit.)
 */
export function AuditTrail() {
  const list = useListState({ pageSize: 25 });
  const [open, setOpen] = React.useState<AuditRow | null>(null);
  const types = useQuery({ queryKey: ['audit-types'], queryFn: () => api<Array<{ entityType: string; count: number }>>('/admin/audit/entity-types') });
  const q = useQuery({ queryKey: ['admin-audit', list.params], queryFn: () => api<Paged<AuditRow>>('/admin/audit', { query: list.params }), placeholderData: keepPreviousData });

  const columns = React.useMemo<ColumnDef<AuditRow>[]>(
    () => [
      { id: 'at', header: 'When', cell: ({ row }) => <span className="num whitespace-nowrap">{formatDateTime(row.original.createdAt)}</span> },
      {
        id: 'actor',
        header: 'Actor',
        cell: ({ row }) => (
          <div>
            <div className="truncate">{row.original.actorEmail ?? <span className="text-ink-3">System / public</span>}</div>
            {row.original.actorRole && <div className="text-[11px] text-muted-foreground">{titleCase(row.original.actorRole)}</div>}
          </div>
        ),
      },
      { id: 'action', header: 'Action', cell: ({ row }) => <span className="font-mono text-[11.5px] font-semibold">{row.original.action}</span> },
      {
        id: 'entity',
        header: 'Entity',
        cell: ({ row }) => (
          <div>
            {row.original.entityType}
            {row.original.entityId && <div className="num max-w-[200px] truncate text-[11px] text-muted-foreground">{row.original.entityId}</div>}
          </div>
        ),
      },
    ],
    [],
  );

  const filtered = !!list.state.q || Object.values(list.state.filters).some(Boolean);

  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader eyebrow="Audit trail" title="Append-only record of business events" description="Business events, access denials and document access. Rows cannot be edited or deleted, even by administrators." actions={<ExportMenu dataset="audit-trail" compact params={list.params} />} />
      <div className="mt-2">
        <FilterBar>
          <SearchInput value={list.state.q} onChange={list.setQ} placeholder="Search action, actor or entity id…" />
          <FilterSelect label="Entity" value={list.state.filters.entityType} onChange={(v) => list.setFilter('entityType', v)} options={(types.data ?? []).map((t) => ({ value: t.entityType, label: `${t.entityType} (${t.count})` }))} />
          <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            From
            <input type="date" className={dateInput} value={list.state.filters.from ?? ''} onChange={(e) => list.setFilter('from', e.target.value || undefined)} aria-label="From date" />
          </label>
          <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            To
            <input type="date" className={dateInput} value={list.state.filters.to ?? ''} onChange={(e) => list.setFilter('to', e.target.value || undefined)} aria-label="To date" />
          </label>
          {filtered && (
            <button type="button" onClick={list.reset} className="text-[12px] font-semibold text-primary hover:underline">
              Clear filters
            </button>
          )}
        </FilterBar>
        <DataTable
          columns={columns}
          data={q.data?.data}
          loading={q.isFetching}
          error={q.error ? (q.error as Error).message : null}
          onRetry={() => void q.refetch()}
          meta={q.data?.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          onRowClick={setOpen}
          activeId={open?.id}
          dense
          emptyTitle="No audit events"
          emptyDescription={filtered ? 'No events match the current filters.' : undefined}
        />
      </div>
      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent eyebrow="Audit event" title={open?.action ?? ''} description={open && formatDateTime(open.createdAt)}>
          {open && (
            <>
              <DetailSection title="Who and what">
                <InfoList>
                  <InfoRow label="Actor">{open.actorEmail ?? 'System / public'}</InfoRow>
                  <InfoRow label="Role">{open.actorRole ? titleCase(open.actorRole) : '—'}</InfoRow>
                  <InfoRow label="Entity">{open.entityType}</InfoRow>
                  <InfoRow label="Entity id" mono>
                    {open.entityId ?? '—'}
                  </InfoRow>
                  <InfoRow label="IP address" mono>
                    {open.ip ?? '—'}
                  </InfoRow>
                </InfoList>
              </DetailSection>
              {(
                [
                  ['Before', open.before],
                  ['After', open.after],
                  ['Metadata', open.metadata],
                ] as const
              ).map(([label, v]) =>
                v ? (
                  <DetailSection key={label} title={label}>
                    <pre className="nx-scroll max-h-[260px] overflow-auto rounded-md border border-border-soft bg-surface-2 p-3 font-mono text-[11px] leading-relaxed">{JSON.stringify(v, null, 2)}</pre>
                  </DetailSection>
                ) : null,
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </OsCard>
  );
}
