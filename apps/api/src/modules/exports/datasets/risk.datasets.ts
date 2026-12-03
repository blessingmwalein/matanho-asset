import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  ASSET_CLASS_LABELS,
  EXPORT_LIMITS,
  FUND_TYPE_LABELS,
  LIMIT_ACTION_LABELS,
  LIMIT_STATUS_LABELS,
  P,
  titleCase,
} from '@nexus/shared';
import { D } from '../../../common/decimal';
import { listQuery as limitListSchema } from '../../limits/limits.controller';
import { performanceQuerySchema } from '../../insights/performance.service';
import { SLEEVES, sleeveOf, type Sleeve } from '../../insights/risk-calc';
import type { ExportDataset, QueryOf } from '../export.types';
import type { ExportDeps } from './deps';
import { col, dec, label, pagedSource, wholeSource, wide, yesNo } from './source';

/** The heatmap's factors (the risk page's cell filter). */
const FACTORS = ['Growth', 'Rates', 'FX', 'Credit', 'Liquidity'] as const;
const SLEEVE_KEYS = SLEEVES.map((s) => s.key) as [Sleeve, ...Sleeve[]];
const SLEEVE_LABEL = Object.fromEntries(SLEEVES.map((s) => [s.key, s.label])) as Record<Sleeve, string>;

const riskContributorsSchema = z.object({
  factor: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? FACTORS.find((f) => f.toLowerCase() === v.toLowerCase()) : undefined) ?? v)
    .refine((v) => v === undefined || (FACTORS as readonly string[]).includes(v), { message: `Use one of: ${FACTORS.join(', ')}` }),
  sleeve: z.enum(SLEEVE_KEYS).optional(),
  portfolioId: z.string().trim().optional(),
});

const commitmentsFilter = z.object({});
const benchmarkFilter = z.object({});

const pctOf = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 10_000) / 100 : 0);

/** Risk, limits, performance and private markets. */
export function riskDatasets(d: ExportDeps): ExportDataset<any>[] {
  const limitBook: ExportDataset<QueryOf<typeof limitListSchema>> = {
    key: 'limit-book',
    title: 'Limit book',
    description: 'House and portfolio limits with threshold, unit, warning level, action, status, version and who proposed and approved each.',
    permission: P.LIMITS_READ,
    query: limitListSchema,
    columns: [
      col('ref', 'Limit', 'text', 12),
      col('name', 'Name', 'text', 34),
      col('scope', 'Scope', 'text', 11),
      col('portfolio', 'Portfolio', 'text', 14),
      col('metric', 'Metric', 'text', 26),
      col('assetClass', 'Asset class', 'text', 16),
      col('threshold', 'Threshold', 'number', 12),
      col('unit', 'Unit', 'text', 7),
      col('warnAt', 'Warn at', 'percent', 10),
      col('action', 'Action', 'text', 13),
      col('status', 'Status', 'text', 16),
      col('version', 'Version', 'number', 9),
      col('effectiveFrom', 'Effective from', 'date', 13),
      wide('createdBy', 'Proposed by', 'text', 20),
      wide('approvedBy', 'Approved by', 'text', 20),
      wide('approvedAt', 'Approved', 'datetime', 20),
      wide('retiredAt', 'Retired', 'datetime', 20),
      wide('note', 'Note', 'text', 36),
    ],
    rows: (_ctx, q) =>
      wholeSource(
        async () => (await d.limits.list(q)).data,
        (l) => ({
          ref: l.ref,
          name: l.name,
          scope: titleCase(l.scope),
          portfolio: l.portfolioRef,
          metric: l.metricLabel,
          assetClass: l.assetClass ? label(ASSET_CLASS_LABELS, l.assetClass) : null,
          threshold: l.threshold,
          unit: l.unit,
          // stored as a fraction of the threshold (0.85); the book shows and exports it as a percentage of the limit
          warnAt: Math.round(l.warnFraction * 10_000) / 100,
          action: label(LIMIT_ACTION_LABELS, l.action),
          status: label(LIMIT_STATUS_LABELS, l.status),
          version: l.version,
          effectiveFrom: l.effectiveFrom,
          createdBy: l.createdBy,
          approvedBy: l.approvedBy,
          approvedAt: l.approvedAt,
          retiredAt: l.retiredAt,
          note: l.note,
        }),
      ),
  };

  const riskContributors: ExportDataset<QueryOf<typeof riskContributorsSchema>> = {
    key: 'risk-contributors',
    title: 'Risk contributors',
    description: 'Positions behind the risk heatmap, largest first, with their sleeve, market value in the holding currency and share of the sleeve, portfolio and book.',
    permission: P.PORTFOLIOS_READ,
    query: riskContributorsSchema,
    columns: [
      col('portfolio', 'Portfolio', 'text', 14),
      wide('portfolioName', 'Portfolio name', 'text', 28),
      col('security', 'Security', 'text', 16),
      col('securityName', 'Security name', 'text', 34),
      col('assetClass', 'Asset class', 'text', 20),
      col('sleeve', 'Sleeve', 'text', 16),
      col('marketValue', 'Market value', 'money', 18),
      col('currency', 'Currency', 'text', 9),
      col('sleeveShare', 'Share of sleeve', 'percent', 12),
      col('portfolioShare', 'Share of portfolio', 'percent', 12),
      col('bookShare', 'Share of book', 'percent', 12),
    ],
    // the same positions the risk cell dialog reads (open portfolios; fund NAV look-through in the private sleeve), all of them rather than the top eight
    rows: (_ctx, q) =>
      wholeSource(
        async () => {
          const [holdings, commitments] = await Promise.all([
            d.prisma.holding.findMany({
              where: { portfolio: { status: { not: 'CLOSED' } } },
              select: {
                marketValue: true,
                currency: true,
                portfolioId: true,
                portfolio: { select: { ref: true, name: true } },
                security: { select: { ticker: true, name: true, assetClass: true } },
              },
              take: EXPORT_LIMITS.maxRows + 1,
            }),
            d.prisma.commitment.findMany({
              where: { status: 'ACTIVE' },
              select: { nav: true, fund: { select: { ref: true, name: true, currency: true } }, investor: { select: { legalName: true } } },
            }),
          ]);
          type Pos = { portfolioId: string | null; portfolio: string | null; portfolioName: string | null; security: string; securityName: string; assetClass: string; sleeve: Sleeve; value: number; mv: string; currency: string };
          const positions: Pos[] = [
            ...holdings.map((h) => ({
              portfolioId: h.portfolioId as string | null,
              portfolio: h.portfolio.ref as string | null,
              portfolioName: h.portfolio.name as string | null,
              security: h.security.ticker,
              securityName: h.security.name,
              assetClass: label(ASSET_CLASS_LABELS, h.security.assetClass) ?? h.security.assetClass,
              sleeve: sleeveOf(h.security.assetClass),
              value: D(h.marketValue).toNumber(),
              mv: D(h.marketValue).toFixed(2),
              currency: h.currency,
            })),
            ...commitments.map((c) => ({
              portfolioId: null,
              portfolio: null,
              portfolioName: null,
              security: c.fund.ref,
              securityName: `${c.investor.legalName} · ${c.fund.name}`,
              assetClass: 'Private fund commitment (NAV look-through)',
              sleeve: 'private' as Sleeve,
              value: D(c.nav).toNumber(),
              mv: D(c.nav).toFixed(2),
              currency: c.fund.currency,
            })),
          ];
          // shares are taken over the whole open book (the dialog's basis), then the filters pick the rows
          const bookTotal = positions.reduce((a, p) => a + p.value, 0);
          const sleeveTotal = new Map<Sleeve, number>();
          const portfolioTotal = new Map<string, number>();
          for (const p of positions) {
            sleeveTotal.set(p.sleeve, (sleeveTotal.get(p.sleeve) ?? 0) + p.value);
            if (p.portfolioId) portfolioTotal.set(p.portfolioId, (portfolioTotal.get(p.portfolioId) ?? 0) + p.value);
          }
          return positions
            .filter((p) => (!q.sleeve || p.sleeve === q.sleeve) && (!q.portfolioId || p.portfolioId === q.portfolioId))
            .sort((a, b) => b.value - a.value)
            .map((p) => ({ ...p, sleeveShare: pctOf(p.value, sleeveTotal.get(p.sleeve) ?? 0), portfolioShare: p.portfolioId ? pctOf(p.value, portfolioTotal.get(p.portfolioId) ?? 0) : null, bookShare: pctOf(p.value, bookTotal) }));
        },
        (p) => ({
          portfolio: p.portfolio,
          portfolioName: p.portfolioName,
          security: p.security,
          securityName: p.securityName,
          assetClass: p.assetClass,
          sleeve: SLEEVE_LABEL[p.sleeve],
          marketValue: p.mv,
          currency: p.currency,
          sleeveShare: p.sleeveShare,
          portfolioShare: p.portfolioShare,
          bookShare: p.bookShare,
        }),
      ),
  };

  const attribution: ExportDataset<QueryOf<typeof performanceQuerySchema>> = {
    key: 'performance-attribution',
    title: 'Performance attribution',
    description: 'Brinson-Fachler attribution by asset class for one portfolio and period: weights, returns and allocation, selection and interaction effects.',
    // anyone who can SEE the Performance page can export it: the page reads with portfolios.read, performance.lock is only for preparing a return (NX-011)
    permission: P.PORTFOLIOS_READ,
    query: performanceQuerySchema,
    columns: [
      col('portfolio', 'Portfolio', 'text', 14),
      col('period', 'Period', 'text', 9),
      col('segment', 'Segment', 'text', 34),
      col('startWeight', 'Start weight', 'percent', 12),
      col('benchmarkWeight', 'Benchmark weight', 'percent', 14),
      col('portfolioReturn', 'Portfolio return', 'percent', 13),
      col('benchmarkReturn', 'Benchmark return', 'percent', 13),
      col('allocation', 'Allocation (bps)', 'number', 12),
      col('selection', 'Selection (bps)', 'number', 12),
      col('interaction', 'Interaction (bps)', 'number', 12),
      col('totalActive', 'Total active (bps)', 'number', 13),
      col('basis', 'Basis', 'text', 40),
    ],
    rows: (_ctx, q) =>
      wholeSource(
        async () => {
          const r = await d.performanceInsights.performance(q);
          if (r.empty) return [];
          if (!r.attribution) throw new UnprocessableEntityException(r.reasons.attribution ?? 'Attribution is not available for this portfolio and period.');
          const a = r.attribution;
          const basis = 'Brinson-Fachler, single period, buy-and-hold price return on reconstructed start holdings';
          const base = { portfolio: r.portfolio.ref, period: r.period };
          return [
            ...a.rows.map((x) => ({ ...base, segment: x.label, startWeight: x.avgWeight, benchmarkWeight: x.benchmarkWeight, portfolioReturn: x.portfolioReturn, benchmarkReturn: x.benchmarkReturn, allocation: x.allocation, selection: x.selection, interaction: x.interaction, totalActive: x.totalActive, basis })),
            { ...base, segment: a.other.label, totalActive: a.other.total, basis: 'Residual' },
            { ...base, segment: 'Active return (time-weighted less benchmark)', totalActive: a.total, basis: r.official ? `Locked ${r.official.ref}` : 'Provisional: not locked' },
          ];
        },
        (row) => row,
      ),
  };

  const benchmarks: ExportDataset<QueryOf<typeof benchmarkFilter>> = {
    key: 'benchmark-register',
    title: 'Benchmark register',
    description: 'Benchmarks with currency, the asset-class weights in force, index-level coverage and the portfolios assigned to each.',
    // read with portfolios.read on the page: managing benchmarks (performance.lock) is not needed to see or export them (NX-011)
    permission: P.PORTFOLIOS_READ,
    query: benchmarkFilter,
    columns: [
      col('key', 'Benchmark key', 'text', 16),
      col('name', 'Name', 'text', 32),
      col('description', 'Description', 'text', 36),
      col('active', 'Active', 'text', 8),
      col('currency', 'Currency', 'text', 9),
      col('weightsFrom', 'Weights effective from', 'date', 14),
      col('weights', 'Asset-class weights', 'text', 46),
      col('coverage', 'Index coverage', 'text', 46),
      col('portfolios', 'Assigned portfolios', 'text', 30),
    ],
    rows: () =>
      wholeSource(
        async () => (await d.benchmarks.list()).data,
        (b) => ({
          key: b.key,
          name: b.name,
          description: b.description,
          active: yesNo(b.isActive),
          currency: b.currency,
          weightsFrom: b.weightsEffectiveFrom,
          weights: b.weights.map((w) => `${w.label} ${w.weightPct.toFixed(2)}%`).join(' | ') || null,
          coverage: b.coverage.length ? b.coverage.map((c) => `${c.label}: ${c.levels}${c.from && c.to ? ` (${c.from} to ${c.to})` : ''}`).join(' | ') : 'None',
          portfolios: b.portfolios.length ? b.portfolios.map((p) => p.ref).join(', ') : 'Not assigned',
        }),
      ),
  };

  const privateMarkets: ExportDataset<QueryOf<typeof commitmentsFilter>> = {
    key: 'private-markets',
    title: 'Private markets look-through',
    description: 'Every fund commitment by investor: commitment, called, distributed, unfunded and NAV in the fund currency, with IRR, TVPI and DPI.',
    permission: P.PORTFOLIOS_READ,
    query: commitmentsFilter,
    columns: [
      col('fundRef', 'Fund', 'text', 12),
      col('fund', 'Investment', 'text', 32),
      col('type', 'Type', 'text', 18),
      wide('vintage', 'Vintage', 'number', 9),
      col('heldBy', 'Held by', 'text', 16),
      col('investorRef', 'Investor ref', 'text', 14),
      col('investor', 'Investor', 'text', 30),
      col('commitment', 'Commitment', 'money', 18),
      col('called', 'Called', 'money', 18),
      col('distributed', 'Distributed', 'money', 18),
      col('unfunded', 'Unfunded', 'money', 18),
      col('nav', 'NAV / fair value', 'money', 18),
      col('currency', 'Currency', 'text', 9),
      col('irr', 'IRR', 'percent', 9),
      col('tvpi', 'TVPI', 'number', 9),
      col('dpi', 'DPI', 'number', 9),
      col('asOf', 'As of', 'date', 12),
    ],
    rows: () =>
      pagedSource({
        fetch: async (page, pageSize) => {
          const where = { status: 'ACTIVE' };
          const [rows, total] = await Promise.all([
            d.prisma.commitment.findMany({
              where,
              orderBy: [{ fund: { ref: 'asc' } }, { investor: { legalName: 'asc' } }, { id: 'asc' }],
              skip: (page - 1) * pageSize,
              take: pageSize,
              include: { fund: true, investor: { select: { ref: true, legalName: true, isHouse: true } } },
            }),
            d.prisma.commitment.count({ where }),
          ]);
          return { data: rows, meta: { total } };
        },
        map: (c) => ({
          fundRef: c.fund.ref,
          fund: c.fund.name,
          type: label(FUND_TYPE_LABELS, c.fund.type),
          vintage: c.fund.vintage,
          heldBy: c.investor.isHouse ? 'House account' : 'Client',
          investorRef: c.investor.ref,
          investor: c.investor.legalName,
          commitment: dec(c.amount),
          called: dec(c.calledAmount),
          distributed: dec(c.distributedAmount),
          unfunded: dec(Prisma.Decimal.max(D(0), D(c.amount).sub(D(c.calledAmount)))),
          nav: dec(c.nav),
          currency: c.fund.currency,
          irr: dec(c.irr),
          tvpi: dec(c.tvpi),
          dpi: dec(c.dpi),
          asOf: c.asOf,
        }),
      }),
  };

  return [limitBook, riskContributors, attribution, benchmarks, privateMarkets];
}
