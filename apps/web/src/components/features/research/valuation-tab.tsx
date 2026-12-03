'use client';

import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatMoney } from '@nexus/shared';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/components/os/os-ui';
import { CONVICTIONS, RECOMMENDATION_LABELS, priceDecimals, type IssuerWorkspace } from './types';

interface FormState {
  revenueGrowthPct: string;
  ebitdaMarginPct: string;
  discountRatePct: string;
  targetPrice: string;
  recommendation: string;
  conviction: string;
}

const blank = (issuer: IssuerWorkspace): FormState => ({
  revenueGrowthPct: issuer.valuationModel ? String(issuer.valuationModel.revenueGrowthPct) : '',
  ebitdaMarginPct: issuer.valuationModel ? String(issuer.valuationModel.ebitdaMarginPct) : '',
  discountRatePct: issuer.valuationModel ? String(issuer.valuationModel.discountRatePct) : '10',
  targetPrice: issuer.valuationModel ? issuer.valuationModel.targetPrice : issuer.price.last.toFixed(priceDecimals(issuer.price.last)),
  recommendation: issuer.valuationModel?.recommendation ?? 'HOLD',
  conviction: issuer.valuationModel?.conviction ?? 'B',
});

export function ValuationTab({ issuer, canManage }: { issuer: IssuerWorkspace; canManage: boolean }) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState<FormState>(() => blank(issuer));
  React.useEffect(() => setForm(blank(issuer)), [issuer.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () =>
      api(`/research/issuers/${issuer.id}/valuation-model`, {
        method: 'PUT',
        body: {
          revenueGrowthPct: Number(form.revenueGrowthPct),
          ebitdaMarginPct: Number(form.ebitdaMarginPct),
          discountRatePct: Number(form.discountRatePct),
          targetPrice: Number(form.targetPrice),
          recommendation: form.recommendation,
          conviction: form.conviction,
        },
      }),
    onSuccess: () => {
      toast.success('Model assumptions saved');
      void qc.invalidateQueries({ queryKey: ['research'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save the model'),
  });

  const m = issuer.valuationModel;
  const bear = m?.sensitivity.bear;
  const base = m?.sensitivity.base;
  const bull = m?.sensitivity.bull;

  const field = (key: keyof FormState, label: string, suffix?: string) => (
    <label className="block">
      <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">{label}</span>
      <div className="relative">
        <input
          type="number"
          step="0.1"
          value={form[key]}
          disabled={!canManage}
          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
          className="h-[44px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none disabled:bg-[#f7f9fc] focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12"
        />
        {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12.5px] text-[#8a98aa]">{suffix}</span>}
      </div>
    </label>
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(260px,1fr)]">
      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Model inputs</div>
            <div className="text-[16px] font-extrabold">Editable analyst assumptions</div>
          </div>
          <StatusChip tone="blue">Internal model</StatusChip>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3.5">
          {field('revenueGrowthPct', 'Revenue growth %')}
          {field('ebitdaMarginPct', 'EBITDA margin %')}
          {field('discountRatePct', 'Discount rate %')}
          {field('targetPrice', 'Target price')}
          <label className="block">
            <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Recommendation</span>
            <select disabled={!canManage} value={form.recommendation} onChange={(e) => setForm((f) => ({ ...f, recommendation: e.target.value }))} className="h-[44px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none disabled:bg-[#f7f9fc]">
              {Object.entries(RECOMMENDATION_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[12.5px] font-bold text-[#4a5568]">Conviction</span>
            <select disabled={!canManage} value={form.conviction} onChange={(e) => setForm((f) => ({ ...f, conviction: e.target.value }))} className="h-[44px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-3 text-[14px] outline-none disabled:bg-[#f7f9fc]">
              {CONVICTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
        {canManage && (
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setForm(blank(issuer))}>
              Reset
            </Button>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
              Save model assumptions
            </Button>
          </div>
        )}
      </div>

      <div className="rounded-[14px] border border-[#e5ebf3] p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#3d63e6]">Sensitivity</div>
            <div className="text-[16px] font-extrabold">Valuation range</div>
          </div>
          {m && <StatusChip tone={m.sensitivity.basis === 'VOLATILITY' ? 'blue' : 'amber'}>{m.sensitivity.basis === 'VOLATILITY' ? 'Volatility-based' : 'Indicative'}</StatusChip>}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <RangeTile label="Bear" value={bear} currency={issuer.currency} tone="danger" />
          <RangeTile label="Base" value={base} currency={issuer.currency} tone="primary" />
          <RangeTile label="Bull" value={bull} currency={issuer.currency} tone="success" />
        </div>
        <p className="mt-3 text-[12.5px] leading-relaxed text-[#4a5568]">{m ? m.sensitivity.basisLabel : 'Save the model assumptions to see a range around the target price.'}</p>
        <p className="mt-3 text-[12.5px] leading-relaxed text-[#6d7a8f]">The valuation panel is deliberately separate from sourced public facts. Changes here are internal analyst assumptions and are retained as controlled research evidence.</p>
      </div>
    </div>
  );
}

function RangeTile({ label, value, currency, tone }: { label: string; value: number | null | undefined; currency: string; tone: 'danger' | 'primary' | 'success' }) {
  return (
    <div className={cn('rounded-[10px] border px-3 py-3', tone === 'danger' ? 'border-[#f2cad0] bg-[#fff8f8]' : tone === 'success' ? 'border-[#cdebe4] bg-[#f3fbf9]' : 'border-[#dbe3f8] bg-[#f4f7ff]')}>
      <div className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#8a98aa]">{label}</div>
      <div className="num mt-1 text-[16px] font-extrabold">{value !== null && value !== undefined ? formatMoney(value, currency, { native: true, decimals: priceDecimals(value) }) : '—'}</div>
    </div>
  );
}
