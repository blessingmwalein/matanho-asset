'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NAV_TABS, NAV_TAB_LABELS, P, type NavFeePolicyView, type NavOverrideView, type NavPortfolioOption, type NavRestatementView, type NavRunDetail, type NavRunSummary, type NavSummary, type NavTab, type NavUnitEventView, type NavUnitsOverview, type NavWorkbench, NAV_FEE_POLICY_SOURCE_LABELS, NAV_FEE_POLICY_STATUS_LABELS, formatDate, formatDateTime, formatPercent } from '@nexus/shared';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { ExportMenu } from '@/components/os/export-menu';
import { OsCard, OsPageHeader, UnderlineTabs } from '@/components/os/os-ui';
import { Skeleton } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { Input, Label, Textarea } from '@/components/ui/input';
import { NavBridgePanel, NavExceptionPanel, NavFeeEvidencePanel, navMoney } from './nav-fee-accrual';

type RunsQuery = { portfolioId?: string; page: number; pageSize: number };
type Paged<T> = { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } };

const STATUS_TONE: Record<NavRunSummary['status'], string> = {
  DRAFT: 'text-amber-700',
  IN_REVIEW: 'text-blue-700',
  BLOCKED: 'text-red-700',
  RELEASED: 'text-green-700',
  SUPERSEDED: 'text-slate-600',
  INVALIDATED: 'text-slate-600',
};

const baseQuery: RunsQuery = { page: 1, pageSize: 20 };
const isNavTab = (value: string | null): value is NavTab => !!value && (NAV_TABS as readonly string[]).includes(value);

export function NavWorkspace() {
  const qc = useQueryClient();
  const can = useCan();
  const sp = useSearchParams();
  const [query, setQuery] = React.useState<RunsQuery>(baseQuery);
  const [valuationDate, setValuationDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [selectedRunId, setSelectedRunId] = React.useState<string | null>(sp.get('runId'));
  const [tab, setTab] = React.useState<NavTab>(isNavTab(sp.get('tab')) ? (sp.get('tab') as NavTab) : 'valuation');
  const [calcNote, setCalcNote] = React.useState('');
  const [submitNote, setSubmitNote] = React.useState('');
  const [releaseNote, setReleaseNote] = React.useState('');
  const [returnReason, setReturnReason] = React.useState('');
  const [overrideDecisionNote, setOverrideDecisionNote] = React.useState('');
  const [feePolicyDecisionNote, setFeePolicyDecisionNote] = React.useState('');
  const [newPolicyEffectiveFrom, setNewPolicyEffectiveFrom] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [newPolicyManagementFeePct, setNewPolicyManagementFeePct] = React.useState('1');
  const [newPolicyPerformanceFeePct, setNewPolicyPerformanceFeePct] = React.useState('0');
  const [newPolicyNote, setNewPolicyNote] = React.useState('');
  const canManage = can(P.NAV_MANAGE);
  const canApprove = can(P.NAV_APPROVE);

  const portfolios = useQuery({ queryKey: ['nav', 'portfolios'], queryFn: () => api<NavPortfolioOption[]>('/nav/portfolios'), staleTime: 30_000 });
  const summary = useQuery({ queryKey: ['nav', 'summary'], queryFn: () => api<NavSummary>('/nav/summary'), staleTime: 30_000 });

  React.useEffect(() => {
    if (!query.portfolioId && portfolios.data?.length) {
      setQuery((prev) => ({ ...prev, portfolioId: portfolios.data?.[0]?.portfolio.id }));
    }
  }, [portfolios.data, query.portfolioId]);

  const runs = useQuery({
    queryKey: ['nav', 'runs', query],
    queryFn: () => api<Paged<NavRunSummary>>('/nav/runs', { query }),
    enabled: !!query.portfolioId,
  });
  const workbench = useQuery({
    queryKey: ['nav', 'workbench', query.portfolioId, valuationDate],
    queryFn: () => api<NavWorkbench>('/nav/workbench', { query: { portfolioId: query.portfolioId!, valuationDate } }),
    enabled: !!query.portfolioId,
    staleTime: 30_000,
  });

  React.useEffect(() => {
    if (!selectedRunId && runs.data?.data.length) {
      setSelectedRunId(runs.data.data[0]?.id ?? null);
    }
  }, [runs.data?.data, selectedRunId]);

  const selectedRun = useQuery({
    queryKey: ['nav', 'runs', selectedRunId],
    queryFn: () => api<NavRunDetail>(`/nav/runs/${selectedRunId}`),
    enabled: !!selectedRunId,
  });
  const overrides = useQuery({
    queryKey: ['nav', 'overrides', query.portfolioId],
    queryFn: () => api<Paged<NavOverrideView>>('/nav/overrides', { query: { portfolioId: query.portfolioId, page: 1, pageSize: 50 } }),
    enabled: !!query.portfolioId && tab === 'overrides',
  });
  const feePolicies = useQuery({
    queryKey: ['nav', 'fee-policies', query.portfolioId],
    queryFn: () => api<Paged<NavFeePolicyView>>('/nav/fee-policies', { query: { portfolioId: query.portfolioId, page: 1, pageSize: 50 } }),
    enabled: !!query.portfolioId && tab === 'policy',
  });
  const restatements = useQuery({
    queryKey: ['nav', 'restatements', query.portfolioId],
    queryFn: () => api<Paged<NavRestatementView>>('/nav/restatements', { query: { portfolioId: query.portfolioId, page: 1, pageSize: 50 } }),
    enabled: !!query.portfolioId && tab === 'corrections',
  });
  const unitsOverview = useQuery({
    queryKey: ['nav', 'units', query.portfolioId],
    queryFn: () => api<NavUnitsOverview>('/nav/units', { query: { portfolioId: query.portfolioId! } }),
    enabled: !!query.portfolioId && tab === 'policy',
  });
  const unitEvents = useQuery({
    queryKey: ['nav', 'unit-events', query.portfolioId],
    queryFn: () => api<Paged<NavUnitEventView>>('/nav/unit-events', { query: { portfolioId: query.portfolioId, page: 1, pageSize: 20 } }),
    enabled: !!query.portfolioId && tab === 'policy',
  });

  const canPrev = query.page > 1;
  const canNext = (runs.data?.meta.page ?? 1) < (runs.data?.meta.totalPages ?? 1);
  const selected = selectedRun.data;

  const calculate = useMutation({
    mutationFn: () => {
      if (!query.portfolioId) throw new Error('Select a portfolio first.');
      if (!valuationDate) throw new Error('Select a valuation date.');
      return api<NavRunSummary>('/nav/runs', {
        method: 'POST',
        body: { portfolioId: query.portfolioId, valuationDate, note: calcNote.trim() || undefined },
      });
    },
    onSuccess: (run) => {
      toast.success(`NAV run ${run.ref} created.`);
      setCalcNote('');
      setSelectedRunId(run.id);
      void qc.invalidateQueries({ queryKey: ['nav'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to calculate NAV run.'),
  });

  const submitRun = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error('Select a run first.');
      return api<NavRunSummary>(`/nav/runs/${selected.id}/submit`, { method: 'POST', body: { note: submitNote.trim() || undefined } });
    },
    onSuccess: () => {
      toast.success('Run submitted for review.');
      setSubmitNote('');
      void qc.invalidateQueries({ queryKey: ['nav'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to submit run.'),
  });

  const returnRun = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error('Select a run first.');
      return api<NavRunSummary>(`/nav/runs/${selected.id}/return`, { method: 'POST', body: { reason: returnReason.trim() } });
    },
    onSuccess: () => {
      toast.success('Run returned to draft.');
      setReturnReason('');
      void qc.invalidateQueries({ queryKey: ['nav'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to return run.'),
  });

  const releaseRun = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error('Select a run first.');
      return api<NavRunSummary>(`/nav/runs/${selected.id}/release`, { method: 'POST', body: { note: releaseNote.trim() || undefined } });
    },
    onSuccess: () => {
      toast.success('Run released.');
      setReleaseNote('');
      void qc.invalidateQueries({ queryKey: ['nav'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to release run.'),
  });
  const approveOverride = useMutation({
    mutationFn: (id: string) => api<NavOverrideView>(`/nav/overrides/${id}/approve`, { method: 'POST', body: { note: overrideDecisionNote.trim() || undefined } }),
    onSuccess: () => {
      toast.success('Override approved.');
      setOverrideDecisionNote('');
      void qc.invalidateQueries({ queryKey: ['nav', 'overrides'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to approve override.'),
  });
  const rejectOverride = useMutation({
    mutationFn: (id: string) => api<NavOverrideView>(`/nav/overrides/${id}/reject`, { method: 'POST', body: { note: overrideDecisionNote.trim() } }),
    onSuccess: () => {
      toast.success('Override rejected.');
      setOverrideDecisionNote('');
      void qc.invalidateQueries({ queryKey: ['nav', 'overrides'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to reject override.'),
  });
  const approveFeePolicy = useMutation({
    mutationFn: (id: string) => api<NavFeePolicyView>(`/nav/fee-policies/${id}/approve`, { method: 'POST', body: { note: feePolicyDecisionNote.trim() || undefined } }),
    onSuccess: () => {
      toast.success('Fee policy approved.');
      setFeePolicyDecisionNote('');
      void qc.invalidateQueries({ queryKey: ['nav', 'fee-policies'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to approve fee policy.'),
  });
  const rejectFeePolicy = useMutation({
    mutationFn: (id: string) => api<NavFeePolicyView>(`/nav/fee-policies/${id}/reject`, { method: 'POST', body: { note: feePolicyDecisionNote.trim() } }),
    onSuccess: () => {
      toast.success('Fee policy rejected.');
      setFeePolicyDecisionNote('');
      void qc.invalidateQueries({ queryKey: ['nav', 'fee-policies'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to reject fee policy.'),
  });
  const createFeePolicy = useMutation({
    mutationFn: () => {
      if (!query.portfolioId) throw new Error('Select a portfolio first.');
      return api<NavFeePolicyView>('/nav/fee-policies', {
        method: 'POST',
        body: {
          portfolioId: query.portfolioId,
          effectiveFrom: newPolicyEffectiveFrom,
          managementFeePct: Number(newPolicyManagementFeePct),
          performanceFeePct: Number(newPolicyPerformanceFeePct),
          note: newPolicyNote.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success('Fee policy draft created.');
      setNewPolicyNote('');
      void qc.invalidateQueries({ queryKey: ['nav', 'fee-policies'] });
      void qc.invalidateQueries({ queryKey: ['nav', 'portfolios'] });
      void qc.invalidateQueries({ queryKey: ['nav', 'workbench'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed to create fee policy draft.'),
  });

  return (
    <>
      <OsPageHeader
        eyebrow="Valuation workbench"
        title="NAV & Valuation"
        actions={
          <>
            <ExportMenu dataset="nav-runs" label="Export runs" params={query} />
            {canManage && (
              <Button
                variant="osPrimary"
                size="os"
                disabled={!query.portfolioId || !valuationDate || !workbench.data?.calculate.allowed}
                loading={calculate.isPending}
                onClick={() => calculate.mutate()}
                title={workbench.data?.calculate.reason ?? undefined}
              >
                Calculate run
              </Button>
            )}
          </>
        }
      />
      <UnderlineTabs tabs={NAV_TABS.map((key) => ({ key, label: NAV_TAB_LABELS[key] }))} value={tab} onChange={(next) => setTab(next as NavTab)} />
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryChip label="Open runs" value={summary.data?.openRuns} />
        <SummaryChip label="Blocked runs" value={summary.data?.blockedRuns} />
        <SummaryChip label="In review" value={summary.data?.inReview} />
        <SummaryChip label="Awaiting my approval" value={summary.data?.awaitingMyApproval} />
      </div>
      {tab === 'overrides' ? (
        <OsCard className="p-4">
          <div className="mb-3 space-y-2">
            <Label htmlFor="nav-override-decision-note">Decision note (optional for approve, required for reject)</Label>
            <Textarea id="nav-override-decision-note" rows={2} value={overrideDecisionNote} onChange={(e) => setOverrideDecisionNote(e.target.value)} placeholder="Reason or context for override decision" />
          </div>
          {overrides.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : overrides.isError ? (
            <ErrorState message={(overrides.error as Error).message} onRetry={() => overrides.refetch()} />
          ) : overrides.data && overrides.data.data.length === 0 ? (
            <EmptyState title="No overrides yet" description="No NAV price overrides were requested for this portfolio." />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="px-2 py-2">Run</th>
                    <th className="px-2 py-2">Security</th>
                    <th className="px-2 py-2 text-right">Original</th>
                    <th className="px-2 py-2 text-right">Override</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {overrides.data?.data.map((item) => (
                    <tr key={item.id} className="border-b">
                      <td className="px-2 py-2">
                        <div className="font-medium">{item.run.ref}</div>
                        <div className="text-xs text-muted-foreground">{formatDate(item.requestedAt)}</div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="font-medium">{item.security.ticker}</div>
                        <div className="text-xs text-muted-foreground">{item.security.name}</div>
                      </td>
                      <td className="px-2 py-2 text-right">{item.originalPrice ?? '—'}</td>
                      <td className="px-2 py-2 text-right">{item.overridePrice}</td>
                      <td className="px-2 py-2">{item.status}</td>
                      <td className="px-2 py-2 text-right">
                        <div className="inline-flex gap-2">
                          <Button size="sm" disabled={!canApprove || !item.actions.approve} loading={approveOverride.isPending} onClick={() => approveOverride.mutate(item.id)}>
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!canApprove || !item.actions.reject || overrideDecisionNote.trim().length < 3}
                            loading={rejectOverride.isPending}
                            onClick={() => rejectOverride.mutate(item.id)}
                          >
                            Reject
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </OsCard>
      ) : tab === 'policy' ? (
        <OsCard className="p-4">
          {canManage ? (
            <div className="mb-4 rounded border p-3">
              <h3 className="mb-2 text-sm font-semibold">Create draft fee policy</h3>
              <div className="grid gap-2 md:grid-cols-2">
                <label className="grid gap-1">
                  <span className="text-xs text-muted-foreground">Effective from</span>
                  <Input type="date" value={newPolicyEffectiveFrom} onChange={(e) => setNewPolicyEffectiveFrom(e.target.value)} />
                </label>
                <label className="grid gap-1">
                  <span className="text-xs text-muted-foreground">Management fee %</span>
                  <Input type="number" min={0} max={10} step={0.0001} value={newPolicyManagementFeePct} onChange={(e) => setNewPolicyManagementFeePct(e.target.value)} />
                </label>
                <label className="grid gap-1">
                  <span className="text-xs text-muted-foreground">Performance fee %</span>
                  <Input type="number" min={0} max={50} step={0.0001} value={newPolicyPerformanceFeePct} onChange={(e) => setNewPolicyPerformanceFeePct(e.target.value)} />
                </label>
                <label className="grid gap-1 md:col-span-2">
                  <span className="text-xs text-muted-foreground">Note (optional)</span>
                  <Textarea rows={2} value={newPolicyNote} onChange={(e) => setNewPolicyNote(e.target.value)} placeholder="Reason/context for this fee policy change" />
                </label>
              </div>
              <div className="mt-2">
                <Button
                  size="sm"
                  loading={createFeePolicy.isPending}
                  disabled={!query.portfolioId || !newPolicyEffectiveFrom || Number.isNaN(Number(newPolicyManagementFeePct)) || Number.isNaN(Number(newPolicyPerformanceFeePct))}
                  onClick={() => createFeePolicy.mutate()}
                >
                  Create draft
                </Button>
              </div>
            </div>
          ) : null}
          <div className="mb-4 grid gap-2 md:grid-cols-4">
            <SummaryChip label="Units outstanding" valueText={unitsOverview.data?.unitsOutstanding ?? '—'} />
            <SummaryChip label="Last valuation date" valueText={unitsOverview.data?.lastValuationDate ? formatDate(unitsOverview.data.lastValuationDate) : '—'} />
            <SummaryChip label="Last NAV per unit" valueText={unitsOverview.data?.lastNavPerUnit ?? '—'} />
            <SummaryChip label="Last run" valueText={unitsOverview.data?.lastRun?.ref ?? '—'} />
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            The management fee accrues daily on the previous official NAV (act/365) from the policy in force on each valuation date. A drafted policy needs a different approver; approving it supersedes the previous one. The performance fee is recorded, not accrued.
          </p>
          <div className="mb-3 space-y-2">
            <Label htmlFor="nav-fee-policy-decision-note">Decision note (optional for approve, required for reject)</Label>
            <Textarea id="nav-fee-policy-decision-note" rows={2} value={feePolicyDecisionNote} onChange={(e) => setFeePolicyDecisionNote(e.target.value)} placeholder="Reason or context for policy decision" />
          </div>
          {feePolicies.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : feePolicies.isError ? (
            <ErrorState message={(feePolicies.error as Error).message} onRetry={() => feePolicies.refetch()} />
          ) : feePolicies.data && feePolicies.data.data.length === 0 ? (
            <EmptyState title="No fee policies yet" description="No NAV fee policies were created for this portfolio yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="px-2 py-2">Version</th>
                    <th className="px-2 py-2">Effective from</th>
                    <th className="px-2 py-2 text-right">Mgmt fee %</th>
                    <th className="px-2 py-2 text-right">Perf. fee % (recorded)</th>
                    <th className="px-2 py-2">Source</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2">Prepared / decided by</th>
                    <th className="px-2 py-2">In force</th>
                    <th className="px-2 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {feePolicies.data?.data.map((item) => (
                    <tr key={item.id} className="border-b">
                      <td className="px-2 py-2">v{item.version}</td>
                      <td className="px-2 py-2">{formatDate(item.effectiveFrom)}</td>
                      <td className="px-2 py-2 text-right">{formatPercent(Number(item.managementFeePct), 4)}</td>
                      <td className="px-2 py-2 text-right">{formatPercent(Number(item.performanceFeePct), 4)}</td>
                      <td className="px-2 py-2">{NAV_FEE_POLICY_SOURCE_LABELS[item.source]}</td>
                      <td className="px-2 py-2">{NAV_FEE_POLICY_STATUS_LABELS[item.status]}</td>
                      <td className="px-2 py-2">
                        <div>{item.createdBy.name ?? '—'}</div>
                        <div className="text-xs text-muted-foreground">{item.decidedBy ? `${item.decidedBy.name ?? '—'} · ${formatDate(item.decidedAt)}` : 'Awaiting a different approver'}</div>
                        {item.note ? <div className="text-xs text-muted-foreground">{item.note}</div> : null}
                      </td>
                      <td className="px-2 py-2">{item.inForce ? 'Yes' : 'No'}</td>
                      <td className="px-2 py-2 text-right">
                        <div className="inline-flex gap-2">
                          <Button size="sm" disabled={!canApprove || !item.actions.approve} loading={approveFeePolicy.isPending} onClick={() => approveFeePolicy.mutate(item.id)}>
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!canApprove || !item.actions.reject || feePolicyDecisionNote.trim().length < 3}
                            loading={rejectFeePolicy.isPending}
                            onClick={() => rejectFeePolicy.mutate(item.id)}
                          >
                            Reject
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-semibold">Latest unit events</h3>
            {unitEvents.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : unitEvents.isError ? (
              <ErrorState message={(unitEvents.error as Error).message} onRetry={() => unitEvents.refetch()} />
            ) : unitEvents.data && unitEvents.data.data.length === 0 ? (
              <EmptyState title="No unit events yet" description="Unit issue/redemption events will appear after NAV runs are produced and released." />
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-2 py-2">Date</th>
                      <th className="px-2 py-2">Kind</th>
                      <th className="px-2 py-2">Run</th>
                      <th className="px-2 py-2 text-right">Units</th>
                      <th className="px-2 py-2 text-right">Amount</th>
                      <th className="px-2 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unitEvents.data?.data.map((item) => (
                      <tr key={item.id} className="border-b">
                        <td className="px-2 py-2">{formatDate(item.valueDate)}</td>
                        <td className="px-2 py-2">{item.kind}</td>
                        <td className="px-2 py-2">{item.run.ref}</td>
                        <td className="px-2 py-2 text-right">{item.units}</td>
                        <td className="px-2 py-2 text-right">{navMoney(item.amount, item.portfolio.baseCurrency)}</td>
                        <td className="px-2 py-2">{item.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </OsCard>
      ) : tab === 'corrections' ? (
        <OsCard className="p-4">
          {restatements.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : restatements.isError ? (
            <ErrorState message={(restatements.error as Error).message} onRetry={() => restatements.refetch()} />
          ) : restatements.data && restatements.data.data.length === 0 ? (
            <EmptyState title="No corrections yet" description="No released correction restatements exist for this portfolio." />
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="px-2 py-2">Restatement</th>
                    <th className="px-2 py-2">Valuation date</th>
                    <th className="px-2 py-2 text-right">Old NAV</th>
                    <th className="px-2 py-2 text-right">New NAV</th>
                    <th className="px-2 py-2 text-right">Delta</th>
                    <th className="px-2 py-2">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {restatements.data?.data.map((item) => (
                    <tr key={item.id} className="border-b">
                      <td className="px-2 py-2">
                        <div className="font-medium">{item.ref}</div>
                        <div className="text-xs text-muted-foreground">
                          {item.superseded.ref} → {item.run.ref}
                        </div>
                        <div className="text-xs text-muted-foreground">{item.reason}</div>
                      </td>
                      <td className="px-2 py-2">{formatDate(item.valuationDate)}</td>
                      <td className="px-2 py-2 text-right">{navMoney(item.oldNav, item.portfolio.baseCurrency)}</td>
                      <td className="px-2 py-2 text-right">{navMoney(item.newNav, item.portfolio.baseCurrency)}</td>
                      <td className="px-2 py-2 text-right">{navMoney(item.delta, item.portfolio.baseCurrency)}</td>
                      <td className="px-2 py-2">{formatDateTime(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </OsCard>
      ) : tab !== 'valuation' && tab !== 'runs' ? (
        <OsCard className="p-4">
          <EmptyState title={`${NAV_TAB_LABELS[tab]} coming next`} description="This tab is the next NAV wave slice. The backend workflow endpoints are already in place and will be surfaced here next." />
        </OsCard>
      ) : (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <OsCard className="p-4">
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Portfolio</span>
              <select
                className="h-10 min-w-[240px] rounded-md border border-border bg-background px-3"
                value={query.portfolioId ?? ''}
                onChange={(e) => {
                  setSelectedRunId(null);
                  setQuery({ ...baseQuery, portfolioId: e.target.value || undefined });
                  setValuationDate(new Date().toISOString().slice(0, 10));
                }}
              >
                {portfolios.data?.map((item) => (
                  <option key={item.portfolio.id} value={item.portfolio.id}>
                    {item.portfolio.ref} · {item.portfolio.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Valuation date</span>
              <Input type="date" className="min-w-[180px]" value={valuationDate} onChange={(e) => setValuationDate(e.target.value)} />
            </label>
          </div>

          {runs.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : runs.isError ? (
            <ErrorState message={(runs.error as Error).message} onRetry={() => runs.refetch()} />
          ) : runs.data && runs.data.data.length === 0 ? (
            <EmptyState title="No NAV runs yet" description="Run calculation once to create the first valuation version." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-2 py-2">Run</th>
                      <th className="px-2 py-2">Date</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2 text-right">NAV</th>
                      <th className="px-2 py-2 text-right">Coverage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.data?.data.map((run) => (
                      <tr
                        key={run.id}
                        className={`cursor-pointer border-b hover:bg-accent/30 ${selectedRunId === run.id ? 'bg-accent/40' : ''}`}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        <td className="px-2 py-2">
                          <div className="font-medium">{run.ref}</div>
                          <div className="text-xs text-muted-foreground">v{run.version}</div>
                        </td>
                        <td className="px-2 py-2">{formatDate(run.valuationDate)}</td>
                        <td className={`px-2 py-2 font-medium ${STATUS_TONE[run.status]}`}>{run.status.replace('_', ' ')}</td>
                        <td className="px-2 py-2 text-right">{navMoney(run.nav, run.currency)}</td>
                        <td className="px-2 py-2 text-right">{formatPercent(Number(run.priceCoveragePct), 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  Page {runs.data?.meta.page} of {runs.data?.meta.totalPages}
                </span>
                <div className="flex gap-2">
                  <button className="rounded border px-3 py-1 disabled:opacity-50" disabled={!canPrev} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}>
                    Previous
                  </button>
                  <button className="rounded border px-3 py-1 disabled:opacity-50" disabled={!canNext} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </OsCard>

        <OsCard className="p-4">
          <h2 className="mb-3 text-base font-semibold">Run details</h2>
          {selectedRun.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-6 w-44" />
            </div>
          ) : selectedRun.error ? (
            <ErrorState message={selectedRun.error instanceof ApiError ? selectedRun.error.message : 'Failed to load run details'} onRetry={() => selectedRun.refetch()} />
          ) : !selected ? (
            <EmptyState title="Select a run" description="Pick a row on the left to inspect version details." />
          ) : (
            <div className="space-y-2 text-sm">
              {canManage && (
                <div className="mb-2 space-y-2 rounded border p-2">
                  <Label htmlFor="nav-calc-note">Calculation note (optional)</Label>
                  <Textarea id="nav-calc-note" rows={2} placeholder="Calculation note (optional)" value={calcNote} onChange={(e) => setCalcNote(e.target.value)} />
                  {workbench.data?.calculate.reason ? <p className="text-xs text-red-700">{workbench.data.calculate.reason}</p> : null}
                </div>
              )}
              <Detail label="Reference" value={selected.ref} />
              <Detail label="Portfolio" value={`${selected.portfolio.ref} · ${selected.portfolio.name}`} />
              <Detail label="Valuation date" value={formatDate(selected.valuationDate)} />
              <Detail label="Prepared by" value={`${selected.preparedBy.name} · ${formatDateTime(selected.preparedAt)}`} />
              <Detail label="Status" value={selected.status} />
              <Detail label="Mode" value={selected.mode} />
              <Detail label="NAV" value={navMoney(selected.nav, selected.currency)} />
              <Detail label="Gross assets" value={navMoney(selected.grossAssets, selected.currency)} />
              <Detail label="Accrued fees" value={navMoney(selected.accruedFees, selected.currency)} />
              <Detail label="Units outstanding" value={selected.unitsOutstanding} />
              <Detail label="NAV per unit" value={selected.navPerUnit ?? '—'} />
              <Detail label="Open material exceptions" value={String(selected.openMaterialExceptions)} />
              <Detail label="Open warning exceptions" value={String(selected.openWarnExceptions)} />
              <NavBridgePanel run={selected} />
              <NavFeeEvidencePanel run={selected} />
              <NavExceptionPanel run={selected} />
              <div className="mt-2 space-y-2 rounded border p-2">
                {canManage && selected.storedStatus === 'DRAFT' && (
                  <>
                    <Label htmlFor="nav-submit-note">Submit note (optional)</Label>
                    <Textarea id="nav-submit-note" rows={2} placeholder="Note for checker (optional)" value={submitNote} onChange={(e) => setSubmitNote(e.target.value)} />
                    <Button loading={submitRun.isPending} onClick={() => submitRun.mutate()}>
                      Submit for review
                    </Button>
                  </>
                )}
                {canApprove && selected.storedStatus === 'IN_REVIEW' && (
                  <>
                    <Label htmlFor="nav-return-reason">Return reason</Label>
                    <Textarea id="nav-return-reason" rows={2} placeholder="Reason for returning to draft" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
                    <div className="flex gap-2">
                      <Button variant="secondary" loading={returnRun.isPending} disabled={returnReason.trim().length < 3} onClick={() => returnRun.mutate()}>
                        Return to draft
                      </Button>
                      <Button variant="primary" loading={releaseRun.isPending} onClick={() => releaseRun.mutate()}>
                        Release run
                      </Button>
                    </div>
                    <Label htmlFor="nav-release-note">Release note (optional)</Label>
                    <Textarea id="nav-release-note" rows={2} placeholder="Release note (optional)" value={releaseNote} onChange={(e) => setReleaseNote(e.target.value)} />
                  </>
                )}
              </div>
            </div>
          )}
        </OsCard>
      </div>
      )}
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b pb-1">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

function SummaryChip({ label, value, valueText }: { label: string; value?: number; valueText?: string }) {
  return (
    <OsCard className="p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">{valueText ?? value ?? '—'}</div>
    </OsCard>
  );
}
