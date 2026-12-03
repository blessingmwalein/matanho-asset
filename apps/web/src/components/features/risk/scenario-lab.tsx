'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { P, type StressParams } from '@nexus/shared';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/controls';
import { OsButton, OsCard, OsCardHeader, StatusChip } from '@/components/os/os-ui';
import { ApiError, api } from '@/lib/api';
import { useSavedItems } from '@/lib/saved-items';
import { useCan } from '@/lib/session';
import { portfolioOptionLabel, type PortfolioOption } from '@/components/features/portfolios/types';
import { PRESETS, SCENARIO_SCOPE, runScenario, scenarioFromItem, scenarioPayload, type DecisionState, type SavedScenario, type ScenarioInputs, type StressFocus } from './scenario';
import { SECTION_IDS, jumpTo } from './posture-section';
import { SaveSharedDialog, SharedScenarios, StressRunHistory } from './shared-stress';
import { useStoreStressRun, type SharedScenario } from './stress-data';
import { fmtSignedPct, fmtUsdM, fmtX, type RiskOverview } from './types';

type FieldKey = keyof ScenarioInputs;

const FIELDS: Array<{ key: FieldKey; label: string; unit: string; min: number; max: number; step: number }> = [
  { key: 'equityShockPct', label: 'Equity shock', unit: '%', min: -100, max: 100, step: 1 },
  { key: 'zwgShockPct', label: 'ZWG shock', unit: '% vs USD', min: -100, max: 100, step: 1 },
  { key: 'ratesBps', label: 'Rates shock', unit: 'bps', min: -500, max: 1000, step: 25 },
  { key: 'redemptionPct', label: 'Client redemption', unit: '% AUM', min: 0, max: 100, step: 1 },
];

const STATE_TONE: Record<DecisionState, { text: string; chip: 'green' | 'amber' | 'red' }> = {
  Within: { text: 'text-success', chip: 'green' },
  Review: { text: 'text-[#b36b00]', chip: 'amber' },
  Breach: { text: 'text-danger', chip: 'red' },
};

const failMessage = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not reach the server. Try again.');

const toText = (v: ScenarioInputs): Record<FieldKey, string> => ({ equityShockPct: String(v.equityShockPct), zwgShockPct: String(v.zwgShockPct), ratesBps: String(v.ratesBps), redemptionPct: String(v.redemptionPct) });

export function ScenarioLab({ d, runToken, focus, onFocusConsumed }: { d: RiskOverview; runToken: number; focus?: StressFocus | null; onFocusConsumed?: () => void }) {
  const model = d.scenario.model;
  const exp = d.scenario.inputs;
  const [text, setText] = React.useState<Record<FieldKey, string>>(() => toText(model.defaults));
  const [ranAt, setRanAt] = React.useState<Date | null>(null);
  // saved scenarios belong to the signed-in user and are stored on the server
  const store = useSavedItems('SCENARIO', SCENARIO_SCOPE);
  const saved = React.useMemo(() => store.items.map(scenarioFromItem).filter((x): x is SavedScenario => x !== null).slice(0, 20), [store.items]);

  const inputs = React.useMemo<ScenarioInputs>(() => {
    const n = (k: FieldKey) => {
      const f = FIELDS.find((x) => x.key === k)!;
      const v = Number(text[k]);
      return Number.isFinite(v) ? Math.min(f.max, Math.max(f.min, v)) : 0;
    };
    return { equityShockPct: n('equityShockPct'), zwgShockPct: n('zwgShockPct'), ratesBps: n('ratesBps'), redemptionPct: n('redemptionPct') };
  }, [text]);
  const res = React.useMemo(() => runScenario(exp, model, inputs), [exp, model, inputs]);
  const tone = STATE_TONE[res.state];

  // storing a run (and shared scenarios) needs risk.manage; everyone else still gets the live result above
  const can = useCan();
  const canManage = can(P.RISK_MANAGE);
  const stressRun = useStoreStressRun();
  const [scope, setScope] = React.useState('');
  const [runningScenario, setRunningScenario] = React.useState<string | null>(null);
  const [sharing, setSharing] = React.useState(false);
  const portfolios = useQuery({ queryKey: ['portfolio-options'], queryFn: () => api<PortfolioOption[]>('/portfolios/options'), staleTime: 60_000, enabled: canManage });

  const storeRun = React.useCallback(
    (params: StressParams, scenario?: SharedScenario) => {
      setRunningScenario(scenario?.id ?? null);
      stressRun.mutate(
        { params, scenarioId: scenario?.id, portfolioId: scope || undefined },
        {
          onSuccess: (r) => {
            setRanAt(new Date(r.createdAt));
            toast.success(`Stress stored: impact ${fmtSignedPct(r.results.impactPct)}, cover ${r.results.coverAfter >= 99 ? 'n/a' : fmtX(r.results.coverAfter)}`, {
              description: `${r.results.scopeLabel} · decision state ${r.results.state}. Saved to the run history with its inputs. Indicative sensitivities on real exposures.`,
            });
          },
          onError: (e) => toast.error(failMessage(e)),
          onSettled: () => setRunningScenario(null),
        },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope],
  );

  const run = React.useCallback(() => {
    if (canManage) return storeRun(inputs);
    setRanAt(new Date());
    toast.success(`Scenario run: impact ${fmtSignedPct(res.impactPct)}, cover ${fmtX(res.coverAfter)}`, { description: `Decision state: ${res.state}. Not stored: storing a run needs the risk management permission. Indicative sensitivities on real exposures.` });
  }, [res, canManage, inputs, storeRun]);

  // "Run stress" in the page header triggers a run here
  const lastToken = React.useRef(runToken);
  React.useEffect(() => {
    if (runToken !== lastToken.current) {
      lastToken.current = runToken;
      run();
    }
  }, [runToken, run]);

  const [focusNote, setFocusNote] = React.useState<{ label: string; run: boolean } | null>(null);
  const reset = () => {
    setText(toText(model.defaults));
    setRanAt(null);
    setFocusNote(null);
  };
  const apply = (v: ScenarioInputs) => setText(toText(v));

  // a focused stress requested from the heatmap cell drill-through (?tab=scenarios&eq=..): load the shocks, scroll here and, when asked, run
  const runRef = React.useRef(run);
  runRef.current = run;
  const lastFocus = React.useRef<number | null>(null);
  const [focusRun, setFocusRun] = React.useState(0);
  React.useEffect(() => {
    if (!focus || lastFocus.current === focus.nonce) return;
    lastFocus.current = focus.nonce;
    if (focus.inputs) {
      apply(focus.inputs);
      setFocusNote({ label: focus.label ?? 'the selected cell', run: focus.run });
    }
    jumpTo(SECTION_IDS.stress);
    if (focus.run && focus.inputs) setFocusRun((n) => n + 1);
    onFocusConsumed?.();
  }, [focus]);
  // runs after the render that holds the loaded shocks, so the stored run carries them
  React.useEffect(() => {
    if (!focusRun) return;
    const t = window.setTimeout(() => runRef.current(), 450);
    return () => window.clearTimeout(t);
  }, [focusRun]);

  const save = () => {
    const name = `Eq ${inputs.equityShockPct}% · ZWG ${inputs.zwgShockPct}% · ${inputs.ratesBps >= 0 ? '+' : ''}${inputs.ratesBps} bps · ${inputs.redemptionPct}% redemptions`;
    store.save.mutate(
      { name, payload: scenarioPayload(inputs, res) },
      {
        onSuccess: () => toast.success('Scenario saved to your account', { description: 'Only you can see your saved scenarios. Saving the same inputs again updates the existing one.' }),
        onError: (e) => toast.error(failMessage(e)),
      },
    );
  };
  const removeSaved = (id: string) => store.remove.mutate(id, { onError: (e) => toast.error(failMessage(e)) });

  const drivers = [
    { key: 'equity', label: 'Equity', v: res.drivers.equity },
    { key: 'fx', label: 'FX', v: res.drivers.fx },
    { key: 'rates', label: 'Rates', v: res.drivers.rates },
    { key: 'red', label: 'Redemptions', v: res.drivers.redemptions },
  ];
  const lo = Math.min(0, ...drivers.map((x) => x.v));
  const hi = Math.max(0, ...drivers.map((x) => x.v));
  const span = hi - lo || 1;

  return (
    <OsCard id={SECTION_IDS.stress} className="scroll-mt-24">
      <OsCardHeader
        eyebrow="Scenario lab"
        title="Build and run a portfolio stress"
        description="Editable shocks update the impact immediately. Save a scenario only after checking the inputs and the portfolio source."
        indicative
        actions={<StatusChip tone="blue">Interactive</StatusChip>}
      />
      <div className="mt-4 border-t border-[#eceff4] px-[22px] pb-5 pt-5">
        {focusNote && (
          <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#cdd9f6] bg-[#f3f7ff] px-4 py-2.5 text-[13px] text-[#2b3f6b]">
            <span>
              <b>Focused stress for {focusNote.label}.</b> {focusNote.run ? 'The shocks are loaded and the run was started.' : 'The shocks are loaded: review them and press Run.'} Edit any shock to change it.
            </span>
            <button type="button" onClick={() => setFocusNote(null)} className="font-bold text-[#245cff] hover:underline">
              Dismiss
            </button>
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="os-label mr-1">Presets</span>
          {PRESETS.map((p) => (
            <button key={p.key} type="button" onClick={() => apply(p.values)} className="h-[32px] rounded-[9px] border border-[#e1e7f0] bg-[#f9fbfe] px-3 text-[13px] font-bold text-[#1f2937] outline-none transition-colors hover:border-[#c8d3e2] hover:bg-white focus-visible:ring-2 focus-visible:ring-primary/40">
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {FIELDS.map((f) => {
            const raw = Number(text[f.key]);
            const out = !Number.isFinite(raw) || raw < f.min || raw > f.max;
            return (
              <div key={f.key}>
                <label htmlFor={`lab-${f.key}`} className="os-label mb-2 block normal-case tracking-normal text-[13px]">
                  {f.label}
                </label>
                <input
                  id={`lab-${f.key}`}
                  type="number"
                  inputMode="decimal"
                  step={f.step}
                  min={f.min}
                  max={f.max}
                  value={text[f.key]}
                  onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))}
                  aria-invalid={out}
                  className={cn('num h-[50px] w-full rounded-[12px] border bg-white px-4 text-[17px] font-extrabold outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12', out ? 'border-danger' : 'border-[#dde4ed]')}
                />
                <input type="range" aria-label={`${f.label} slider`} min={f.min} max={f.max} step={f.step} value={Math.min(f.max, Math.max(f.min, Number.isFinite(raw) ? raw : 0))} onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))} className="mt-2.5 h-1 w-full cursor-pointer accent-[#2864ff]" />
                <div className={cn('mt-1.5 text-[13px] font-semibold', out ? 'text-danger' : 'text-[#6d7a8f]')}>{out ? `Enter ${f.min} to ${f.max}` : f.unit}</div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-live="polite">
          <Out label="Portfolio impact" value={fmtSignedPct(res.impactPct)} sub={`Stressed P&L ≈ ${fmtUsdM(res.impactUsd)}`} valueClass={res.impactPct < 0 ? 'text-foreground' : 'text-success'} />
          <Out label="Liquidity cover" value={fmtX(res.coverAfter)} sub={`After redemption · floor ${fmtX(model.policy.minLiquidityCover)}`} />
          <Out label="Cash after redemption" value={fmtUsdM(res.cashAfterUsd)} sub={res.cashAfterUsd < 0 ? 'Shortfall: asset sales needed' : 'Before asset sales'} valueClass={res.cashAfterUsd < 0 ? 'text-danger' : undefined} />
          <Out label="Decision state" value={res.state} sub={res.note} valueClass={tone.text} />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[12.5px] text-[#6d7a8f]">
            {ranAt ? `Last run ${ranAt.toLocaleTimeString('en-GB', { timeZone: 'Africa/Harare' })} CAT` : canManage ? 'Results above are a live whole-book preview. Run & store computes on the server and saves the run to the history.' : 'Results update live as you type. Run scenario stamps the current result.'}
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            {canManage && (
              <Select value={scope || '__whole__'} onValueChange={(v) => setScope(v === '__whole__' ? '' : v)}>
                <SelectTrigger aria-label="Scope of the stored run" className="h-[44px] w-[210px] rounded-[12px] text-[13.5px] font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__whole__">Stored run: whole book</SelectItem>
                  {(portfolios.data ?? [])
                    .filter((p) => p.status !== 'CLOSED' && p.status !== 'SETUP')
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id} title={portfolioOptionLabel(p)}>
                        Stored run: {p.ref}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
            <OsButton onClick={reset}>Reset</OsButton>
            <OsButton onClick={save} loading={store.save.isPending}>Save scenario</OsButton>
            {canManage && <OsButton onClick={() => setSharing(true)}>Save as shared</OsButton>}
            <OsButton tone="primary" onClick={run} loading={stressRun.isPending && runningScenario === null}>
              {canManage ? 'Run & store' : 'Run scenario'}
            </OsButton>
          </div>
        </div>

        {store.isError && <p className="mt-4 text-[12.5px] text-[#6d7a8f]">Your saved scenarios could not be loaded. They are kept on the server; try reloading the page.</p>}
        {saved.length > 0 && (
          <div className="mt-4 rounded-[12px] border border-[#e1e7f0]">
            <div className="flex items-center justify-between border-b border-[#eceff4] px-4 py-2.5">
              <span className="os-label">Saved scenarios</span>
              <span className="text-[12px] text-[#6d7a8f]">Saved to your account · only you can see these</span>
            </div>
            <ul className="divide-y divide-[#eceff4]">
              {saved.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <div className="truncate font-bold">{s.name}</div>
                    <div className="num text-[12px] text-[#6d7a8f]">
                      {fmtSignedPct(s.impactPct)} · cover {fmtX(s.coverAfter)} · {s.state} · {new Date(s.savedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="secondary" size="sm" onClick={() => apply(s.inputs)}>
                      Load
                    </Button>
                    <button type="button" aria-label={`Delete ${s.name}`} onClick={() => removeSaved(s.id)} className="grid size-8 place-items-center rounded-md text-[#6d7a8f] hover:bg-[#f4f6fa] hover:text-danger">
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <SharedScenarios canManage={canManage} onLoad={(p) => apply(p)} onRun={(s) => storeRun(s.params, s)} runningId={runningScenario} />
        <StressRunHistory />
        <SaveSharedDialog open={sharing} onOpenChange={setSharing} params={inputs} />

        {/* stress loss contribution */}
        <div className="mt-5 rounded-[14px] border border-[#e1e7f0] bg-[#fbfcfe] px-5 pb-4 pt-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-[14px] font-extrabold">Stress loss contribution</h3>
            <span className="text-[12px] text-[#6d7a8f]">Updates with scenario inputs</span>
          </div>
          <div role="img" aria-label={`Stress contribution: ${drivers.map((x) => `${x.label} ${fmtSignedPct(x.v)}`).join(', ')}`} className="mt-3 space-y-2.5">
            {drivers.map((x) => {
              const left = ((Math.min(0, x.v) - lo) / span) * 100;
              const width = (Math.abs(x.v) / span) * 100;
              return (
                <div key={x.key} className="grid grid-cols-[96px_minmax(0,1fr)_72px] items-center gap-3 text-[13.5px]" title={`${x.label}: ${fmtSignedPct(x.v)} of NAV`}>
                  <span className="font-semibold text-[#2e3a4d]">{x.label}</span>
                  <span className="relative block h-[26px] rounded-md bg-[#eef1f7]">
                    <span className="absolute inset-y-0 w-px bg-[#9ba7b8]" style={{ left: `${((0 - lo) / span) * 100}%` }} />
                    <span className="absolute inset-y-1 rounded-[6px] transition-[left,width] duration-500" style={{ left: `${left}%`, width: `${Math.max(width, x.v === 0 ? 0 : 0.8)}%`, background: x.v < 0 ? '#cf5b75' : '#08a8ba' }} />
                  </span>
                  <span className="num text-right font-extrabold">{fmtSignedPct(x.v)}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex justify-between text-[12px] text-[#6d7a8f]">
            <span className="num">{lo.toFixed(2)}%</span>
            <span>Share of NAV · duration {model.fixedIncomeDurationYears}y · private beta {model.privateAssetBeta}</span>
            <span className="num">{hi.toFixed(2)}%</span>
          </div>
        </div>
        <p className="mt-3 text-[12.5px] leading-relaxed text-[#6d7a8f]">
          Impact = (listed equity weight + {model.privateAssetBeta} x private weight) x equity shock + ZWG-linked weight x ZWG shock − fixed income weight x {model.fixedIncomeDurationYears} years x rates shock − redemption x liquidation cost. Weights, cash and calls are real; the sensitivities are indicative constants, not a calibrated model.
        </p>
      </div>
    </OsCard>
  );
}

function Out({ label, value, sub, valueClass }: { label: string; value: string; sub: string; valueClass?: string }) {
  return (
    <div className="rounded-[12px] border border-[#e1e7f0] bg-[#fbfcfe] px-4 py-3.5">
      <div className="os-label text-[11px]">{label}</div>
      <div className={cn('num mt-2 text-[20px] font-extrabold tracking-[-0.02em]', valueClass)}>{value}</div>
      <div className="mt-1 text-[12.5px] text-[#6d7a8f]">{sub}</div>
    </div>
  );
}
