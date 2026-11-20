'use client';

import * as React from 'react';
import { Skeleton } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { OsButton, OsCard, OsSegmented } from '@/components/os/os-ui';
import { cn } from '@/lib/utils';
import { CashflowChart, CF_COLORS } from './cashflow-chart';
import { usdM } from './format';
import { CardLabel } from './ui-bits';
import type { FlowMode, Horizon, PmEvent, PmOverview, Scenario } from './types';

const SCENARIOS = [
  { value: 'base', label: 'Base' },
  { value: 'downside', label: 'Downside' },
  { value: 'upside', label: 'Upside' },
] as const satisfies ReadonlyArray<{ value: Scenario; label: string }>;
const HORIZONS = [
  { value: '90D', label: '90D' },
  { value: '6M', label: '6M' },
  { value: '12M', label: '12M' },
] as const satisfies ReadonlyArray<{ value: Horizon; label: string }>;
const MODES = [
  { value: 'gross', label: 'Gross flows' },
  { value: 'net', label: 'Net flow' },
] as const satisfies ReadonlyArray<{ value: FlowMode; label: string }>;

const fmtEventDate = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }).toUpperCase();

export interface ForecastCardProps {
  data: PmOverview | undefined;
  loading: boolean;
  scenario: Scenario;
  horizon: Horizon;
  onScenario: (s: Scenario) => void;
  onHorizon: (h: Horizon) => void;
  onLineage: () => void;
  onFundingPlan: () => void;
  className?: string;
}

/** "Private-market cashflow forecast" card: controls, mini cards, composed chart, cover ring, waterfall, next events. */
export function CashflowForecastCard(p: ForecastCardProps) {
  const [mode, setMode] = React.useState<FlowMode>('gross');
  const [selected, setSelected] = React.useState(0);
  const f = p.data?.forecast;
  React.useEffect(() => {
    if (f && selected >= f.months.length) setSelected(0);
  }, [f, selected]);
  const month = f?.months[selected] ?? f?.months[0];
  const scenarioWord = p.scenario === 'base' ? 'base' : p.scenario;

  return (
    <OsCard className={cn('p-[22px]', p.className)}>
      {/* header + controls */}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-[560px] pt-1">
          <div className="os-eyebrow">Liquidity planning · private markets</div>
          <h2 className="mt-2 flex flex-wrap items-center gap-2.5 text-[22px] font-extrabold leading-tight tracking-[-0.02em]">
            Private-market cashflow forecast
          </h2>
          <p className="mt-2 text-[13.5px] leading-snug text-[#5a677c]">
            See the timing of calls and distributions without compressing the runway. The chart separates monthly flow from liquid-asset capacity, and every month can be inspected.
          </p>
          <ScenarioNote data={p.data} scenario={p.scenario} />
        </div>
        <div className="flex flex-col items-end gap-2.5">
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <OsSegmented value={p.scenario} onChange={p.onScenario} options={SCENARIOS} />
            <OsSegmented value={p.horizon} onChange={p.onHorizon} options={HORIZONS} />
          </div>
          <OsSegmented value={mode} onChange={setMode} options={MODES} />
        </div>
      </div>

      {/* mini cards */}
      <div className="mt-5 grid gap-4 sm:grid-cols-3">
        <MiniCard label="Opening liquidity" value={p.data ? usdM(p.data.openingLiquidity.value) : undefined} sub={p.data?.openingLiquidity.basis} loading={p.loading && !p.data} />
        <MiniCard
          label="Projected calls"
          value={f ? usdM(f.projectedCalls) : undefined}
          sub={f ? `${scenarioWord} forecast${f.realCallsInWindow > 0 ? ` · ${usdM(f.realCallsInWindow)} issued` : ''}` : undefined}
          loading={p.loading && !p.data}
        />
        <MiniCard label="Distributions" value={f ? usdM(f.projectedDistributions) : undefined} sub="Probability weighted" loading={p.loading && !p.data} />
      </div>

      {/* chart + side column */}
      <div className="mt-5 grid gap-4 min-[1700px]:grid-cols-[minmax(0,1fr)_290px]">
        <div className="min-w-0 overflow-hidden rounded-[14px] border border-[#e1e7f0] bg-white">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 pt-4">
            <div className="min-w-0 max-w-[300px]">
              <h3 className="text-[16px] font-extrabold leading-snug tracking-[-0.01em]">Monthly calls, distributions and liquidity runway</h3>
              <p className="mt-1.5 text-[13px] leading-snug text-[#6d7a8f]">Click or hover a month to inspect the cash event and closing liquidity.</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 text-[13px] text-[#4a5568]">
              <Legend color={CF_COLORS.calls} label="Calls / outflows" />
              <Legend color={CF_COLORS.dist} label="Distributions" />
              <Button variant="secondary" size="sm" className="h-[34px] rounded-[9px] border-[#dde4ed] px-3 text-[12.5px] font-semibold" onClick={p.onLineage}>
                Inputs &amp; lineage
              </Button>
              <Legend color={CF_COLORS.fees} label="Fees / other" />
              <span className="flex items-center gap-2">
                <i className="h-[3px] w-5 rounded" style={{ background: CF_COLORS.liquidity }} />
                Liquid assets
              </span>
            </div>
          </div>
          <div className="mt-2 border-t border-[#eef1f6] px-2 pt-3">
            {p.loading && !f ? <Skeleton className="h-[320px] w-full" /> : f && f.months.length ? <CashflowChart months={f.months} houseFloor={f.houseFloor} mode={mode} selected={selected} onSelect={setSelected} /> : <div className="grid h-[320px] place-items-center text-[13px] text-muted-foreground">No forecast months in this horizon.</div>}
          </div>
          <div className="grid grid-cols-2 gap-y-3 border-t border-[#eef1f6] bg-[#fafbfd] px-4 py-3.5 sm:grid-cols-4">
            <FooterCell label="Selected month" value={month?.fullLabel ?? '—'} />
            <FooterCell label="Calls / outflows" value={month ? usdM(month.calls) : '—'} sub={month ? `+ ${usdM(month.fees)} fees / other` : undefined} />
            <FooterCell label="Distributions" value={month ? usdM(month.dist) : '—'} />
            <FooterCell label="Closing liquidity" value={month ? usdM(month.closing) : '—'} />
          </div>
        </div>

        <SideColumn data={p.data} loading={p.loading} onFundingPlan={p.onFundingPlan} />
      </div>

      {/* next events */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-[15px] font-extrabold tracking-[-0.01em]">Next material private-market cash events</h3>
        <OsButton tone="secondary" className="font-semibold" onClick={() => p.onScenario(p.scenario === 'downside' ? 'base' : 'downside')}>
          {p.scenario === 'downside' ? 'Reset to base case' : 'Apply downside stress'}
        </OsButton>
      </div>
      <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {p.loading && !p.data
          ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[112px] rounded-[12px]" />)
          : (p.data?.nextEvents ?? []).map((e) => <EventCard key={e.id} e={e} />)}
        {p.data && !p.data.nextEvents.length && <div className="col-span-full rounded-[12px] border border-dashed border-[#dde4ed] px-4 py-6 text-center text-[13px] text-muted-foreground">No upcoming capital calls or distributions are recorded.</div>}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-[#6d7a8f]">
        <LineKey color={CF_COLORS.calls} label="Calls / outflows" />
        <LineKey color={CF_COLORS.dist} label="Distributions" />
        <LineKey color={CF_COLORS.liquidity} label="Closing liquidity" />
        <LineKey color={CF_COLORS.floor} label="House floor" />
        <span className="ml-auto text-[12px]">Issued notices plus the forecast items you maintain. Distributions are shown but not counted in the cover.</span>
      </div>
    </OsCard>
  );
}

function MiniCard({ label, value, sub, loading }: { label: string; value?: string; sub?: string; loading?: boolean }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-white px-4 py-3.5">
      <div className="flex items-start justify-between gap-2">
        <CardLabel>{label}</CardLabel>
      </div>
      {loading ? <Skeleton className="mt-2.5 h-7 w-28" /> : <div className="num mt-2 text-[24px] font-extrabold leading-none tracking-[-0.02em]">{value ?? '—'}</div>}
      <div className="mt-2 text-[13.5px] text-[#6d7a8f]">{sub ?? ' '}</div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-2">
      <i className="size-3 rounded-[3px]" style={{ background: color }} />
      {label}
    </span>
  );
}

function LineKey({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-2">
      <i className="h-[3px] w-6 rounded" style={{ background: color }} />
      {label}
    </span>
  );
}

function FooterCell({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 pr-3">
      <CardLabel className="text-[10.5px]">{label}</CardLabel>
      <div className="num mt-1.5 truncate text-[16px] font-extrabold">{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11.5px] text-[#6d7a8f]">{sub}</div>}
    </div>
  );
}

function EventCard({ e }: { e: PmEvent }) {
  return (
    <div className="flex min-w-0 flex-col rounded-[12px] border border-[#e1e7f0] bg-white px-3.5 py-3">
      <div className="truncate text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#6d7a8f]">
        {fmtEventDate(e.date)} · {e.confidenceLabel}
      </div>
      <div className="mt-1.5 truncate text-[14px] font-extrabold" title={e.title}>
        {e.title}
      </div>
      <div className="mt-1 text-[13px] text-[#8a98aa]">{e.plan}</div>
      <div className="mt-auto flex items-end justify-between gap-2 pt-3">
        <div className={cn('num text-[14px] font-extrabold', e.net >= 0 ? 'text-[#087f5b]' : 'text-foreground')}>{usdM(e.net, 'USD', { signed: true })} net</div>
        <span className="rounded-[6px] border border-[#c9d9ff] bg-[#eef3ff] px-1.5 py-[1px] text-[9px] font-extrabold uppercase tracking-[0.06em] text-[#2052dc]">{e.confidence === null ? 'Notice' : 'Forecast'}</span>
      </div>
    </div>
  );
}

/* ── Side column: cover ring + funding waterfall ───────────────────────────── */
function SideColumn({ data, loading, onFundingPlan }: { data: PmOverview | undefined; loading: boolean; onFundingPlan: () => void }) {
  const f = data?.forecast;
  const cover = f?.cover ?? null;
  const above = f?.coverState === 'above';
  const frac = cover === null || !f ? 0 : Math.min(1, cover / (f.minCover * 4));
  const R = 46;
  const C = 2 * Math.PI * R;
  const ring = f?.coverState === 'below' ? '#d23d54' : '#0b7a5d';
  return (
    <div className="flex min-w-0 flex-col rounded-[14px] border border-[#e1e7f0] bg-white p-4">
      {loading && !data ? (
        <Skeleton className="h-[130px] w-full" />
      ) : (
        <div className="flex items-center gap-4">
          <div className="relative size-[108px] shrink-0">
            <svg viewBox="0 0 108 108" className="size-full -rotate-90" aria-hidden>
              <circle cx="54" cy="54" r={R} fill="none" stroke="#e7edf4" strokeWidth="10" />
              <circle cx="54" cy="54" r={R} fill="none" stroke={ring} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${C * frac} ${C}`} className="transition-[stroke-dasharray] duration-700" />
            </svg>
            <div className="absolute inset-0 grid place-items-center text-center">
              <div>
                <div className="num text-[22px] font-extrabold leading-none tracking-[-0.03em]">{cover === null ? '—' : `${cover.toFixed(2)}×`}</div>
                <div className="mt-1 text-[12px] text-[#6d7a8f]">cover</div>
              </div>
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-extrabold leading-snug">30-day liquidity cover</div>
            <p className="mt-1.5 text-[12.5px] leading-snug text-[#6d7a8f]">
              {cover === null ? 'Nothing falls due in the next 30 days.' : above ? `Above the ${f?.minCover.toFixed(2)}× house floor. The same figure as the limit book, dashboard and risk page.` : `Below the ${f?.minCover.toFixed(2)}× house floor. Review the funding plan before new commitments.`}
              {f?.coverHorizon != null ? ` ${f.horizonDays ?? 90}-day cover with no inflows counted: ${f.coverHorizon.toFixed(2)}×.` : ''}
            </p>
          </div>
        </div>
      )}

      <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#eef1f6] pt-4">
        <div className="os-eyebrow">Funding waterfall</div>
      </div>
      <ul className="mt-1.5">
        {(data?.waterfall ?? []).map((w) => (
          <li key={w.key} className="flex items-center justify-between gap-3 border-b border-[#eef1f6] py-[13px] text-[13px] last:border-b-0">
            <span className="flex min-w-0 items-center gap-1.5 text-[#5a677c]">
              <span className="truncate">{w.label}</span>
            </span>
            <b className="num shrink-0 text-[13.5px] font-extrabold">{usdM(w.value)}</b>
          </li>
        ))}
        {loading && !data && Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="my-3 h-4 w-full" />)}
      </ul>
      <p className="mt-1 text-[11.5px] leading-snug text-[#8a98aa]">Portfolio cash and fixed income come from confirmed holdings; the other rows are the funding-plan sources. Reserved amounts subtract from what is available.</p>
      <Button variant="secondary" className="mt-4 h-[44px] w-full rounded-[12px] border-[#dde4ed] text-[14px] font-semibold" onClick={onFundingPlan} disabled={!data}>
        Open funding plan
      </Button>
    </div>
  );
}

/** The selected scenario's levers, read from the liquidity.scenarios setting (Administration, Settings). */
function ScenarioNote({ data, scenario }: { data: PmOverview | undefined; scenario: Scenario }) {
  const sp = data?.scenarios?.[scenario === 'base' ? 'BASE' : scenario === 'downside' ? 'DOWNSIDE' : 'UPSIDE'];
  if (!sp) return null;
  const delay = sp.distributionDelayDays > 0 ? `, ${sp.distributionDelayDays} days later` : '';
  return (
    <p className="mt-2 text-[12.5px] leading-snug text-[#4a5568]">
      <b className="font-extrabold">{data?.scenarioLabel}:</b> forecast calls and fees ×{sp.callMultiplier}, distributions ×{sp.distributionMultiplier}
      {delay}. Set by an administrator in Settings.
    </p>
  );
}
