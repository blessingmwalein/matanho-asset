'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Lock, Scale } from 'lucide-react';
import { P, titleCase, type AssetClass, type DisplaySettings, type LiquidityScenarios, type MakerCheckerPolicy, type MarketHours, type RiskParams, type TradingDefaults, type TradingFees } from '@nexus/shared';
import { api } from '@/lib/api';
import { useCan, useSession } from '@/lib/session';
import { EmptyState, ErrorState, InfoList, InfoRow, PanelSkeleton } from '@/components/nx/layout';
import { StatusIndicator } from '@/components/nx/status';
import { OsButton, OsCard, OsCardBody, OsCardHeader, OsPageHeader, PillTabs } from '@/components/os/os-ui';
import { SlaCard } from '@/components/features/admin/sla-settings-card';
import { SettlementLagCard } from '@/components/features/admin/settlement-lag-card';
import { DealingFeesCard, DisplayCurrencyCard, OrderTicketDefaultsCard } from '@/components/features/admin/trading-settings';
import { MarketSourceSyncCard } from '@/components/features/admin/market-source-sync-card';
import { FxCard, LiquidityScenariosCard, MakerCheckerCard, MarketHoursCard, RiskParamsCard, SessionCard, useSettingsList, type SettingRow } from '@/components/features/admin/settings-forms';

interface SystemInfo {
  environment: string;
  version: string;
  database: string;
  storageDriver: string;
  counts: Record<string, number>;
  notes: string[];
}
const STORAGE_NOTE: Record<string, string> = {
  local: 'Local disk (development only; not durable on hosted platforms).',
  db: 'PostgreSQL (bytes stored in the database; durable without object storage).',
  s3: 'Private S3-compatible bucket.',
};

function SystemTab() {
  const q = useQuery({ queryKey: ['admin-settings'], queryFn: () => api<SystemInfo>('/admin/settings') });
  const s = q.data;
  if (q.error) return <OsCard><ErrorState message={(q.error as Error).message} onRetry={() => q.refetch()} /></OsCard>;
  if (!s) return <PanelSkeleton rows={6} />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <OsCard>
        <OsCardHeader title="System" description="Read-only runtime configuration. Secrets are never displayed." />
        <OsCardBody>
          <InfoList>
            <InfoRow label="Version">{s.version}</InfoRow>
            <InfoRow label="Environment">{titleCase(s.environment)}</InfoRow>
            <InfoRow label="Database"><StatusIndicator tone={s.database === 'up' ? 'success' : 'danger'}>{s.database === 'up' ? 'Connected (PostgreSQL)' : 'Unavailable'}</StatusIndicator></InfoRow>
            <InfoRow label="Document storage">{s.storageDriver.toUpperCase()}<span className="mt-0.5 block text-[11.5px] font-normal text-muted-foreground">{STORAGE_NOTE[s.storageDriver]}</span></InfoRow>
          </InfoList>
        </OsCardBody>
      </OsCard>
      <OsCard>
        <OsCardHeader title="Records" description="Live counts from the database." />
        <OsCardBody>
          <InfoList>
            {Object.entries(s.counts).map(([k, v]) => (
              <InfoRow key={k} label={titleCase(k.replace(/([A-Z])/g, '_$1'))} mono>{v.toLocaleString('en-US')}</InfoRow>
            ))}
          </InfoList>
        </OsCardBody>
      </OsCard>
      <OsCard className="lg:col-span-2">
        <OsCardHeader title="MVP notes" />
        <OsCardBody>
          <ul className="grid gap-2.5 text-[12.5px] leading-relaxed text-ink-2">
            {s.notes.map((n) => <li key={n} className="flex gap-2"><span className="mt-2 size-1 shrink-0 rounded-full bg-ink-3" />{n}</li>)}
          </ul>
        </OsCardBody>
      </OsCard>
    </div>
  );
}

type Tab = 'controls' | 'trading' | 'market' | 'risk' | 'system';
const TABS = [
  { key: 'controls', label: 'Controls & security' },
  { key: 'trading', label: 'Trading' },
  { key: 'market', label: 'Market, FX & display' },
  { key: 'risk', label: 'Risk model' },
  { key: 'system', label: 'System' },
] as const satisfies ReadonlyArray<{ key: Tab; label: string }>;

export default function SettingsPage() {
  const session = useSession();
  const can = useCan();
  const allowed = can(P.ADMIN_SETTINGS);
  const [tab, setTab] = React.useState<Tab>('controls');
  const list = useSettingsList();
  const rows = list.data;
  const find = <V,>(key: string) => rows?.find((r) => r.key === key) as SettingRow<V> | undefined;

  const header = (
    <OsPageHeader
      eyebrow="Platform · configuration"
      title="Settings"
      description="Maker-checker policy, session length, dealing fees and order ticket defaults, market hours, presentation FX, display currency and risk assumptions. Every change is validated by the server and recorded in the audit trail with the before and after values."
      actions={
        <OsButton asChild>
          <Link href="/internal/admin/audit">
            <Scale /> Open audit trail
          </Link>
        </OsButton>
      }
    />
  );

  if (session.isLoading) {
    return (
      <>
        {header}
        <PanelSkeleton rows={6} />
      </>
    );
  }
  if (!allowed) {
    return (
      <>
        {header}
        <OsCard>
          <EmptyState icon={<Lock />} title="Settings are restricted" description="You need the settings administration permission to view or change platform settings. Ask an administrator if you need access." />
        </OsCard>
      </>
    );
  }

  return (
    <>
      {header}
      <PillTabs tabs={TABS} value={tab} onChange={setTab} className="mb-4" />

      {tab === 'system' ? (
        <SystemTab />
      ) : list.error ? (
        <OsCard>
          <ErrorState message={(list.error as Error).message} onRetry={() => list.refetch()} />
        </OsCard>
      ) : (
        <>
          {tab === 'controls' && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:items-start">
              <MakerCheckerCard row={find<MakerCheckerPolicy>('policy.makerChecker')} />
              <SessionCard row={find<number>('security.sessionMinutes')} />
              <SlaCard row={find<Record<'LOW' | 'NORMAL' | 'HIGH' | 'URGENT', number>>('servicedesk.sla')} />
              <SettlementLagCard row={find<Record<AssetClass, number>>('operations.settlementLag')} />
            </div>
          )}
          {tab === 'trading' && (
            <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
              <DealingFeesCard row={find<TradingFees>('trading.fees')} />
              <OrderTicketDefaultsCard row={find<TradingDefaults>('trading.defaults')} />
            </div>
          )}
          {tab === 'market' && (
            <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
              <MarketHoursCard row={find<MarketHours>('market.hours')} />
              <FxCard row={find<Record<string, number>>('fx.presentation')} />
              <DisplayCurrencyCard row={find<DisplaySettings>('app.display')} fx={find<Record<string, number>>('fx.presentation')?.value} />
              <div className="min-w-0 xl:col-span-2">
                <MarketSourceSyncCard />
              </div>
            </div>
          )}
          {tab === 'risk' && (
            <div className="grid gap-4">
              <RiskParamsCard row={find<RiskParams>('risk.params')} />
              <LiquidityScenariosCard row={find<LiquidityScenarios>('liquidity.scenarios')} />
            </div>
          )}
        </>
      )}
    </>
  );
}
