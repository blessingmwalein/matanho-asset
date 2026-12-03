'use client';

import { useQuery } from '@tanstack/react-query';
import { LIMIT_METRIC_DIRECTION, LIMIT_METRIC_LABELS, LIMIT_METRIC_UNITS, type AssetClass, type LimitAction, type LimitEvaluation, type LimitMetric, type LimitScope, type LimitStatus } from '@nexus/shared';
import { api } from '@/lib/api';

/** One limit definition as returned by GET /limits (see apps/api limits.service.ts `view`). */
export interface Limit {
  id: string;
  ref: string;
  name: string;
  scope: LimitScope;
  portfolioId: string | null;
  portfolioName: string | null;
  portfolioRef: string | null;
  metric: LimitMetric;
  metricLabel: string;
  assetClass: AssetClass | null;
  unit: '%' | '×';
  threshold: number;
  warnFraction: number;
  action: LimitAction;
  status: LimitStatus;
  version: number;
  supersedesId: string | null;
  effectiveFrom: string;
  note: string | null;
  createdById: string | null;
  createdBy: string | null;
  submittedById: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
}

/** GET /limits/evaluate (only the part the register uses). */
export interface LimitEvaluationResponse {
  asOf: string;
  byLimit: Array<LimitEvaluation & { portfolios: number }>;
  summary: { breaches: number; amber: number; within: number; limits: number };
}

export const LIMITS_KEY = ['limits'] as const;
/** Queries that must refresh after any limit change (the register, the evaluation and the Risk page's limit book). */
export const LIMIT_INVALIDATE_KEYS: ReadonlyArray<readonly unknown[]> = [LIMITS_KEY, ['insights', 'risk'], ['dashboard'], ['portfolios']];

export function useLimits(enabled = true) {
  return useQuery({ queryKey: [...LIMITS_KEY, 'list'], queryFn: async () => (await api<{ data: Limit[] }>('/limits')).data, enabled, staleTime: 15_000 });
}

export function useLimitEvaluation(enabled = true) {
  return useQuery({ queryKey: [...LIMITS_KEY, 'evaluate'], queryFn: () => api<LimitEvaluationResponse>('/limits/evaluate'), enabled, staleTime: 30_000, retry: false });
}

export const isMinMetric = (m: LimitMetric) => LIMIT_METRIC_DIRECTION[m] === 'MIN';
export const metricUnit = (m: LimitMetric) => LIMIT_METRIC_UNITS[m];

/** "≤ 10.0%" / "≥ 1.25×" */
export function formatThreshold(metric: LimitMetric, threshold: number): string {
  const unit = LIMIT_METRIC_UNITS[metric];
  const v = unit === '%' ? threshold.toFixed(1) : threshold.toFixed(2);
  return `${isMinMetric(metric) ? '≥' : '≤'} ${v}${unit}`;
}

export function formatValue(unit: '%' | '×', v: number): string {
  return unit === '%' ? `${v.toFixed(1)}%` : `${v.toFixed(2)}×`;
}

/** Mirror of the shared create-schema threshold rule, also applied when editing (the update schema has no metric-aware check). */
export function thresholdError(metric: LimitMetric, threshold: number | undefined): string | null {
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)) return 'Enter a threshold';
  if (LIMIT_METRIC_UNITS[metric] === '%') return threshold > 0 && threshold <= 100 ? null : 'Enter a percentage between 0 and 100';
  return threshold > 0 && threshold <= 20 ? null : 'Enter a cover multiple between 0 and 20';
}

export const metricTitle = (l: Pick<Limit, 'metric' | 'assetClass'>, assetLabel?: string) => (l.metric === 'ASSET_CLASS_MAX' && assetLabel ? `${LIMIT_METRIC_LABELS[l.metric]} · ${assetLabel}` : LIMIT_METRIC_LABELS[l.metric]);
