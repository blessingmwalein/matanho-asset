'use client';

import * as React from 'react';
import {
  BENCHMARK_SOURCES,
  CURRENCIES,
  DEFAULT_GATE_APPROVER_ROLES,
  DERIVATIVES_STANCES,
  LIQUIDITY_REQUIREMENTS,
  PERMISSION_STANCES,
  PERMITTED_ASSET_CLASSES,
  PORTFOLIO_TYPES,
  PORTFOLIO_TYPE_LABELS,
  PRICING_HIERARCHIES,
  REPORTING_FREQUENCIES,
  RISK_PROFILES,
  SETTLEMENT_CYCLES,
  STANCE_LABELS,
  VALUATION_FREQUENCIES,
} from '@nexus/shared';
import { cn } from '@/lib/utils';
import { CheckTile, Field, FileInput, NativeInput, NumberInput, SearchSelect, SelectInput, TextArea, TextInput, type Opt } from './setup-fields';
import type { StepKey, WizardValues } from './setup-model';

export interface StepProps {
  v: WizardValues;
  set: (section: StepKey, field: string, value: unknown) => void;
  /** error text of `section.field` (only shown after the step was attempted, or when the server refused the field) */
  err: (section: StepKey, field: string) => string | undefined;
}

const plain = (list: readonly string[]): Opt[] => list.map((x) => ({ value: x, label: x }));

function Panel({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-[12px] border border-[#dde4ed] bg-white p-4', className)}>
      <h3 className="mb-[10px] text-[15px] font-bold leading-tight tracking-[-0.01em] text-[#0b1220]">{title}</h3>
      {children}
    </section>
  );
}

const grid3 = 'grid gap-x-[14px] gap-y-[13px] sm:grid-cols-2 xl:grid-cols-3';
const grid2 = 'grid gap-x-[14px] gap-y-[13px] md:grid-cols-2';

/* ── 01 Identity ─────────────────────────────────────────────────────────── */
export function IdentityStep({ v, set, err, investors, investorsLoading, staff }: StepProps & { investors: Opt[]; investorsLoading: boolean; staff: Opt[] }) {
  const s = v.identity;
  const e = (f: string) => err('identity', f);
  return (
    <Panel title="Portfolio identity">
      <div className={grid3}>
        <Field label="Portfolio name" required name="identity.name" error={e('name')}>
          <TextInput value={s.name} onChange={(x) => set('identity', 'name', x)} placeholder="e.g. Horizon Balanced Mandate" invalid={!!e('name')} />
        </Field>
        <Field label="Portfolio code" required name="identity.code" error={e('code')}>
          <TextInput value={s.code} onChange={(x) => set('identity', 'code', x)} placeholder="HZN-BAL-01" invalid={!!e('code')} autoCapitalize="characters" />
        </Field>
        <Field label="Portfolio type" name="identity.type" error={e('type')}>
          <SelectInput value={s.type} onChange={(x) => set('identity', 'type', x)} options={PORTFOLIO_TYPES.map((t) => ({ value: t, label: PORTFOLIO_TYPE_LABELS[t] }))} />
        </Field>
        <Field label="Legal vehicle / client" name="identity.investorId" error={e('investorId')}>
          <SearchSelect value={s.investorId} onChange={(x) => set('identity', 'investorId', x)} options={investors} loading={investorsLoading} placeholder="Client or fund legal name" searchPlaceholder="Search clients…" invalid={!!e('investorId')} />
        </Field>
        <Field label="Base currency" name="identity.baseCurrency" error={e('baseCurrency')}>
          <SelectInput value={s.baseCurrency} onChange={(x) => set('identity', 'baseCurrency', x)} options={plain(CURRENCIES)} />
        </Field>
        <Field label="Inception date" name="identity.inceptionDate" error={e('inceptionDate')}>
          <NativeInput type="date" value={s.inceptionDate} onChange={(x) => set('identity', 'inceptionDate', x)} invalid={!!e('inceptionDate')} />
        </Field>
        <Field label="Portfolio manager" required name="identity.managerId" error={e('managerId')}>
          <SelectInput value={s.managerId ?? ''} onChange={(x) => set('identity', 'managerId', x)} options={[{ value: '', label: staff.length ? 'Select the accountable manager' : 'Loading…' }, ...staff]} invalid={!!e('managerId')} />
        </Field>
        <Field label="Investment team / desk" name="identity.investmentTeam" error={e('investmentTeam')}>
          <TextInput value={s.investmentTeam} onChange={(x) => set('identity', 'investmentTeam', x)} />
        </Field>
        <Field label="Accounting entity / book" name="identity.accountingEntity" error={e('accountingEntity')}>
          <TextInput value={s.accountingEntity} onChange={(x) => set('identity', 'accountingEntity', x)} placeholder="ABOR / legal entity mapping" />
        </Field>
      </div>
    </Panel>
  );
}

/* ── 02 Mandate ──────────────────────────────────────────────────────────── */
export function MandateStep({ v, set, err }: StepProps) {
  const s = v.mandate;
  const e = (f: string) => err('mandate', f);
  const toggle = (key: string, on: boolean) => set('mandate', 'permittedAssetClasses', on ? Array.from(new Set([...s.permittedAssetClasses, key])) : s.permittedAssetClasses.filter((k) => k !== key));
  return (
    <Panel title="Mandate and investment intent">
      <div className="grid gap-x-[14px] gap-y-[13px]">
        <Field label="Investment objective" required name="mandate.objective" error={e('objective')}>
          <TextArea value={s.objective} onChange={(x) => set('mandate', 'objective', x)} placeholder="Return objective, capital preservation, income, liability profile..." invalid={!!e('objective')} />
        </Field>
        <div className={grid2}>
          <Field label="Approved benchmark" required name="mandate.benchmark" error={e('benchmark')}>
            <TextInput value={s.benchmark} onChange={(x) => set('mandate', 'benchmark', x)} placeholder="ZSE All Share / custom composite" invalid={!!e('benchmark')} />
          </Field>
          <Field label="Benchmark source" name="mandate.benchmarkSource" error={e('benchmarkSource')}>
            <SelectInput value={s.benchmarkSource} onChange={(x) => set('mandate', 'benchmarkSource', x)} options={plain(BENCHMARK_SOURCES)} />
          </Field>
          <Field label="Risk profile" name="mandate.riskProfile" error={e('riskProfile')}>
            <SelectInput value={s.riskProfile} onChange={(x) => set('mandate', 'riskProfile', x)} options={plain(RISK_PROFILES)} />
          </Field>
          <Field label="Liquidity requirement" name="mandate.liquidityRequirement" error={e('liquidityRequirement')}>
            <SelectInput value={s.liquidityRequirement} onChange={(x) => set('mandate', 'liquidityRequirement', x)} options={plain(LIQUIDITY_REQUIREMENTS)} />
          </Field>
          <Field label="Target cash %" name="mandate.targetCashPct" error={e('targetCashPct')}>
            <NumberInput value={s.targetCashPct} onChange={(x) => set('mandate', 'targetCashPct', x)} invalid={!!e('targetCashPct')} />
          </Field>
          <Field label="Reporting frequency" name="mandate.reportingFrequency" error={e('reportingFrequency')}>
            <SelectInput value={s.reportingFrequency} onChange={(x) => set('mandate', 'reportingFrequency', x)} options={plain(REPORTING_FREQUENCIES)} />
          </Field>
        </div>
        <div data-field="mandate.permittedAssetClasses">
          <div className="mb-[8px] text-[13px] font-extrabold uppercase tracking-[0.08em] text-[#245cff]">Permitted asset classes</div>
          <div className="grid gap-[10px] sm:grid-cols-2 xl:grid-cols-3">
            {PERMITTED_ASSET_CLASSES.map((a) => (
              <CheckTile key={a.key} label={a.label} checked={s.permittedAssetClasses.includes(a.key)} onChange={(on) => toggle(a.key, on)} />
            ))}
          </div>
          {e('permittedAssetClasses') && (
            <p role="alert" className="mt-[6px] text-[12.5px] font-semibold text-danger">
              {e('permittedAssetClasses')}
            </p>
          )}
        </div>
      </div>
    </Panel>
  );
}

/* ── 03 Risk & dealing ───────────────────────────────────────────────────── */
export function RiskStep({ v, set, err }: StepProps) {
  const s = v.riskControls;
  const e = (f: string) => err('riskControls', f);
  const pct = (field: keyof typeof s, label: string) => (
    <Field label={label} name={`riskControls.${field}`} error={e(field)}>
      <NumberInput value={s[field] as number | undefined} onChange={(x) => set('riskControls', field, x)} invalid={!!e(field)} />
    </Field>
  );
  const stance = (field: 'leverage' | 'shortSelling' | 'derivatives', label: string, list: readonly string[]) => (
    <Field label={label} name={`riskControls.${field}`} error={e(field)}>
      <SelectInput value={s[field]} onChange={(x) => set('riskControls', field, x)} options={list.map((k) => ({ value: k, label: STANCE_LABELS[k] ?? k }))} />
    </Field>
  );
  return (
    <Panel title="Hard limits and pre-trade controls">
      <div className={grid3}>
        {pct('singleIssuerMaxPct', 'Single issuer maximum %')}
        {pct('equityMinPct', 'Equity minimum %')}
        {pct('equityMaxPct', 'Equity maximum %')}
        {pct('privateAssetsMaxPct', 'Private assets maximum %')}
        {pct('fxExposureMaxPct', 'Foreign currency exposure max %')}
        {pct('trackingErrorMaxPct', 'Tracking error maximum %')}
        {pct('monthlyTurnoverMaxPct', 'Monthly turnover maximum %')}
        {pct('drawdownWarningPct', 'Drawdown warning %')}
        {pct('minLiquidityCover', 'Minimum liquidity cover')}
        {stance('leverage', 'Leverage', PERMISSION_STANCES)}
        {stance('shortSelling', 'Short selling', PERMISSION_STANCES)}
        {stance('derivatives', 'Derivatives', DERIVATIVES_STANCES)}
      </div>
    </Panel>
  );
}

/* ── 04 Operations ───────────────────────────────────────────────────────── */
export function OperationsStep({ v, set, err }: StepProps) {
  const s = v.operations;
  const e = (f: string) => err('operations', f);
  return (
    <Panel title="Operating model">
      <div className={grid3}>
        <Field label="Primary custodian" required name="operations.primaryCustodian" error={e('primaryCustodian')}>
          <TextInput value={s.primaryCustodian} onChange={(x) => set('operations', 'primaryCustodian', x)} placeholder="Custodian / account" invalid={!!e('primaryCustodian')} />
        </Field>
        <Field label="Approved brokers" name="operations.approvedBrokers" error={e('approvedBrokers')}>
          <TextInput value={s.approvedBrokers} onChange={(x) => set('operations', 'approvedBrokers', x)} />
        </Field>
        <Field label="Settlement cycle" name="operations.settlementCycle" error={e('settlementCycle')}>
          <SelectInput value={s.settlementCycle} onChange={(x) => set('operations', 'settlementCycle', x)} options={plain(SETTLEMENT_CYCLES)} />
        </Field>
        <Field label="Primary cash account" required name="operations.primaryCashAccount" error={e('primaryCashAccount')}>
          <TextInput value={s.primaryCashAccount} onChange={(x) => set('operations', 'primaryCashAccount', x)} placeholder="Bank / masked account / currency" invalid={!!e('primaryCashAccount')} />
        </Field>
        <Field label="IBOR book code" name="operations.iborBookCode" error={e('iborBookCode')}>
          <TextInput value={s.iborBookCode} onChange={(x) => set('operations', 'iborBookCode', x)} placeholder="IBOR-PORT-..." />
        </Field>
        <Field label="ABOR / GL code" name="operations.aborGlCode" error={e('aborGlCode')}>
          <TextInput value={s.aborGlCode} onChange={(x) => set('operations', 'aborGlCode', x)} placeholder="ABOR-PORT-..." />
        </Field>
        <Field label="Valuation frequency" name="operations.valuationFrequency" error={e('valuationFrequency')}>
          <SelectInput value={s.valuationFrequency} onChange={(x) => set('operations', 'valuationFrequency', x)} options={plain(VALUATION_FREQUENCIES)} />
        </Field>
        <Field label="Valuation cut-off" name="operations.valuationCutoff" error={e('valuationCutoff')}>
          <NativeInput type="time" value={s.valuationCutoff} onChange={(x) => set('operations', 'valuationCutoff', x)} invalid={!!e('valuationCutoff')} />
        </Field>
        <Field label="Pricing hierarchy" name="operations.pricingHierarchy" error={e('pricingHierarchy')}>
          <SelectInput value={s.pricingHierarchy} onChange={(x) => set('operations', 'pricingHierarchy', x)} options={plain(PRICING_HIERARCHIES)} />
        </Field>
        <Field label="Management fee % p.a." name="operations.managementFeePct" error={e('managementFeePct')}>
          <NumberInput value={s.managementFeePct} onChange={(x) => set('operations', 'managementFeePct', x)} invalid={!!e('managementFeePct')} />
        </Field>
        <Field label="Performance fee %" name="operations.performanceFeePct" error={e('performanceFeePct')}>
          <NumberInput value={s.performanceFeePct} onChange={(x) => set('operations', 'performanceFeePct', x)} invalid={!!e('performanceFeePct')} />
        </Field>
        <Field label="Fee basis / hurdle" name="operations.feeBasis" error={e('feeBasis')}>
          <TextInput value={s.feeBasis} onChange={(x) => set('operations', 'feeBasis', x)} />
        </Field>
      </div>
    </Panel>
  );
}

/* ── 05 Governance ───────────────────────────────────────────────────────── */
type ApproverField = 'riskApproverRoleKey' | 'operationsApproverRoleKey' | 'accountingApproverRoleKey' | 'activationAuthorityRoleKey';
const DEFAULT_ROLE: Record<ApproverField, string> = {
  riskApproverRoleKey: DEFAULT_GATE_APPROVER_ROLES.RISK,
  operationsApproverRoleKey: DEFAULT_GATE_APPROVER_ROLES.OPERATIONS,
  accountingApproverRoleKey: DEFAULT_GATE_APPROVER_ROLES.ACCOUNTING,
  // the final activation authority is the role that approves the mandate gate by default
  activationAuthorityRoleKey: DEFAULT_GATE_APPROVER_ROLES.MANDATE,
};

export function GovernanceStep({ v, set, err, roles, rolesLoading, file, onFile, hasDraftFile }: StepProps & { roles: Array<{ key: string; name: string }>; rolesLoading: boolean; file: File | null; onFile: (f: File | null) => void; hasDraftFile?: boolean }) {
  const s = v.governance;
  const e = (f: string) => err('governance', f);

  // pre-select the default role of each gate once the role list is known (undefined = never chosen; '' = any authorised approver)
  React.useEffect(() => {
    if (rolesLoading) return;
    for (const f of Object.keys(DEFAULT_ROLE) as ApproverField[]) {
      if (s[f] === undefined) set('governance', f, roles.some((r) => r.key === DEFAULT_ROLE[f]) ? DEFAULT_ROLE[f] : '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rolesLoading, roles]);

  const roleOptions: Opt[] = [{ value: '', label: 'Any authorised approver' }, ...roles.map((r) => ({ value: r.key, label: r.name }))];
  const role = (field: ApproverField, label: string) => (
    <Field label={label} name={`governance.${field}`} error={e(field)}>
      <SelectInput value={s[field] ?? ''} onChange={(x) => set('governance', field, x)} options={roleOptions} invalid={!!e(field)} />
    </Field>
  );
  return (
    <Panel title="Governance, evidence and activation">
      <div className="grid gap-x-[14px] gap-y-[13px]">
        <div className={grid2}>
          <Field label="Mandate / IPS reference" required name="governance.mandateReference" error={e('mandateReference')}>
            <TextInput value={s.mandateReference} onChange={(x) => set('governance', 'mandateReference', x)} placeholder={`MAN-${new Date().getFullYear()}-...`} invalid={!!e('mandateReference')} />
          </Field>
          <Field label="Mandate effective date" name="governance.mandateEffectiveDate" error={e('mandateEffectiveDate')}>
            <NativeInput type="date" value={s.mandateEffectiveDate} onChange={(x) => set('governance', 'mandateEffectiveDate', x)} invalid={!!e('mandateEffectiveDate')} />
          </Field>
          {role('riskApproverRoleKey', 'Risk approver')}
          {role('operationsApproverRoleKey', 'Operations approver')}
          {role('accountingApproverRoleKey', 'Fund accounting approver')}
          {role('activationAuthorityRoleKey', 'Final activation authority')}
        </div>
        {!rolesLoading && roles.length === 0 && (
          <p className="rounded-[10px] border border-[#e0c397] bg-[#fffaf0] px-3 py-2 text-[12.5px] leading-snug text-[#8c5a0b]">
            No role holds the approval permission (portfolios.approve) yet, so any authorised approver other than the creator will be accepted for every gate. Grant it to a role under Administration, Roles to designate approvers here.
          </p>
        )}
        <Field label="Mandate / IPS evidence" name="evidence" help={hasDraftFile ? 'The evidence file is not kept in the browser draft: choose it again before creating.' : undefined}>
          <FileInput file={file} onChange={onFile} accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.csv,.txt" />
        </Field>
        <Field label="Setup note" name="governance.setupNote" error={e('setupNote')}>
          <TextArea value={s.setupNote} onChange={(x) => set('governance', 'setupNote', x)} placeholder="Transition, seed cash, legacy positions, special reporting or operational constraints" />
        </Field>
      </div>
    </Panel>
  );
}
