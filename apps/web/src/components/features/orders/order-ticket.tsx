'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Info } from 'lucide-react';
import { ORDER_TIFS, ORDER_TIF_LABELS, ORDER_TYPES, ORDER_TYPE_LABELS, SIDES, createOrderSchema, formatDate, formatMoney, formatPrice, updateOrderSchema, type OrderTif, type OrderType, type Side } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { CurrencyField, FormSection, FullWidth, NumberField, RadioGroupField, SearchableSelectField, SelectField, TextareaField } from '@/components/form/fields';
import { setZodErrors } from '@/components/features/portfolios/form-utils';
import type { PortfolioOption, SecurityOption } from '@/components/features/portfolios/types';
import { ErrorBanner } from './order-actions';
import { ORDER_KEYS, type OrderRow, type OrderSummary } from './order-types';
import { PreTradeChecks, useDebounced, usePreTrade } from './pre-trade-panel';

interface Values {
  portfolioId: string;
  securityId: string;
  side: Side;
  orderType: OrderType;
  quantity?: number;
  limitPrice?: number;
  tif: OrderTif;
  note: string;
}

const blank = (securityId = ''): Values => ({ portfolioId: '', securityId, side: 'BUY', orderType: 'MARKET', quantity: undefined, limitPrice: undefined, tif: 'DAY', note: '' });

const fromOrder = (o: OrderRow): Values => ({
  portfolioId: o.portfolio.id,
  securityId: o.security.id,
  side: o.side,
  orderType: o.orderType,
  quantity: Number(o.quantity),
  limitPrice: o.limitPrice ? Number(o.limitPrice) : undefined,
  tif: o.tif,
  note: o.note ?? '',
});

type SaveMode = 'draft' | 'submit';

/**
 * New order ticket (and the editor for a DRAFT). The right-hand panel runs the pre-trade limit check live as the order changes:
 * a BLOCK outcome disables Submit (the API refuses it as well); saving a draft is always allowed.
 * Create and submit are two calls, so a submit refused by a hard limit leaves the saved draft in this ticket rather than creating a duplicate.
 */
export function OrderTicket({ open, onOpenChange, securityId, order, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; securityId?: string; order?: OrderRow | null; onSaved?: (o: OrderRow) => void }) {
  const qc = useQueryClient();
  const createKey = useIdempotencyKey();
  const submitKey = useIdempotencyKey();
  const [serverError, setServerError] = React.useState<string | null>(null);
  // the draft created by this ticket (or the one being edited); later saves PATCH it, submits target it
  const [draft, setDraft] = React.useState<OrderRow | null>(null);
  const form = useForm<Values>({ defaultValues: blank() });

  React.useEffect(() => {
    if (!open) return;
    form.reset(order ? fromOrder(order) : blank(securityId));
    setDraft(order ?? null);
    setServerError(null);
    createKey.reset();
    submitKey.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order?.id, securityId]);

  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000, enabled: open });
  const securities = useQuery({ queryKey: ['securities', ''], queryFn: () => api<SecurityOption[]>('/securities'), staleTime: 60_000, enabled: open });
  const summary = useQuery({ queryKey: ORDER_KEYS.summary, queryFn: () => api<OrderSummary>('/orders/summary'), staleTime: 30_000, enabled: open });

  const portfolioId = form.watch('portfolioId');
  const secId = form.watch('securityId');
  const side = form.watch('side');
  const orderType = form.watch('orderType');
  const quantity = form.watch('quantity');
  const limitPrice = form.watch('limitPrice');

  const portfolio = (portfolios.data ?? []).find((p) => p.id === portfolioId);
  const security = (securities.data ?? []).find((s) => s.id === secId);
  const currency = portfolio?.baseCurrency ?? order?.currency ?? security?.currency ?? 'USD';
  const lastPrice = security ? Number(security.lastPrice) : order ? Number(order.security.lastPrice) : 0;
  const price = orderType === 'LIMIT' ? limitPrice : lastPrice > 0 ? lastPrice : undefined;
  const estValue = typeof quantity === 'number' && quantity > 0 && typeof price === 'number' && price > 0 ? quantity * price : null;

  // choosing a limit order prefills the limit with the last price (editable)
  React.useEffect(() => {
    if (orderType === 'LIMIT' && form.getValues('limitPrice') === undefined && lastPrice > 0) form.setValue('limitPrice', lastPrice);
    if (orderType === 'MARKET' && form.getValues('limitPrice') !== undefined) form.setValue('limitPrice', undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderType, lastPrice]);

  // live pre-trade check (debounced so it runs once the user pauses)
  const raw = React.useMemo(() => ({ portfolioId, securityId: secId, side, quantity, price }), [portfolioId, secId, side, quantity, price]);
  const probe = useDebounced(raw);
  const pre = usePreTrade(probe, open);
  const stale = raw !== probe;
  const blocked = pre.data?.outcome === 'BLOCK' && !stale;

  const save = useMutation<OrderRow, Error, { mode: SaveMode; values: { create: unknown; patch: unknown } }>({
    mutationFn: async ({ mode, values }) => {
      let cur = draft;
      if (!cur) {
        cur = await api<OrderRow>('/orders', { method: 'POST', body: values.create, idempotencyKey: createKey.get() });
        createKey.reset();
        setDraft(cur);
        void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
      } else if (cur.status === 'DRAFT') {
        // an existing draft (opened for editing, or created earlier in this ticket) is updated in place
        cur = await api<OrderRow>(`/orders/${cur.id}`, { method: 'PATCH', body: values.patch });
      }
      if (mode === 'submit') cur = await api<OrderRow>(`/orders/${cur.id}/submit`, { method: 'POST', body: {}, idempotencyKey: submitKey.get() });
      return cur;
    },
    onSuccess: (o, { mode }) => {
      createKey.reset();
      submitKey.reset();
      void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
      if (mode === 'submit') {
        toast.success(o.status === 'APPROVED' ? `${o.ref} approved automatically` : `${o.ref} submitted for approval`, {
          description: o.status === 'APPROVED' ? (o.decisionNote ?? 'Within limits.') : 'An independent approver can now approve or reject it.',
        });
      } else {
        toast.success(`Draft ${o.ref} saved`, { description: 'Submit it for approval when it is ready.' });
      }
      onOpenChange(false);
      onSaved?.(o);
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The order could not be saved. Check your connection and try again.';
      applyFieldErrors(err, form.setError as never);
      setServerError(msg);
      // the draft may have been created before a refused submit: make sure the register shows it
      void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
    },
  });

  const run = (mode: SaveMode) =>
    form.handleSubmit((v) => {
      setServerError(null);
      const payload = { portfolioId: v.portfolioId, securityId: v.securityId, side: v.side, orderType: v.orderType, quantity: v.quantity, limitPrice: v.orderType === 'LIMIT' ? v.limitPrice : undefined, tif: v.tif, note: v.note.trim() || undefined };
      const created = createOrderSchema.safeParse({ ...payload, submit: false });
      if (!created.success) return setZodErrors(created.error, form.setError as never);
      const patch = { orderType: v.orderType, quantity: v.quantity, limitPrice: v.orderType === 'LIMIT' ? v.limitPrice : null, tif: v.tif, note: v.note.trim() };
      const patched = updateOrderSchema.safeParse(patch);
      if (!patched.success) return setZodErrors(patched.error, form.setError as never);
      save.mutate({ mode, values: { create: created.data, patch: patched.data } });
    })();

  const editing = !!draft;
  const portfolioOptions = (portfolios.data ?? []).filter((p) => p.status === 'ACTIVE').map((p) => ({ value: p.id, label: `${p.ref} · ${p.name}`, hint: p.investorName }));
  const securityOptions = (securities.data ?? [])
    .filter((s) => s.assetClass !== 'CASH' && (!portfolio || s.currency === portfolio.baseCurrency))
    .map((s) => ({ value: s.id, label: `${s.ticker} · ${s.name}`, hint: formatPrice(s.lastPrice) }));
  const currencyMismatch = !!portfolio && !!security && security.currency !== portfolio.baseCurrency;
  const needsApprovalNote = summary.data?.makerChecker
    ? 'Maker-checker is on for orders: every order waits for an approver other than you before it can be filled.'
    : 'Maker-checker is off for orders: an order within limits is approved automatically. An approval-level limit still needs an independent approver.';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editing ? `Order ticket · ${draft?.ref}` : 'New order'}
        description="Check the order against the limit book as you build it, then submit it for approval. Execution happens outside Nexus and its fills are recorded here by hand."
        size="xl"
      >
        <FormProvider {...form}>
          <form onSubmit={(e) => e.preventDefault()} noValidate>
            <div className="mb-4 flex items-start gap-2 rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>Nexus has no broker or exchange connection. An approved order is executed with your broker, and each fill is entered by the order desk (Record fill), which posts the trade to the portfolio.</span>
            </div>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <FormSection columns={2}>
                  <FullWidth>
                    <SearchableSelectField<Values> name="portfolioId" label="Portfolio" required disabled={editing} placeholder="Select a portfolio" searchPlaceholder="Search portfolios…" loading={portfolios.isLoading} options={portfolioOptions} />
                  </FullWidth>
                  <FullWidth>
                    <RadioGroupField<Values> name="side" label="Side" inline disabled={editing} options={SIDES.map((s) => ({ value: s, label: s === 'BUY' ? 'Buy' : 'Sell' }))} />
                  </FullWidth>
                  <FullWidth>
                    <SearchableSelectField<Values>
                      name="securityId"
                      label="Security"
                      required
                      disabled={editing}
                      placeholder="Select a security"
                      searchPlaceholder="Search ticker or name…"
                      loading={securities.isLoading}
                      options={securityOptions}
                      help={security ? `Last price ${security.currency} ${formatPrice(security.lastPrice)} · ${formatDate(security.priceDate)}` : portfolio ? `Showing ${portfolio.baseCurrency} securities, the currency of ${portfolio.ref}.` : undefined}
                    />
                  </FullWidth>
                  {currencyMismatch && <FullWidth><ErrorBanner message={`${security!.ticker} is priced in ${security!.currency} but ${portfolio!.ref} is in ${portfolio!.baseCurrency}. FX translation is outside the MVP valuation model.`} /></FullWidth>}
                  <FullWidth>
                    <RadioGroupField<Values> name="orderType" label="Order type" inline options={ORDER_TYPES.map((t) => ({ value: t, label: ORDER_TYPE_LABELS[t] }))} />
                  </FullWidth>
                  <NumberField<Values> name="quantity" label="Quantity" required decimals={6} placeholder="0" />
                  {orderType === 'LIMIT' ? (
                    <CurrencyField<Values> name="limitPrice" label="Limit price" required currency={currency} decimals={6} help={side === 'BUY' ? 'Fills must be at or below this price.' : 'Fills must be at or above this price.'} />
                  ) : (
                    <div className="grid content-start gap-1.5">
                      <span className="text-[11.5px] font-semibold text-ink-2">Estimated price</span>
                      <div className="num flex h-9 items-center rounded-md border border-border-soft bg-surface-2 px-3 text-[13px] text-ink-2">{lastPrice > 0 ? `${currency} ${formatPrice(lastPrice)}` : '—'}</div>
                      <p className="text-[11px] leading-snug text-muted-foreground">Market order: the last price is used for the limit check.</p>
                    </div>
                  )}
                  <SelectField<Values> name="tif" label="Time in force" required options={ORDER_TIFS.map((t) => ({ value: t, label: ORDER_TIF_LABELS[t] }))} />
                  <div className="grid content-start gap-1.5">
                    <span className="text-[11.5px] font-semibold text-ink-2">Estimated value</span>
                    <div className="num flex h-9 items-center rounded-md border border-border-soft bg-surface-2 px-3 text-[13px] font-semibold">{estValue !== null ? formatMoney(estValue.toFixed(2), currency) : '—'}</div>
                  </div>
                  <FullWidth>
                    <TextareaField<Values> name="note" label="Note" optional rows={2} placeholder="Rationale for the approver" />
                  </FullWidth>
                </FormSection>
              </div>

              <aside className="min-w-0 lg:border-l lg:border-border-soft lg:pl-6">
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <h3 className="text-[13px] font-semibold">Pre-trade limit check</h3>
                  {(pre.isFetching || stale) && <span className="text-[11.5px] text-muted-foreground">Checking…</span>}
                </div>
                <PreTradeChecks result={pre.data} loading={pre.isLoading} error={pre.error ? (pre.error as Error).message : null} fetching={pre.isFetching || stale} />
                <p className="mt-3 text-[12px] leading-relaxed text-muted-foreground">{needsApprovalNote}</p>
              </aside>
            </div>

            {serverError && (
              <div className="mt-4">
                <ErrorBanner message={serverError} />
              </div>
            )}
            <div className="-mx-5 -mb-4 mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border-soft bg-surface-2 px-5 py-3">
              <span className="text-[12px] text-muted-foreground">{blocked ? 'A hard limit blocks this order. Change it or save it as a draft.' : draft ? `${draft.ref} is saved as a draft.` : 'Nothing is sent until you submit.'}</span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="button" variant="secondary" loading={save.isPending && save.variables?.mode === 'draft'} disabled={save.isPending} onClick={() => run('draft')}>
                  Save draft
                </Button>
                <Button type="button" variant="primary" loading={save.isPending && save.variables?.mode === 'submit'} disabled={save.isPending || blocked || currencyMismatch} title={blocked ? 'Blocked by a hard pre-trade limit' : undefined} onClick={() => run('submit')}>
                  Submit for approval
                </Button>
              </div>
            </div>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
