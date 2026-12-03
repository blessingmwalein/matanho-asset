'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert } from 'lucide-react';
import { ASSET_CLASSES, ASSET_CLASS_LABELS, LIMIT_ACTIONS, LIMIT_ACTION_LABELS, LIMIT_METRICS, LIMIT_METRIC_LABELS, LIMIT_METRIC_UNITS, LIMIT_SCOPES, createLimitSchema, updateLimitSchema, type AssetClass, type LimitAction, type LimitMetric, type LimitScope } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { DateField, FormSection, FullWidth, NumberField, PercentField, RadioGroupField, SearchableSelectField, SelectField, TextField, TextareaField } from '@/components/form/fields';
import { todayIso } from '@/components/features/portfolios/form-utils';
import { portfolioOptionLabel, type PortfolioOption } from '@/components/features/portfolios/types';
import { LIMIT_INVALIDATE_KEYS, formatThreshold, thresholdError, type Limit } from './limits-data';

export type LimitFormMode = 'create' | 'edit' | 'revise';

interface Values {
  name: string;
  scope: LimitScope;
  portfolioId: string;
  metric: LimitMetric | '';
  assetClass: AssetClass | '';
  threshold: number | undefined;
  warnPct: number | undefined;
  action: LimitAction;
  effectiveFrom: string;
  note: string;
}

const blank = (): Values => ({ name: '', scope: 'HOUSE', portfolioId: '', metric: '', assetClass: '', threshold: undefined, warnPct: 85, action: 'WARN', effectiveFrom: todayIso(), note: '' });

const fromLimit = (l: Limit, mode: LimitFormMode): Values => ({
  name: l.name,
  scope: l.scope,
  portfolioId: l.portfolioId ?? '',
  metric: l.metric,
  assetClass: l.assetClass ?? '',
  threshold: l.threshold,
  warnPct: Math.round(l.warnFraction * 100),
  action: l.action,
  effectiveFrom: mode === 'revise' ? todayIso() : l.effectiveFrom.slice(0, 10),
  note: l.note ?? '',
});

const ACTION_HELP: Record<LimitAction, string> = {
  WARN: 'Flag the breach in the limit book and early-warning list.',
  APPROVAL: 'A trade that would breach the limit needs an independent approver.',
  BLOCK: 'A trade that would breach the limit is stopped.',
};

const COPY: Record<LimitFormMode, { title: string; description: string; cta: string }> = {
  create: { title: 'Draft limit', description: 'A new limit starts as a draft. It is not in force until it is submitted and approved by someone other than its author.', cta: 'Save draft' },
  edit: { title: 'Edit draft limit', description: 'Scope, metric and asset class are fixed once a limit is created. Change the threshold, action or dates here.', cta: 'Save changes' },
  revise: { title: 'Propose a change', description: 'This limit is in force. Your change is saved as a revision (a new version) that stays inactive until an independent approver approves it; the current version keeps applying meanwhile.', cta: 'Save revision' },
};

/** Map a shared-schema field name onto the form field that edits it. */
const alias = (path: string) => (path === 'warnFraction' ? 'warnPct' : path);

export function LimitFormDialog({ open, onOpenChange, mode, limit, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; mode: LimitFormMode; limit?: Limit | null; onSaved?: (l: Limit) => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [serverError, setServerError] = React.useState<string | null>(null);
  // "Save and submit" saves the revision and then submits it in the same step
  const submitAfter = React.useRef(false);
  const form = useForm<Values>({ defaultValues: blank() });

  React.useEffect(() => {
    if (!open) return;
    form.reset(limit && mode !== 'create' ? fromLimit(limit, mode) : blank());
    setServerError(null);
    submitAfter.current = false;
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, limit?.id, mode]);

  const scope = form.watch('scope');
  const metric = form.watch('metric');
  const action = form.watch('action');
  const unit = metric ? LIMIT_METRIC_UNITS[metric] : '%';

  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000, enabled: open && mode === 'create' && scope === 'PORTFOLIO' });

  const save = useMutation({
    mutationFn: async (body: unknown): Promise<Limit & { submitted?: boolean; submitError?: string }> => {
      if (mode === 'edit' && limit) return api<Limit>(`/limits/${limit.id}`, { method: 'PATCH', body });
      if (mode === 'revise' && limit) {
        const rev = await api<Limit>(`/limits/${limit.id}/revise`, { method: 'POST', body, idempotencyKey: key.get() });
        if (!submitAfter.current) return rev;
        try {
          const sub = await api<Limit>(`/limits/${rev.id}/submit`, { method: 'POST', idempotencyKey: `${key.get()}-submit` });
          return { ...sub, submitted: true };
        } catch (e) {
          // the revision exists as a draft: say so rather than failing the whole step
          return { ...rev, submitError: e instanceof ApiError ? e.message : 'It could not be submitted.' };
        }
      }
      return api<Limit>('/limits', { method: 'POST', body, idempotencyKey: key.get() });
    },
    onSuccess: (l) => {
      if (l.submitError) {
        toast.warning(`Revision ${l.ref} was saved as a draft but not submitted`, { description: `${l.submitError} Open it in the limit register to submit it.` });
      } else if (l.submitted) {
        toast.success(`Revision ${l.ref} submitted for approval`, { description: 'An independent approver can now approve or reject it. The current version stays in force until then.' });
      } else {
        toast.success(mode === 'revise' ? `Revision ${l.ref} saved as a draft (version ${l.version})` : mode === 'edit' ? `Draft ${l.ref} updated` : `Draft ${l.ref} saved`, {
          description: mode === 'revise' ? 'Submit it for approval so an independent approver can replace the current version with it.' : 'Submit it for approval when it is ready.',
        });
      }
      key.reset();
      for (const k of LIMIT_INVALIDATE_KEYS) void qc.invalidateQueries({ queryKey: k });
      onOpenChange(false);
      onSaved?.(l);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The limit could not be saved. Try again.';
      const mapped = applyFieldErrors(err, ((name: string, e: { type: string; message: string }) => form.setError(alias(name) as never, e)) as never);
      setServerError(msg);
      if (!mapped) toast.error(msg);
    },
  });

  const fail = (path: string, message: string) => form.setError(alias(path) as never, { type: 'validate', message });

  const onSubmit = (v: Values) => {
    setServerError(null);
    const warnFraction = typeof v.warnPct === 'number' ? v.warnPct / 100 : undefined;
    if (mode === 'create') {
      const payload = {
        name: v.name,
        scope: v.scope,
        portfolioId: v.scope === 'PORTFOLIO' ? v.portfolioId || undefined : undefined,
        metric: v.metric || undefined,
        assetClass: v.metric === 'ASSET_CLASS_MAX' ? v.assetClass || undefined : undefined,
        threshold: v.threshold,
        warnFraction,
        action: v.action,
        effectiveFrom: v.effectiveFrom,
        note: v.note.trim() || undefined,
      };
      const parsed = createLimitSchema.safeParse(payload);
      if (!parsed.success) {
        const seen = new Set<string>();
        for (const i of parsed.error.issues) {
          const p = i.path.join('.');
          if (p && !seen.has(p)) {
            seen.add(p);
            fail(p, i.message);
          }
        }
        return;
      }
      return save.mutate(parsed.data);
    }

    const tErr = limit ? thresholdError(limit.metric, v.threshold) : null;
    if (tErr) return fail('threshold', tErr);
    const payload = { name: v.name, threshold: v.threshold, warnFraction, action: v.action, effectiveFrom: v.effectiveFrom, note: v.note.trim() || undefined };
    const parsed = updateLimitSchema.safeParse(payload);
    if (!parsed.success) {
      const seen = new Set<string>();
      for (const i of parsed.error.issues) {
        const p = String(i.path[0] ?? '');
        if (p && !seen.has(p)) {
          seen.add(p);
          fail(p, i.message);
        }
      }
      return;
    }
    save.mutate(parsed.data);
  };

  const copy = COPY[mode];
  const locked = mode !== 'create' && limit;
  // a limit is an action on a tradable portfolio: only ACTIVE portfolios are offered (a portfolio in setup gets its limits from the risk gate approval)
  const portfolioOptions = (portfolios.data ?? []).filter((p) => p.status === 'ACTIVE').map((p) => ({ value: p.id, label: portfolioOptionLabel(p), hint: p.investorName }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={mode === 'revise' && limit ? `Propose a change to ${limit.ref}` : copy.title} description={copy.description} size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            {locked && (
              <div className="mb-4 grid gap-1 rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
                <div className="font-semibold">
                  {limit.ref} · version {limit.version}
                </div>
                <div className="text-muted-foreground">
                  {limit.scope === 'HOUSE' ? 'House limit' : `Portfolio limit · ${limit.portfolioName ?? limit.portfolioRef ?? ''}`} · {LIMIT_METRIC_LABELS[limit.metric]}
                  {limit.assetClass ? ` · ${ASSET_CLASS_LABELS[limit.assetClass]}` : ''}
                </div>
                {mode === 'revise' && <div className="text-muted-foreground">In force: {formatThreshold(limit.metric, limit.threshold)} · action {LIMIT_ACTION_LABELS[limit.action]}</div>}
              </div>
            )}

            <FormSection columns={2}>
              <FullWidth>
                <TextField<Values> name="name" label="Limit name" required placeholder="e.g. Single issuer ceiling" />
              </FullWidth>

              {mode === 'create' && (
                <>
                  <FullWidth>
                    <RadioGroupField<Values>
                      name="scope"
                      label="Applies to"
                      inline
                      options={LIMIT_SCOPES.map((s) => ({ value: s, label: s === 'HOUSE' ? 'House (every portfolio)' : 'One portfolio' }))}
                    />
                  </FullWidth>
                  {scope === 'PORTFOLIO' && (
                    <FullWidth>
                      <SearchableSelectField<Values> name="portfolioId" label="Portfolio" required placeholder="Select a portfolio" searchPlaceholder="Search portfolios…" loading={portfolios.isLoading} options={portfolioOptions} help="A portfolio limit overrides the house limit for the same metric." />
                    </FullWidth>
                  )}
                  <SelectField<Values> name="metric" label="Metric" required placeholder="Select a metric" options={LIMIT_METRICS.map((m) => ({ value: m, label: LIMIT_METRIC_LABELS[m] }))} />
                  {metric === 'ASSET_CLASS_MAX' && <SelectField<Values> name="assetClass" label="Asset class" required placeholder="Select an asset class" options={ASSET_CLASSES.map((a) => ({ value: a, label: ASSET_CLASS_LABELS[a] }))} />}
                </>
              )}

              {unit === '×' ? (
                <NumberField<Values> key="x" name="threshold" label="Minimum cover (×)" required decimals={2} help="Liquid assets divided by 30-day outflows, e.g. 1.25." />
              ) : (
                <PercentField<Values> key="pct" name="threshold" label="Maximum exposure" required decimals={2} help="Share of the portfolio value, between 0 and 100." />
              )}
              <PercentField<Values> name="warnPct" label="Amber from" required decimals={0} help="Shows amber once usage reaches this share of the threshold (50 to 99)." />
              <FullWidth>
                <SelectField<Values> name="action" label="Action on breach" required options={LIMIT_ACTIONS.map((a) => ({ value: a, label: LIMIT_ACTION_LABELS[a] }))} help={`${ACTION_HELP[action]} Pre-trade checks in the order ticket are not live yet, so today this shows in the limit book only.`} />
              </FullWidth>
              <DateField<Values> name="effectiveFrom" label="Effective from" required fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 5} />
              <FullWidth>
                <TextareaField<Values> name="note" label="Rationale" optional rows={2} placeholder="Why this limit, or why it is changing" />
              </FullWidth>
            </FormSection>

            {mode === 'revise' && (
              <p className="mt-4 rounded-md border border-[#d3e0ff] bg-[#f3f7ff] px-3 py-2.5 text-[12.5px] leading-snug text-[#2b3f6b]">
                <b>Maker / checker.</b> An independent approver (a different person with limits.approve, not you) must approve this revision before it replaces the version in force. You can save it as a draft and edit it, or submit it now.
              </p>
            )}
            {serverError && (
              <div role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
                <CircleAlert className="mt-px size-4 shrink-0" />
                <span>{serverError}</span>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              {mode === 'revise' && (
                <Button
                  type="button"
                  variant="primary"
                  disabled={save.isPending}
                  title="Save the revision and submit it to the approvers in one step"
                  onClick={() => {
                    submitAfter.current = true;
                    void form.handleSubmit(onSubmit)();
                  }}
                >
                  Save and submit for approval
                </Button>
              )}
              <Button type="submit" variant={mode === 'revise' ? 'secondary' : 'primary'} loading={save.isPending} onClick={() => { submitAfter.current = false; }}>
                {copy.cta}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
