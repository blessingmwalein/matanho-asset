'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SaveStressScenarioInput, StressParams } from '@nexus/shared';
import { api } from '@/lib/api';
import type { DecisionState } from './scenario';
import type { ScenarioExposure } from './types';

/** A scenario saved for everyone (GET /stress/scenarios). Personal drafts stay in saved items. */
export interface SharedScenario {
  id: string;
  name: string;
  description: string | null;
  params: StressParams;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  runCount: number;
}

/** What the server stored for one run (POST /stress/run, GET /stress/runs). */
export interface StressResults {
  scope: 'WHOLE_BOOK' | 'PORTFOLIO';
  scopeLabel: string;
  asOf: string;
  exposure: ScenarioExposure;
  drivers: { equity: number; fx: number; rates: number; redemptions: number };
  impactPct: number;
  impactUsd: number;
  redemptionUsd: number;
  cashAfterUsd: number;
  liquidAfterUsd: number;
  coverAfter: number;
  state: DecisionState;
  note: string;
  floor: { threshold: number; ref: string | null };
  callsIncluded: boolean;
  model: { version: string; indicative: boolean; note: string };
}

export interface StressRunRow {
  id: string;
  label: string;
  scenarioId: string | null;
  scenarioName: string | null;
  portfolioId: string | null;
  portfolioRef: string | null;
  portfolioName: string | null;
  params: StressParams;
  results: StressResults;
  runBy: string | null;
  createdAt: string;
}

export const STRESS_KEYS = { scenarios: ['stress', 'scenarios'] as const, runs: ['stress', 'runs'] as const };

export function useSharedScenarios() {
  return useQuery({ queryKey: STRESS_KEYS.scenarios, queryFn: async () => (await api<{ data: SharedScenario[] }>('/stress/scenarios')).data, staleTime: 30_000, retry: 1 });
}

export function useStressRuns(limit = 8) {
  return useQuery({ queryKey: [...STRESS_KEYS.runs, limit], queryFn: async () => (await api<{ data: StressRunRow[] }>('/stress/runs', { query: { limit } })).data, staleTime: 15_000, retry: 1 });
}

/** Run a stress on real holdings and store it (needs risk.manage). `portfolioId` omitted = whole book. */
export function useStoreStressRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { params: StressParams; scenarioId?: string; portfolioId?: string; label?: string }) => api<StressRunRow>('/stress/run', { method: 'POST', body: v }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: STRESS_KEYS.runs });
      void qc.invalidateQueries({ queryKey: STRESS_KEYS.scenarios });
    },
  });
}

export function useSaveSharedScenario() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: SaveStressScenarioInput) => api<SharedScenario>('/stress/scenarios', { method: 'POST', body: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: STRESS_KEYS.scenarios }),
  });
}

export function useDeleteSharedScenario() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`/stress/scenarios/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: STRESS_KEYS.scenarios }),
  });
}

export const paramsSummary = (p: StressParams) => `Equity ${p.equityShockPct}% · ZWG ${p.zwgShockPct}% · ${p.ratesBps >= 0 ? '+' : ''}${p.ratesBps} bps · ${p.redemptionPct}% redemptions`;
