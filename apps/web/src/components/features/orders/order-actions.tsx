'use client';

import * as React from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CircleAlert, Info } from 'lucide-react';
import { ORDER_TYPE_LABELS, cancelOrderSchema, formatMoney, formatPrice, formatQuantity, orderDecisionSchema, recordFillSchema, rejectOrderSchema } from '@nexus/shared';
import { ApiError, api, applyFieldErrors } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { ComboboxField, CurrencyField, DateField, FormSection, FullWidth, NumberField, TextField } from '@/components/form/fields';
import { setZodErrors, todayIso } from '@/components/features/portfolios/form-utils';
import { usePublicSettings } from '@/lib/public-settings';
import { ORDER_FILL_INVALIDATE, ORDER_KEYS, type FillResult, type OrderRow } from './order-types';

export type OrderActionKind = 'approve' | 'reject' | 'cancel' | 'submit';

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-[#e6c3c9] bg-danger-soft px-3 py-2.5 text-[12.5px] text-danger">
      <CircleAlert className="mt-px size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function OrderSummaryLine({ o }: { o: OrderRow }) {
  return (
    <div className="rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
      <div className="font-semibold">
        {o.ref} · {o.side === 'BUY' ? 'Buy' : 'Sell'} {formatQuantity(o.quantity)} {o.security.ticker}
      </div>
      <div className="num text-muted-foreground">
        {o.portfolio.ref} · {ORDER_TYPE_LABELS[o.orderType]}
        {o.limitPrice ? ` at ${formatPrice(o.limitPrice)}` : ''}
        {o.estValue ? ` · about ${formatMoney(o.estValue, o.currency, { native: true })}` : ''}
      </div>
    </div>
  );
}

const DONE: Record<OrderActionKind, (o: OrderRow) => { title: string; description?: string }> = {
  submit: (o) => ({
    title: o.status === 'APPROVED' ? `${o.ref} approved automatically` : `${o.ref} submitted for approval`,
    description: o.status === 'APPROVED' ? (o.decisionNote ?? 'Within limits and no independent approval is required.') : 'An independent approver can now approve or reject it.',
  }),
  approve: (o) => ({ title: `${o.ref} approved`, description: 'The order desk can now record fills.' }),
  reject: (o) => ({ title: `${o.ref} rejected`, description: 'The reason is kept on the order for its author.' }),
  cancel: (o) => ({ title: `${o.ref} cancelled`, description: Number(o.filledQuantity) > 0 ? `Cancelled for the remainder; ${formatQuantity(o.filledQuantity)} already filled stays booked.` : undefined }),
};

/** Order lifecycle calls (submit / approve / reject / cancel). The API's own message is shown verbatim, including the maker-checker 403 and a BLOCK 422. */
export function useOrderAction(onDone?: () => void) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const [error, setError] = React.useState<string | null>(null);
  const m = useMutation<OrderRow, Error, { kind: OrderActionKind; order: OrderRow; body?: unknown }>({
    mutationFn: ({ kind, order, body }) => api<OrderRow>(`/orders/${order.id}/${kind}`, { method: 'POST', body: body ?? {}, idempotencyKey: key.get() }),
    onSuccess: (res, { kind }) => {
      const msg = DONE[kind](res);
      toast.success(msg.title, { description: msg.description });
      key.reset();
      setError(null);
      void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
      onDone?.();
    },
    onError: (e, { kind }) => {
      const msg = e instanceof ApiError ? e.message : 'The change could not be saved. Check your connection and try again.';
      setError(msg);
      toast.error(kind === 'submit' ? 'Order could not be submitted' : msg, kind === 'submit' ? { description: msg } : undefined);
      // a 409 means the order moved on: refresh so the screen shows its real state
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) void qc.invalidateQueries({ queryKey: ORDER_KEYS.root });
    },
  });
  return { run: m.mutate, pending: m.isPending, error, clearError: () => setError(null) };
}
export type OrderAction = ReturnType<typeof useOrderAction>;

/** Approve (optional note), reject (reason required) and cancel (optional reason). */
export function DecisionDialog({ order, kind, onClose }: { order: OrderRow | null; kind: 'approve' | 'reject' | 'cancel' | null; onClose: () => void }) {
  const act = useOrderAction(onClose);
  const [text, setText] = React.useState('');
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setText('');
    setFieldError(null);
    act.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, kind]);
  if (!order || !kind) return null;

  const partly = Number(order.filledQuantity) > 0;
  const copy = {
    approve: { title: `Approve ${order.ref}`, description: 'Approving releases the order to the order desk for execution.', label: 'Approval note', optional: true, cta: 'Approve order', tone: 'primary' as const },
    reject: { title: `Reject ${order.ref}`, description: 'The order is closed and its author sees your reason.', label: 'Reason for rejecting', optional: false, cta: 'Reject order', tone: 'destructive' as const },
    cancel: {
      title: `Cancel ${order.ref}`,
      description: partly ? `The remaining ${formatQuantity(order.remainingQuantity)} is cancelled. The ${formatQuantity(order.filledQuantity)} already filled stays in the book.` : 'The order is closed without being executed. This cannot be undone.',
      label: 'Reason for cancelling',
      optional: true,
      cta: 'Cancel order',
      tone: 'destructive' as const,
    },
  }[kind];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldError(null);
    const schema = kind === 'approve' ? orderDecisionSchema : kind === 'reject' ? rejectOrderSchema : cancelOrderSchema;
    const raw = kind === 'reject' ? { reason: text } : kind === 'approve' ? { note: text.trim() || undefined } : { reason: text.trim() || undefined };
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message ?? 'Check the text');
    act.run({ kind, order, body: parsed.data });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={copy.title} description={copy.description} size="md">
        <form onSubmit={submit} noValidate className="grid gap-3">
          <OrderSummaryLine o={order} />
          <label className="grid gap-1.5 text-[11.5px] font-semibold text-ink-2">
            <span className="flex items-baseline justify-between">
              <span>
                {copy.label}
                {!copy.optional && <span className="ml-0.5 text-danger">*</span>}
              </span>
              {copy.optional && <em className="text-[10.5px] font-normal not-italic text-ink-3">optional</em>}
            </span>
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!fieldError} maxLength={500} />
            {fieldError && <span role="alert" className="text-[11px] font-medium text-danger">{fieldError}</span>}
          </label>
          {act.error && <ErrorBanner message={act.error} />}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Back
            </Button>
            <Button type="submit" variant={copy.tone === 'destructive' ? 'destructive' : 'primary'} loading={act.pending}>
              {copy.cta}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface FillValues {
  quantity?: number;
  price?: number;
  executedAt: string;
  broker: string;
  tradeReference: string;
}

/**
 * Record a manual fill. The server posts the trade (holdings, cash, valuation) and updates the order in one transaction,
 * so insufficient cash, overselling and a limit-price breach come back as one clear message and nothing is half-saved.
 */
export function FillDialog({ order, onClose }: { order: OrderRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const { trading } = usePublicSettings();
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<FillValues>({ defaultValues: { quantity: undefined, price: undefined, executedAt: todayIso(), broker: '', tradeReference: '' } });

  React.useEffect(() => {
    if (!order) return;
    const px = Number(order.limitPrice ?? order.estPrice ?? order.security.lastPrice);
    form.reset({ quantity: Number(order.remainingQuantity), price: px > 0 ? px : undefined, executedAt: todayIso(), broker: order.broker ?? '', tradeReference: '' });
    setServerError(null);
    key.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, order?.filledQuantity]);

  const fill = useMutation({
    mutationFn: (body: unknown) => api<FillResult>(`/orders/${order!.id}/fills`, { method: 'POST', body, idempotencyKey: key.get() }),
    onSuccess: (r) => {
      toast.success(r.status === 'FILLED' ? `${r.ref} filled` : `Fill recorded on ${r.ref}`, {
        description: [`Trade ${r.fill.transaction.ref}`, r.fill.holdingChanges?.map((c) => `${c.ticker}: ${formatPrice(c.before)} → ${formatPrice(c.after)}`).join(' · ')].filter(Boolean).join(' · '),
      });
      key.reset();
      for (const k of ORDER_FILL_INVALIDATE) void qc.invalidateQueries({ queryKey: k });
      onClose();
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'The fill could not be recorded. Check your connection and try again.';
      applyFieldErrors(err, form.setError as never);
      setServerError(msg);
      if (err instanceof ApiError && err.status === 409) for (const k of ORDER_FILL_INVALIDATE) void qc.invalidateQueries({ queryKey: k });
    },
  });

  if (!order) return null;
  const remaining = Number(order.remainingQuantity);
  const limit = order.limitPrice ? Number(order.limitPrice) : null;
  // brokers come from the dealing settings; a broker already on the order stays selectable even if it has since left the list
  const brokerOptions = order.broker && !trading.brokers.includes(order.broker) ? [order.broker, ...trading.brokers] : trading.brokers;

  const onSubmit = (v: FillValues) => {
    setServerError(null);
    const parsed = recordFillSchema.safeParse({
      quantity: v.quantity,
      price: v.price,
      executedAt: v.executedAt || undefined,
      broker: v.broker.trim() || undefined,
      tradeReference: v.tradeReference.trim() || undefined,
    });
    if (!parsed.success) return setZodErrors(parsed.error, form.setError as never);
    if (parsed.data.quantity > remaining + 1e-9) return form.setError('quantity', { type: 'validate', message: `At most ${formatQuantity(order.remainingQuantity)} remains` });
    if (limit !== null && (order.side === 'BUY' ? parsed.data.price > limit : parsed.data.price < limit)) {
      return form.setError('price', { type: 'validate', message: `A ${order.side === 'BUY' ? 'buy' : 'sell'} limit order needs a price ${order.side === 'BUY' ? 'at or below' : 'at or above'} ${formatPrice(limit)}` });
    }
    fill.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Record fill · ${order.ref}`} description="Enter what the broker or exchange executed, with its execution reference. The pre-trade check is run again for this fill and a block refuses it. A recorded fill posts a real trade to the portfolio: holdings, cash and valuation update immediately." size="lg">
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
            <div className="mb-4 grid gap-1 rounded-md border border-border-soft bg-surface-2 px-3 py-2.5 text-[12.5px]">
              <div className="font-semibold">
                {order.side === 'BUY' ? 'Buy' : 'Sell'} {formatQuantity(order.quantity)} {order.security.ticker} in {order.portfolio.ref} · {ORDER_TYPE_LABELS[order.orderType]}
                {order.limitPrice ? ` at ${order.side === 'BUY' ? 'most' : 'least'} ${formatPrice(order.limitPrice)}` : ''}
              </div>
              <div className="num text-muted-foreground">
                Filled {formatQuantity(order.filledQuantity)} of {formatQuantity(order.quantity)} · {formatQuantity(order.remainingQuantity)} remaining
                {order.avgFillPrice ? ` · average fill ${formatPrice(order.avgFillPrice)}` : ''}
              </div>
            </div>
            <FormSection columns={2}>
              <NumberField<FillValues> name="quantity" label="Filled quantity" required decimals={6} help={`Up to ${formatQuantity(order.remainingQuantity)}. A smaller fill leaves the order partly filled.`} />
              <CurrencyField<FillValues> name="price" label="Execution price" required currency={order.currency} decimals={6} help={limit !== null ? `Limit ${order.side === 'BUY' ? 'ceiling' : 'floor'}: ${formatPrice(limit)}` : 'Market order: any execution price is accepted.'} />
              <DateField<FillValues> name="executedAt" label="Execution date" required fromYear={2015} toYear={new Date().getFullYear()} />
              <ComboboxField<FillValues> name="broker" label="Broker" options={brokerOptions} placeholder="Select or type a broker" />
              <FullWidth>
                <TextField<FillValues> name="tradeReference" label="Execution reference" required placeholder="The broker or exchange trade ID" help="Required: the reference the broker or exchange gave this execution. It must be unique in the portfolio, which also stops the same fill being booked twice." />
              </FullWidth>
            </FormSection>
            <div className="mt-3 flex items-start gap-2 rounded-md border border-[#d3e0ff] bg-[#f3f7ff] px-3 py-2.5 text-[12.5px] leading-relaxed text-[#2b3f6b]">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>Fills are entered manually: Nexus has no broker or exchange connection. Insufficient cash or overselling is refused and nothing is saved.</span>
            </div>
            {serverError && (
              <div className="mt-3">
                <ErrorBanner message={serverError} />
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={fill.isPending}>
                Record fill
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
