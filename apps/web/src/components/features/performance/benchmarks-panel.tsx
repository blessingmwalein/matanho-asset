'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck, Download, FilePlus2, FileUp, Plus, Trash2 } from 'lucide-react';
import { ASSET_CLASSES, ASSET_CLASS_LABELS, CURRENCIES, P, benchmarkIndexImportSchema, benchmarkSchema, formatDate, type AssetClass } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Input, Label, Textarea, inputBase } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/controls';
import { EmptyState, ErrorState } from '@/components/nx/layout';
import { OsButton, OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { csvCell, downloadText } from '@/components/features/market-data/types';
import { downloadCsv } from '@/components/features/operations/csv';
import type { BenchmarkRow, IndexImportResult, PerfData } from './types';

const INDEX_TEMPLATE = 'benchmark,assetClass,date,level\nBALANCED,EQUITY,2026-10-31,1204.5300\nBALANCED,FIXED_INCOME,2026-10-31,1081.2200\n';
const MAX_BYTES = 1_000_000;
const selectCls = cn(inputBase, 'h-9 cursor-pointer');
const todayIso = () => new Date().toISOString().slice(0, 10);

function Banner({ message, tone = 'error' }: { message: string; tone?: 'error' | 'ok' }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2 rounded-md border px-3 py-2.5 text-[12.5px]', tone === 'error' ? 'border-[#e6c3c9] bg-danger-soft text-danger' : 'border-[#96d3c4] bg-[#f0faf7] text-[#087a61]')}>
      {tone === 'error' ? <CircleAlert className="mt-px size-4 shrink-0" /> : <CircleCheck className="mt-px size-4 shrink-0" />}
      <span>{message}</span>
    </div>
  );
}

/* ═══ New benchmark ═════════════════════════════════════════════════════════════ */
interface WeightRowState {
  assetClass: AssetClass;
  weightPct: string;
}

function NewBenchmarkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [form, setForm] = React.useState({ key: '', name: '', description: '', currency: 'USD', effectiveFrom: todayIso() });
  const [weights, setWeights] = React.useState<WeightRowState[]>([
    { assetClass: 'EQUITY', weightPct: '60' },
    { assetClass: 'FIXED_INCOME', weightPct: '30' },
    { assetClass: 'CASH', weightPct: '10' },
  ]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setForm({ key: '', name: '', description: '', currency: 'USD', effectiveFrom: todayIso() });
    setWeights([
      { assetClass: 'EQUITY', weightPct: '60' },
      { assetClass: 'FIXED_INCOME', weightPct: '30' },
      { assetClass: 'CASH', weightPct: '10' },
    ]);
    setErrors({});
    setError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const total = weights.reduce((a, w) => a + (Number.isFinite(parseFloat(w.weightPct)) ? parseFloat(w.weightPct) : 0), 0);
  const m = useMutation({
    mutationFn: (body: unknown) => api<BenchmarkRow>('/performance/benchmarks', { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (b) => {
      toast.success(`Benchmark ${b.key} created`, { description: 'Import index levels for its asset classes before assigning it to a portfolio.' });
      key.reset();
      void qc.invalidateQueries({ queryKey: ['performance'] });
      void qc.invalidateQueries({ queryKey: ['insights', 'performance'] });
      onOpenChange(false);
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : 'The benchmark could not be saved. Check your connection and try again.');
      if (e instanceof ApiError && e.errors) setErrors(e.errors);
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = benchmarkSchema.safeParse({
      key: form.key.trim().toUpperCase(),
      name: form.name,
      description: form.description.trim() || undefined,
      currency: form.currency,
      effectiveFrom: form.effectiveFrom,
      weights: weights.map((w) => ({ assetClass: w.assetClass, weightPct: parseFloat(w.weightPct) })),
    });
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0] ?? '_')] ??= i.message;
      setErrors(fe);
      return;
    }
    setErrors({});
    m.mutate(parsed.data);
  };

  const err = (k: string) => errors[k] && <span role="alert" className="text-[11px] font-medium text-danger">{errors[k]}</span>;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" title="New benchmark" description="Strategic asset-class weights. Returns come from the index levels you import for each asset class.">
        <form onSubmit={submit} noValidate className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
            <div className="grid gap-1.5">
              <Label htmlFor="bm-key">Key</Label>
              <Input id="bm-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value.toUpperCase() })} maxLength={40} placeholder="BALANCED_60_40" aria-invalid={!!errors.key} />
              {err('key')}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="bm-name">Name</Label>
              <Input id="bm-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={100} aria-invalid={!!errors.name} />
              {err('name')}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="bm-desc">Description (optional)</Label>
            <Textarea id="bm-desc" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={300} />
            {err('description')}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="bm-ccy">Currency</Label>
              <select id="bm-ccy" className={selectCls} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="bm-eff">Weights effective from</Label>
              <Input id="bm-eff" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} aria-invalid={!!errors.effectiveFrom} />
              {err('effectiveFrom')}
            </div>
          </div>
          <div className="grid gap-2">
            <div className="flex items-baseline justify-between">
              <Label>Asset-class weights</Label>
              <span className={cn('num text-[12px] font-bold', Math.abs(total - 100) < 0.0001 ? 'text-[#087f5b]' : 'text-[#b32b43]')}>{total.toFixed(2)}% of 100%</span>
            </div>
            {weights.map((w, i) => (
              <div key={i} className="grid grid-cols-[1fr_120px_36px] items-center gap-2">
                <select aria-label="Asset class" className={selectCls} value={w.assetClass} onChange={(e) => setWeights(weights.map((x, j) => (j === i ? { ...x, assetClass: e.target.value as AssetClass } : x)))}>
                  {ASSET_CLASSES.map((c) => (
                    <option key={c} value={c}>
                      {ASSET_CLASS_LABELS[c]}
                    </option>
                  ))}
                </select>
                <Input aria-label="Weight percent" inputMode="decimal" value={w.weightPct} onChange={(e) => setWeights(weights.map((x, j) => (j === i ? { ...x, weightPct: e.target.value } : x)))} className="num text-right" />
                <Button type="button" variant="tertiary" size="icon" aria-label="Remove asset class" onClick={() => setWeights(weights.filter((_, j) => j !== i))} disabled={weights.length <= 1}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <div>
              <Button type="button" variant="secondary" size="sm" onClick={() => setWeights([...weights, { assetClass: 'OTHER', weightPct: '0' }])}>
                <Plus /> Add asset class
              </Button>
            </div>
            {err('weights')}
          </div>
          {error && <Banner message={error} />}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={m.isPending}>
              Create benchmark
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ═══ CSV import of index levels ═══════════════════════════════════════════════ */
function ImportIndexDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [csv, setCsv] = React.useState('');
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<IndexImportResult | null>(null);
  const [validated, setValidated] = React.useState<string | null>(null);
  const [committed, setCommitted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldError, setFieldError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setCsv('');
    setFileName(null);
    setResult(null);
    setValidated(null);
    setCommitted(false);
    setError(null);
    setFieldError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const run = useMutation({
    mutationFn: (dryRun: boolean) => api<IndexImportResult>('/performance/benchmarks/index-import', { method: 'POST', body: { csv, dryRun }, ...(dryRun ? {} : { idempotencyKey: key.get() }) }),
    onSuccess: (r, dryRun) => {
      setResult(r);
      setError(null);
      if (dryRun) setValidated(csv);
      else {
        setCommitted(true);
        key.reset();
        toast.success(`${r.inserted + r.updated} index level${r.inserted + r.updated === 1 ? '' : 's'} imported`, { description: r.rejected.length ? `${r.rejected.length} rejected row(s) were skipped.` : undefined });
        void qc.invalidateQueries({ queryKey: ['performance'] });
        void qc.invalidateQueries({ queryKey: ['insights', 'performance'] });
      }
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'The file could not be sent. Check your connection and try again.'),
  });

  const check = (dryRun: boolean) => {
    setError(null);
    const parsed = benchmarkIndexImportSchema.safeParse({ csv, dryRun });
    if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'Paste or upload a CSV');
    setFieldError(null);
    run.mutate(dryRun);
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_BYTES) return setError('That file is larger than 1 MB. Split it into smaller files.');
    setCsv(await f.text());
    setFileName(f.name);
    setResult(null);
    setValidated(null);
    setError(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const fresh = validated === csv && !!result;
  const writes = result ? result.inserted + result.updated : 0;
  const canImport = fresh && writes > 0 && !committed;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" title="Import index levels" description="Month-end (or any date) levels per benchmark and asset class. Validate first: nothing is written until you confirm, and importing the same file again changes nothing.">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-[560px] text-[12.5px] leading-relaxed text-[#5a677c]">
            First row must be the header <span className="num font-semibold">benchmark,assetClass,date,level</span>. The benchmark is its key, the asset class one of {ASSET_CLASSES.join(', ')} that the benchmark weights, dates are YYYY-MM-DD and cannot be in the future, and the level must be above zero.
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => downloadText('benchmark-index-template.csv', INDEX_TEMPLATE)}>
              <Download /> Template
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp /> Choose file
            </Button>
            <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label="Index CSV file" onChange={(e) => void onFile(e.target.files?.[0])} />
          </div>
        </div>
        <div className="mt-3 grid gap-1.5">
          <Label htmlFor="idx-csv">{fileName ? `CSV · ${fileName}` : 'Paste CSV'}</Label>
          <Textarea
            id="idx-csv"
            rows={8}
            spellCheck={false}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              setFileName(null);
            }}
            aria-invalid={!!fieldError}
            placeholder={INDEX_TEMPLATE}
            className="num font-mono text-[12px] leading-[1.5]"
          />
          {fieldError && <span role="alert" className="text-[11px] font-medium text-danger">{fieldError}</span>}
        </div>
        {error && <div className="mt-4"><Banner message={error} /></div>}
        {result && (
          <div className="mt-4 space-y-3" aria-live="polite">
            <Banner
              tone="ok"
              message={
                committed
                  ? `Imported ${result.inserted + result.updated} index level${result.inserted + result.updated === 1 ? '' : 's'} for ${result.benchmarks.join(', ') || 'no benchmark'}.`
                  : `Validated, nothing has been written yet.${result.from ? ` ${result.benchmarks.join(', ')} · ${formatDate(result.from)}${result.to && result.to !== result.from ? ` to ${formatDate(result.to)}` : ''}.` : ''}`
              }
            />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                ['Rows read', result.rowsRead],
                ['Accepted', result.accepted],
                ['New', result.inserted],
                ['Updated', result.updated],
                ['Unchanged', result.unchanged],
                ['Rejected', result.rejected.length],
              ].map(([l, v]) => (
                <div key={l as string} className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3">
                  <div className="os-label text-[11px]">{l}</div>
                  <div className={cn('num mt-1.5 text-[20px] font-extrabold tracking-[-0.02em]', l === 'Rejected' && (v as number) > 0 && 'text-danger')}>{v}</div>
                </div>
              ))}
            </div>
            {result.rejected.length > 0 && (
              <div className="rounded-[12px] border border-[#f2b8c2]">
                <div className="flex items-center justify-between gap-3 border-b border-[#f2d3d9] bg-[#fff6f7] px-4 py-2.5">
                  <span className="text-[13px] font-bold text-[#b32b43]">
                    {result.rejected.length} row{result.rejected.length === 1 ? '' : 's'} rejected{committed ? '' : ': they are skipped and the rest can still be imported'}
                  </span>
                  <Button type="button" variant="secondary" size="sm" onClick={() => downloadText('rejected-index-rows.csv', `line,reason,row\n${result.rejected.map((x) => [x.line, x.reason, x.raw].map(csvCell).join(',')).join('\n')}\n`)}>
                    <Download /> Rejected rows (CSV)
                  </Button>
                </div>
                <div className="nx-scroll max-h-[200px] overflow-auto">
                  <table className="w-full border-collapse text-[12.5px]">
                    <tbody>
                      {result.rejected.map((x) => (
                        <tr key={`${x.line}-${x.reason}`} className="border-t border-[#eceff2] align-top first:border-t-0">
                          <td className="num w-14 px-3 py-2 font-bold">{x.line}</td>
                          <td className="px-3 py-2">{x.reason}</td>
                          <td className="num max-w-[280px] truncate px-3 py-2 text-[#6d7a8f]" title={x.raw}>
                            {x.raw}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {!committed && fresh && result.accepted > 0 && writes === 0 && <p className="text-[12.5px] text-[#6d7a8f]">Nothing to import: every accepted row already matches the stored level.</p>}
          </div>
        )}
        {result && !committed && validated !== null && !fresh && <p className="mt-3 text-[12.5px] text-[#8c5a0b]">The file changed since it was validated. Validate again before importing.</p>}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {committed ? 'Close' : 'Cancel'}
          </Button>
          {!committed && (
            <>
              <Button type="button" variant="secondary" onClick={() => check(true)} loading={run.isPending && run.variables === true} disabled={run.isPending}>
                Validate
              </Button>
              <Button type="button" variant="primary" onClick={() => check(false)} loading={run.isPending && run.variables === false} disabled={!canImport || run.isPending}>
                {canImport ? `Import ${writes} level${writes === 1 ? '' : 's'}` : 'Import'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ═══ Panel ═══════════════════════════════════════════════════════════════════ */
export function BenchmarksPanel({ portfolio }: { portfolio: PerfData['portfolio'] | undefined }) {
  const can = useCan();
  const canManage = can(P.PERFORMANCE_LOCK);
  const qc = useQueryClient();
  const [newOpen, setNewOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [pick, setPick] = React.useState<string>('');
  const [assignError, setAssignError] = React.useState<string | null>(null);
  const q = useQuery({ queryKey: ['performance', 'benchmarks'], queryFn: () => api<{ data: BenchmarkRow[] }>('/performance/benchmarks') });
  const rows = q.data?.data ?? [];
  const exportRegister = () => {
    if (!rows.length) {
      toast.info('No benchmarks to export yet.');
      return;
    }
    const header = ['Benchmark key', 'Name', 'Description', 'Active', 'Currency', 'Weights effective from', 'Asset-class weights', 'Coverage', 'Assigned portfolios'];
    const body = rows.map((b) => [
      b.key,
      b.name,
      b.description ?? '',
      b.isActive ? 'Yes' : 'No',
      b.currency,
      b.weightsEffectiveFrom ? formatDate(b.weightsEffectiveFrom) : '',
      b.weights.map((w) => `${w.label} ${w.weightPct.toFixed(2)}%`).join(' | '),
      b.coverage.length ? b.coverage.map((c) => `${c.label}: ${c.levels}${c.from && c.to ? ` (${formatDate(c.from)} to ${formatDate(c.to)})` : ''}`).join(' | ') : 'None',
      b.portfolios.length ? b.portfolios.map((p) => p.ref).join(', ') : 'Not assigned',
    ]);
    const ymd = new Date().toISOString().slice(0, 10);
    downloadCsv(`benchmark-register-${ymd}.csv`, [header, ...body]);
    toast.success(`Exported ${rows.length} benchmark${rows.length === 1 ? '' : 's'}.`);
  };

  React.useEffect(() => {
    setPick(portfolio?.benchmarkId ?? '');
    setAssignError(null);
  }, [portfolio?.id, portfolio?.benchmarkId]);

  const assign = useMutation({
    mutationFn: () => api(`/performance/portfolios/${portfolio!.id}/benchmark`, { method: 'PUT', body: { benchmarkId: pick || null } }),
    onSuccess: () => {
      toast.success(pick ? 'Benchmark assigned' : 'Benchmark cleared', { description: 'Returns for this portfolio now measure against it. A return waiting for approval will have to be prepared again.' });
      setAssignError(null);
      void qc.invalidateQueries({ queryKey: ['performance'] });
      void qc.invalidateQueries({ queryKey: ['insights', 'performance'] });
    },
    onError: (e) => setAssignError(e instanceof ApiError ? e.message : 'The benchmark could not be assigned. Check your connection and try again.'),
  });
  const dirty = (portfolio?.benchmarkId ?? '') !== pick;
  const th = 'whitespace-nowrap border-b border-[#e3e9f1] bg-[#f9fbfd] px-3 py-3 text-left text-[13px] font-bold text-[#111827]';
  const td = 'border-b border-[#eef1f6] px-3 py-[13px] text-[13.5px] align-top';

  return (
    <OsCard className="overflow-hidden">
      <OsCardHeader
        eyebrow="Benchmarks"
        title="Benchmark definitions and assignment"
        description="A benchmark is a set of strategic asset-class weights; its return comes from the index levels stored for each class."
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <OsButton onClick={exportRegister}>
                <Download /> Export register
              </OsButton>
              <OsButton onClick={() => setImportOpen(true)}>
                <FileUp /> Import index levels
              </OsButton>
              <OsButton tone="primary" onClick={() => setNewOpen(true)}>
                <FilePlus2 /> New benchmark
              </OsButton>
            </div>
          ) : undefined
        }
      />
      {portfolio && (
        <div className="mx-[22px] mt-4 flex flex-wrap items-end gap-3 rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3.5">
          <div className="min-w-[240px] flex-1">
            <Label htmlFor="bm-assign">
              Benchmark for {portfolio.name} ({portfolio.ref})
            </Label>
            <select id="bm-assign" className={cn(selectCls, 'mt-1.5')} value={pick} onChange={(e) => setPick(e.target.value)} disabled={!canManage || assign.isPending}>
              <option value="">No benchmark</option>
              {rows
                .filter((b) => b.isActive)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.key})
                  </option>
                ))}
            </select>
            {portfolio.benchmark && portfolio.benchmark !== portfolio.benchmarkName && <p className="mt-1.5 text-[12px] text-[#6d7a8f]">Mandate label on the portfolio record: &ldquo;{portfolio.benchmark}&rdquo;. It is a free-text label; returns use the benchmark chosen here.</p>}
            {!canManage && <p className="mt-1.5 text-[12px] text-[#6d7a8f]">Changing the benchmark needs the performance lock permission.</p>}
          </div>
          {canManage && (
            <Button variant="primary" onClick={() => assign.mutate()} loading={assign.isPending} disabled={!dirty}>
              Save assignment
            </Button>
          )}
          {assignError && (
            <div className="w-full">
              <Banner message={assignError} />
            </div>
          )}
        </div>
      )}
      <div className="nx-scroll mt-4 overflow-x-auto border-t border-[#eef1f6]">
        {q.isLoading ? (
          <Skeleton className="m-4 h-32" />
        ) : q.isError ? (
          <ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No benchmarks yet" description="Create one, import index levels for its asset classes, then assign it to a portfolio." />
        ) : (
          <table className="w-full min-w-[820px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Benchmark</th>
                <th className={th}>Weights</th>
                <th className={th}>Index levels stored</th>
                <th className={th}>Portfolios</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td className={td}>
                    <div className="flex flex-wrap items-center gap-2 font-extrabold">
                      {b.name}
                      <StatusChip tone={b.isActive ? 'green' : 'grey'} className="h-[22px] px-2 text-[11px]">
                        {b.key}
                      </StatusChip>
                    </div>
                    {b.description && <div className="mt-1 max-w-[340px] text-[12.5px] leading-snug text-[#5a677c]">{b.description}</div>}
                  </td>
                  <td className={td}>
                    {b.weights.map((w) => (
                      <div key={w.assetClass} className="num flex justify-between gap-4">
                        <span>{w.label}</span>
                        <b>{w.weightPct.toFixed(1)}%</b>
                      </div>
                    ))}
                    {b.weightsEffectiveFrom && <div className="mt-1 text-[12px] text-[#6d7a8f]">Effective {formatDate(b.weightsEffectiveFrom)}</div>}
                  </td>
                  <td className={td}>
                    {b.coverage.length === 0 ? (
                      <span className="text-[#8c5a0b]">None: import index levels</span>
                    ) : (
                      b.coverage.map((c) => (
                        <div key={c.assetClass} className="num text-[12.5px]">
                          <b>{c.label}</b> · {c.levels} levels{c.from && c.to ? ` · ${formatDate(c.from)} to ${formatDate(c.to)}` : ''}
                        </div>
                      ))
                    )}
                  </td>
                  <td className={td}>{b.portfolios.length ? b.portfolios.map((p) => p.ref).join(', ') : <span className="text-[#6d7a8f]">Not assigned</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <NewBenchmarkDialog open={newOpen} onOpenChange={setNewOpen} />
      <ImportIndexDialog open={importOpen} onOpenChange={setImportOpen} />
    </OsCard>
  );
}
