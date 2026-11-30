import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { NAV_CALC_VERSION, NAV_TIMEZONE, P, navCanonicalJson, type CalculateNavInput, type DraftFeePolicyInput, type NavFeePolicyStatus, type NavFeePolicyView, type NavInputsFingerprint, type NavOverrideStatus, type NavOverrideView, type NavPortfolioOption, type NavRestatementView, type NavRunMode, type NavRunStatus, type NavRunStoredStatus, type NavRunSummary, type NavSummary, type NavUnitEventStatus, type NavUnitEventView, type NavUnitsOverview, type NavWorkbench } from '@nexus/shared';
import { Prisma, type NavExceptionSeverity } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, dateOnly, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { navFeePolicyStatuses, navOverrideStatuses, navRunStatuses, navUnitEventStatuses, type NavFeePolicyListQuery, type NavOverrideListQuery, type NavRestatementListQuery, type NavRunListQuery, type NavUnitEventsQuery, type NavWorkbenchQuery } from './nav.dto';

type RunRow = Prisma.NavRunGetPayload<{
  include: { portfolio: { include: { investor: { select: { id: true; legalName: true } } } } };
}>;
type OverrideRow = Prisma.NavPriceOverrideGetPayload<{
  include: { run: { include: { portfolio: true } } };
}>;
type FeePolicyRow = Prisma.NavFeePolicyGetPayload<{
  include: { portfolio: true };
}>;
type UnitEventRow = Prisma.NavUnitEventGetPayload<{
  include: { run: { select: { id: true; ref: true } } };
}>;

type Paged<T> = { data: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } };

@Injectable()
export class NavService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  async portfolios(): Promise<NavPortfolioOption[]> {
    const portfolios = await this.prisma.portfolio.findMany({
      where: { status: 'ACTIVE' },
      include: { investor: { select: { id: true, legalName: true } }, navUnitRegister: true },
      orderBy: [{ ref: 'asc' }],
    });

    const ids = portfolios.map((p) => p.id);
    if (ids.length === 0) return [];

    const [releasedRuns, openRuns, approvedPolicies] = await Promise.all([
      this.prisma.navRun.findMany({
        where: { portfolioId: { in: ids }, status: 'RELEASED' },
        orderBy: [{ portfolioId: 'asc' }, { valuationDate: 'desc' }, { version: 'desc' }],
      }),
      this.prisma.navRun.findMany({
        where: { portfolioId: { in: ids }, status: { in: ['DRAFT', 'IN_REVIEW'] } },
        orderBy: [{ portfolioId: 'asc' }, { valuationDate: 'desc' }, { version: 'desc' }],
      }),
      this.prisma.navFeePolicy.findMany({
        where: { portfolioId: { in: ids }, status: { in: ['APPROVED', 'SUPERSEDED'] } },
        select: { portfolioId: true },
        distinct: ['portfolioId'],
      }),
    ]);
    const openByPortfolio = openRunsByPortfolioMap(openRuns);
    const openCounts = await this.prisma.navException.groupBy({
      by: ['runId', 'severity'],
      where: { runId: { in: openRunsIdsFromPortfolios(ids, openByPortfolio) }, status: 'OPEN' },
      _count: { _all: true },
    });

    const releasedByPortfolio = new Map<string, (typeof releasedRuns)[number]>();
    for (const run of releasedRuns) {
      if (!releasedByPortfolio.has(run.portfolioId)) releasedByPortfolio.set(run.portfolioId, run);
    }

    const openSeverityMap = this.toSeverityMap(openCounts);
    const hasApprovedPolicy = new Set(approvedPolicies.map((p) => p.portfolioId));

    return portfolios.map((portfolio) => {
      const lastOfficial = releasedByPortfolio.get(portfolio.id);
      const openRun = openByPortfolio.get(portfolio.id);
      const counts = openRun ? openSeverityMap.get(openRun.id) : undefined;
      return {
        portfolio: { id: portfolio.id, ref: portfolio.ref, name: portfolio.name, baseCurrency: portfolio.baseCurrency, status: portfolio.status },
        investor: { id: portfolio.investor.id, legalName: portfolio.investor.legalName },
        lastOfficial: lastOfficial
          ? {
              runId: lastOfficial.id,
              ref: lastOfficial.ref,
              valuationDate: toISODate(lastOfficial.valuationDate),
              nav: lastOfficial.nav.toString(),
              navPerUnit: lastOfficial.navPerUnit ? lastOfficial.navPerUnit.toString() : null,
              releasedAt: lastOfficial.releasedAt?.toISOString() ?? lastOfficial.updatedAt.toISOString(),
            }
          : null,
        openRun: openRun
          ? {
              id: openRun.id,
              ref: openRun.ref,
              status: this.deriveStatus(openRun.status, counts?.material ?? 0),
              valuationDate: toISODate(openRun.valuationDate),
            }
          : null,
        unitsOutstanding: portfolio.navUnitRegister?.unitsOutstanding.toString() ?? '0.000000',
        hasApprovedFeePolicy: hasApprovedPolicy.has(portfolio.id),
      };
    });
  }

  async workbench(query: NavWorkbenchQuery): Promise<NavWorkbench> {
    const navPolicy = await this.settings.get('nav.policy');
    const suggestedValuationDate = suggestedNavValuationDate(navPolicy.cutOffTime);
    const valuationDate = query.valuationDate ?? suggestedValuationDate;

    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: query.portfolioId },
      select: { id: true, ref: true, name: true, baseCurrency: true, status: true },
    });
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const [lastOfficial, hasApprovedFeePolicy, latestActivity, nextBizDayAfterOfficial] = await Promise.all([
      this.prisma.navRun.findFirst({
        where: { portfolioId: query.portfolioId, status: 'RELEASED' },
        orderBy: [{ valuationDate: 'desc' }, { version: 'desc' }],
        select: { id: true, ref: true, valuationDate: true, nav: true, navPerUnit: true, releasedAt: true, updatedAt: true },
      }),
      this.prisma.navFeePolicy.findFirst({
        where: { portfolioId: query.portfolioId, status: { in: ['APPROVED', 'SUPERSEDED'] } },
        select: { id: true },
      }),
      this.prisma.investmentTransaction.aggregate({
        where: { portfolioId: query.portfolioId, status: 'COMPLETED' },
        _max: { tradeDate: true },
      }),
      this.prisma.navRun.findFirst({
        where: { portfolioId: query.portfolioId, status: 'RELEASED' },
        orderBy: [{ valuationDate: 'desc' }, { version: 'desc' }],
        select: { valuationDate: true },
      }),
    ]);

    const earliestFromOfficial = nextBizDayAfterOfficial?.valuationDate ? nextBusinessDay(nextBizDayAfterOfficial.valuationDate) : null;
    const earliestFromActivity = latestActivity._max.tradeDate ? toISODate(latestActivity._max.tradeDate) : null;
    const earliestDate = maxIsoDate(earliestFromOfficial, earliestFromActivity);
    const latestDate = suggestedValuationDate;

    let calculateReason: string | null = null;
    if (portfolio.status !== 'ACTIVE') calculateReason = 'Only active portfolios can be valued.';
    else if (!hasApprovedFeePolicy) calculateReason = 'Approve a fee policy before calculating NAV.';
    else if (earliestDate && valuationDate < earliestDate) calculateReason = `Valuation date must be on or after ${earliestDate}.`;
    else if (valuationDate > latestDate) calculateReason = `Valuation date cannot be after ${latestDate}.`;

    return {
      portfolio,
      valuationDate,
      suggestedValuationDate,
      policy: navPolicy,
      run: null,
      lastOfficial: lastOfficial
        ? {
            runId: lastOfficial.id,
            ref: lastOfficial.ref,
            valuationDate: toISODate(lastOfficial.valuationDate),
            nav: lastOfficial.nav.toString(),
            navPerUnit: lastOfficial.navPerUnit?.toString() ?? null,
            releasedAt: lastOfficial.releasedAt?.toISOString() ?? lastOfficial.updatedAt.toISOString(),
          }
        : null,
      calculate: { allowed: !calculateReason, reason: calculateReason, earliestDate, latestDate },
      hasApprovedFeePolicy: !!hasApprovedFeePolicy,
    };
  }

  async unitsOverview(portfolioId: string): Promise<NavUnitsOverview> {
    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: portfolioId },
      include: { navUnitRegister: true },
    });
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const [events, lastRun] = await Promise.all([
      this.prisma.navUnitEvent.findMany({
        where: { portfolioId },
        include: { run: { select: { id: true, ref: true } } },
        orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }],
        take: 20,
      }),
      portfolio.navUnitRegister?.lastRunId ? this.prisma.navRun.findUnique({ where: { id: portfolio.navUnitRegister.lastRunId }, select: { id: true, ref: true } }) : Promise.resolve(null),
    ]);

    const eventViews = await this.toUnitEventViews(events, {
      id: portfolio.id,
      ref: portfolio.ref,
      name: portfolio.name,
      baseCurrency: portfolio.baseCurrency,
      status: portfolio.status,
    });

    return {
      portfolio: {
        id: portfolio.id,
        ref: portfolio.ref,
        name: portfolio.name,
        baseCurrency: portfolio.baseCurrency,
        status: portfolio.status,
      },
      unitsOutstanding: portfolio.navUnitRegister?.unitsOutstanding.toString() ?? '0.000000',
      lastValuationDate: portfolio.navUnitRegister?.lastValuationDate ? toISODate(portfolio.navUnitRegister.lastValuationDate) : null,
      lastNavPerUnit: portfolio.navUnitRegister?.lastNavPerUnit?.toString() ?? null,
      lastRun: lastRun ? { id: lastRun.id, ref: lastRun.ref } : null,
      events: eventViews,
    };
  }

  async unitEvents(query: NavUnitEventsQuery): Promise<Paged<NavUnitEventView>> {
    const statusFilter = this.parseUnitEventStatusFilter(query.status);
    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: query.portfolioId },
      select: { id: true, ref: true, name: true, baseCurrency: true, status: true },
    });
    if (!portfolio) throw new NotFoundException('Portfolio not found');

    const where: Prisma.NavUnitEventWhereInput = {
      portfolioId: query.portfolioId,
      ...(query.runId ? { runId: query.runId } : {}),
      ...(statusFilter ? { status: { in: [...statusFilter] } } : {}),
    };
    const [total, events] = await Promise.all([
      this.prisma.navUnitEvent.count({ where }),
      this.prisma.navUnitEvent.findMany({
        where,
        include: { run: { select: { id: true, ref: true } } },
        orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    const data = await this.toUnitEventViews(events, portfolio);
    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async runs(query: NavRunListQuery): Promise<Paged<NavRunSummary>> {
    const statusFilter = this.parseStatusFilter(query.status);
    if (query.from && query.to && query.to < query.from) {
      throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: { to: 'To date must be on or after from date' } });
    }

    const rows = await this.prisma.navRun.findMany({
      where: {
        ...(query.portfolioId ? { portfolioId: query.portfolioId } : {}),
        ...(query.mode ? { mode: query.mode } : {}),
        ...(query.from || query.to
          ? {
              valuationDate: {
                ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
                ...(query.to ? { lte: new Date(`${query.to}T00:00:00.000Z`) } : {}),
              },
            }
          : {}),
        ...(query.q ? { ref: { contains: query.q, mode: 'insensitive' } } : {}),
      },
      include: { portfolio: { include: { investor: { select: { id: true, legalName: true } } } } },
      orderBy: this.orderBy(query.sort, query.order),
    });

    const summaries = await this.toSummaries(rows);
    const filtered = statusFilter ? summaries.filter((row) => statusFilter.has(row.status)) : summaries;
    const start = (query.page - 1) * query.pageSize;
    const data = filtered.slice(start, start + query.pageSize);

    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total: filtered.length,
        totalPages: Math.max(1, Math.ceil(filtered.length / query.pageSize)),
      },
    };
  }

  async run(id: string): Promise<NavRunSummary> {
    const row = await this.prisma.navRun.findUnique({
      where: { id },
      include: { portfolio: { include: { investor: { select: { id: true, legalName: true } } } } },
    });
    if (!row) throw new NotFoundException('NAV run not found');
    const mapped = await this.toSummaries([row]);
    return mapped[0]!;
  }

  async calculate(ctx: RequestContext, input: CalculateNavInput): Promise<NavRunSummary> {
    const valuationDate = dateOnly(input.valuationDate);
    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: input.portfolioId },
      include: {
        holdings: { include: { security: { select: { id: true, assetClass: true, priceDate: true, priceSource: true } } } },
        navUnitRegister: true,
      },
    });
    if (!portfolio) throw new NotFoundException('Portfolio not found');
    if (portfolio.status !== 'ACTIVE') throw new ConflictException('Only active portfolios can be valued.');

    const navPolicy = await this.settings.get('nav.policy');
    const [priorReleased, feePolicy] = await Promise.all([
      this.prisma.navRun.findFirst({
        where: { portfolioId: portfolio.id, status: 'RELEASED', valuationDate: { lt: valuationDate } },
        orderBy: [{ valuationDate: 'desc' }, { version: 'desc' }],
        select: { id: true, valuationDate: true, nav: true, navPerUnit: true, ref: true },
      }),
      this.prisma.navFeePolicy.findFirst({
        where: { portfolioId: portfolio.id, status: { in: ['APPROVED', 'SUPERSEDED'] }, effectiveFrom: { lte: valuationDate } },
        orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
        select: { id: true, version: true, managementFeePct: true },
      }),
    ]);
    const sameDateLast = await this.prisma.navRun.findFirst({
      where: { portfolioId: portfolio.id, valuationDate },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const version = (sameDateLast?.version ?? 0) + 1;
    const ref = `NAV-${input.valuationDate}.${version}`;

    const nonCash = portfolio.holdings.filter((h) => h.security?.assetClass !== 'CASH');
    const cashHoldings = portfolio.holdings.filter((h) => h.security?.assetClass === 'CASH');
    const securitiesValue = nonCash.reduce((acc, h) => acc.add(h.marketValue), D(0));
    const cashValue = cashHoldings.reduce((acc, h) => acc.add(h.marketValue), D(0));
    const grossAssets = securitiesValue.add(cashValue);
    const accruedFees = D(0);
    const nav = grossAssets.sub(accruedFees);
    const openingUnits = D(portfolio.navUnitRegister?.unitsOutstanding ?? 0);
    const unitsOutstanding = openingUnits;
    const navPerUnit = unitsOutstanding.gt(0) ? nav.div(unitsOutstanding).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP) : null;
    const pricedCount = nonCash.filter((h) => D(h.currentPrice).gt(0)).length;
    const priceCoveragePct = nonCash.length ? D(pricedCount).mul(100).div(nonCash.length).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP) : D(100);

    const flows = await this.flowSummary(portfolio.id, priorReleased?.valuationDate ?? null, valuationDate);
    const netFlows = flows.cashIn.sub(flows.cashOut);
    const previousNav = priorReleased ? D(priorReleased.nav) : null;
    const feesAndAccruals = D(0);
    const marketMovement = nav.sub(previousNav ?? D(0)).sub(netFlows).sub(feesAndAccruals);
    const cutoffAt = cutoffInstant(input.valuationDate, navPolicy.cutOffTime);

    const fingerprint: NavInputsFingerprint = {
      calcVersion: NAV_CALC_VERSION,
      portfolioId: portfolio.id,
      valuationDate: input.valuationDate,
      mode: 'LIVE',
      currency: portfolio.baseCurrency,
      holdings: nonCash
        .map((h) => ({ securityId: h.securityId, quantity: D(h.quantity).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP).toFixed(6), status: h.status }))
        .sort((a, b) => a.securityId.localeCompare(b.securityId)),
      prices: nonCash
        .map((h) => ({
          securityId: h.securityId,
          price: D(h.currentPrice).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP).toFixed(6),
          priceDate: toISODate(h.valuationDate),
          source: h.priceSource ?? h.security?.priceSource ?? null,
          override: null,
        }))
        .sort((a, b) => a.securityId.localeCompare(b.securityId)),
      cash: {
        accountId: null,
        bookCash: cashValue.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
        postedJournals: 0,
        lastPostedAt: null,
      },
      flows: {
        count: flows.count,
        cashIn: flows.cashIn.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
        cashOut: flows.cashOut.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
        fees: flows.fees.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
        lastUpdatedAt: flows.lastUpdatedAt,
      },
      feePolicy: {
        id: feePolicy?.id ?? null,
        version: feePolicy?.version ?? null,
        managementFeePct: feePolicy ? D(feePolicy.managementFeePct).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP).toFixed(4) : null,
      },
      units: {
        registerUnits: openingUnits.toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP).toFixed(6),
        previousRunId: priorReleased?.id ?? null,
      },
      previous: {
        runId: priorReleased?.id ?? null,
        nav: previousNav ? previousNav.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) : null,
        date: priorReleased ? toISODate(priorReleased.valuationDate) : null,
        source: priorReleased ? 'OFFICIAL' : null,
      },
      policy: navPolicy,
    };
    const inputsHash = createHash('sha256').update(navCanonicalJson(fingerprint)).digest('hex');

    const created = await this.prisma.$transaction(async (tx) => {
      const run = await tx.navRun.create({
        data: {
          ref,
          portfolioId: portfolio.id,
          valuationDate,
          version,
          status: 'DRAFT',
          mode: 'LIVE',
          calcVersion: NAV_CALC_VERSION,
          currency: portfolio.baseCurrency,
          cutoffAt,
          securitiesValue: securitiesValue.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          cashValue: cashValue.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          grossAssets: grossAssets.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          accruedFees,
          nav: nav.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          openingUnits: openingUnits.toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP),
          unitsIssued: D(0),
          unitsRedeemed: D(0),
          unitsOutstanding: unitsOutstanding.toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP),
          navPerUnit,
          previousNavPerUnit: priorReleased?.navPerUnit ?? null,
          priceCoveragePct,
          positionCount: nonCash.length,
          openingAccruedFees: D(0),
          periodAccrual: D(0),
          feesPaid: D(0),
          feesSettled: D(0),
          previousNav,
          previousNavDate: priorReleased?.valuationDate ?? null,
          previousNavSource: priorReleased ? 'OFFICIAL' : null,
          previousRunId: priorReleased?.id ?? null,
          marketMovement: marketMovement.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          netFlows: netFlows.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          feesAndAccruals: feesAndAccruals.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          inputs: fingerprint as unknown as Prisma.InputJsonValue,
          inputsHash,
          preparedById: ctx.userId,
        },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'NavRun',
          entityId: run.id,
          action: 'NAV_RUN_CALCULATED',
          after: { ref: run.ref, portfolioId: run.portfolioId, valuationDate: input.valuationDate, version: run.version, nav: run.nav.toString() },
          metadata: { note: input.note ?? null },
        },
        tx,
      );
      return run;
    });

    return this.run(created.id);
  }

  async submit(ctx: RequestContext, id: string, note?: string): Promise<NavRunSummary> {
    const run = await this.requireRun(id);
    if (run.status !== 'DRAFT') throw new ConflictException(`Only a draft run can be submitted (current status: ${run.status}).`);
    const material = await this.countOpenMaterial(id);
    if (material > 0) throw new ConflictException('Resolve all material exceptions before submitting.');
    await this.prisma.$transaction(async (tx) => {
      await tx.navRun.update({ where: { id }, data: { status: 'IN_REVIEW', submittedById: ctx.userId, submittedAt: new Date() } });
      await this.audit.record({ ctx, entityType: 'NavRun', entityId: id, action: 'NAV_RUN_SUBMITTED', before: { status: run.status }, after: { status: 'IN_REVIEW' }, metadata: { note: note ?? null } }, tx);
    });
    return this.run(id);
  }

  async returnToDraft(ctx: RequestContext, id: string, reason: string): Promise<NavRunSummary> {
    const run = await this.requireRun(id);
    if (run.status !== 'IN_REVIEW') throw new ConflictException(`Only an in-review run can be returned (current status: ${run.status}).`);
    await this.prisma.$transaction(async (tx) => {
      await tx.navRun.update({
        where: { id },
        data: { status: 'DRAFT', returnedById: ctx.userId, returnedAt: new Date(), returnNote: reason },
      });
      await this.audit.record({ ctx, entityType: 'NavRun', entityId: id, action: 'NAV_RUN_RETURNED', before: { status: run.status }, after: { status: 'DRAFT' }, metadata: { reason } }, tx);
    });
    return this.run(id);
  }

  async release(ctx: RequestContext, id: string, note?: string): Promise<NavRunSummary> {
    const run = await this.requireRun(id);
    if (run.status !== 'IN_REVIEW') throw new ConflictException(`Only an in-review run can be released (current status: ${run.status}).`);
    if (run.preparedById === ctx.userId || run.submittedById === ctx.userId) {
      throw new ForbiddenException('Independent approval required: the releaser must differ from the preparer and submitter.');
    }
    if (run.cutoffAt > new Date()) {
      throw new ConflictException(`Cut-off not reached (${NAV_TIMEZONE}): run can be released only after ${run.cutoffAt.toISOString()}.`);
    }
    const material = await this.countOpenMaterial(id);
    if (material > 0) throw new ConflictException('Resolve all material exceptions before release.');

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.navRun.updateMany({
        where: { portfolioId: run.portfolioId, valuationDate: run.valuationDate, status: 'RELEASED', id: { not: run.id } },
        data: { status: 'SUPERSEDED', supersededById: run.id, invalidatedReason: 'Superseded by a newer released version', invalidatedAt: now },
      });
      const released = await tx.navRun.update({
        where: { id: run.id },
        data: { status: 'RELEASED', releasedById: ctx.userId, releasedAt: now, releaseNote: note ?? null },
      });

      await tx.navUnitRegister.upsert({
        where: { portfolioId: run.portfolioId },
        create: {
          portfolioId: run.portfolioId,
          unitsOutstanding: released.unitsOutstanding,
          lastRunId: released.id,
          lastValuationDate: released.valuationDate,
          lastNavPerUnit: released.navPerUnit,
        },
        update: {
          unitsOutstanding: released.unitsOutstanding,
          lastRunId: released.id,
          lastValuationDate: released.valuationDate,
          lastNavPerUnit: released.navPerUnit,
        },
      });

      await tx.portfolioValuation.upsert({
        where: { portfolioId_asOf: { portfolioId: run.portfolioId, asOf: run.valuationDate } },
        create: {
          portfolioId: run.portfolioId,
          asOf: run.valuationDate,
          nav: run.nav,
          source: `NAV release ${run.ref}`,
          official: true,
          navRunId: run.id,
          units: run.unitsOutstanding,
          navPerUnit: run.navPerUnit,
        },
        update: {
          nav: run.nav,
          source: `NAV release ${run.ref}`,
          official: true,
          navRunId: run.id,
          units: run.unitsOutstanding,
          navPerUnit: run.navPerUnit,
        },
      });

      if (run.mode === 'CORRECTION' && run.supersedesRunId) {
        const superseded = await tx.navRun.findUnique({
          where: { id: run.supersedesRunId },
          select: { id: true, ref: true, nav: true, navPerUnit: true },
        });
        if (!superseded) throw new NotFoundException(`Superseded NAV run not found for correction ${run.ref}.`);
        await tx.navRestatement.upsert({
          where: { runId: released.id },
          create: {
            ref: `RST-${released.id}`,
            portfolioId: released.portfolioId,
            valuationDate: released.valuationDate,
            runId: released.id,
            supersededRunId: superseded.id,
            oldNav: superseded.nav,
            newNav: released.nav,
            delta: released.nav.sub(superseded.nav),
            oldNavPerUnit: superseded.navPerUnit,
            newNavPerUnit: released.navPerUnit,
            reason: run.correctionReason ?? 'Correction restatement',
            affected: [] as unknown as Prisma.InputJsonValue,
            createdById: run.preparedById,
            createdAt: now,
          },
          update: {
            supersededRunId: superseded.id,
            oldNav: superseded.nav,
            newNav: released.nav,
            delta: released.nav.sub(superseded.nav),
            oldNavPerUnit: superseded.navPerUnit,
            newNavPerUnit: released.navPerUnit,
            reason: run.correctionReason ?? 'Correction restatement',
            createdById: run.preparedById,
          },
        });
      }

      await this.audit.record(
        { ctx, entityType: 'NavRun', entityId: run.id, action: 'NAV_RUN_RELEASED', before: { status: run.status }, after: { status: 'RELEASED', releasedAt: now.toISOString() }, metadata: { note: note ?? null } },
        tx,
      );
    });
    return this.run(id);
  }

  async overrides(query: NavOverrideListQuery): Promise<Paged<NavOverrideView>> {
    const statusFilter = this.parseOverrideStatusFilter(query.status);
    const where: Prisma.NavPriceOverrideWhereInput = {
      ...(query.runId ? { runId: query.runId } : {}),
      ...(query.portfolioId ? { run: { portfolioId: query.portfolioId } } : {}),
      ...(statusFilter ? { status: { in: [...statusFilter] } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.navPriceOverride.count({ where }),
      this.prisma.navPriceOverride.findMany({
        where,
        include: { run: { include: { portfolio: true } } },
        orderBy: [{ requestedAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const data = await this.toOverrideViews(rows, null);
    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async approveOverride(ctx: RequestContext, id: string, note?: string): Promise<NavOverrideView> {
    const override = await this.requireOverride(id);
    if (override.status !== 'PENDING') throw new ConflictException(`Only pending overrides can be approved (current status: ${override.status}).`);
    if (override.requestedById === ctx.userId) throw new ForbiddenException('Independent approval required: the approver must differ from the requester.');
    const decided = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.navPriceOverride.update({
        where: { id },
        data: { status: 'APPROVED', decidedById: ctx.userId, decidedAt: now, decisionNote: note ?? null },
        include: { run: { include: { portfolio: true } } },
      });
      await this.audit.record(
        { ctx, entityType: 'NavPriceOverride', entityId: id, action: 'NAV_OVERRIDE_APPROVED', before: { status: override.status }, after: { status: 'APPROVED' }, metadata: { runId: override.runId, securityId: override.securityId, note: note ?? null } },
        tx,
      );
      return updated;
    });
    const [mapped] = await this.toOverrideViews([decided], ctx.userId);
    if (!mapped) throw new NotFoundException('Override not found');
    return mapped;
  }

  async rejectOverride(ctx: RequestContext, id: string, note: string): Promise<NavOverrideView> {
    const override = await this.requireOverride(id);
    if (override.status !== 'PENDING') throw new ConflictException(`Only pending overrides can be rejected (current status: ${override.status}).`);
    if (override.requestedById === ctx.userId) throw new ForbiddenException('Independent approval required: the approver must differ from the requester.');
    const decided = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.navPriceOverride.update({
        where: { id },
        data: { status: 'REJECTED', decidedById: ctx.userId, decidedAt: now, decisionNote: note },
        include: { run: { include: { portfolio: true } } },
      });
      await this.audit.record(
        { ctx, entityType: 'NavPriceOverride', entityId: id, action: 'NAV_OVERRIDE_REJECTED', before: { status: override.status }, after: { status: 'REJECTED' }, metadata: { runId: override.runId, securityId: override.securityId, note } },
        tx,
      );
      return updated;
    });
    const [mapped] = await this.toOverrideViews([decided], ctx.userId);
    if (!mapped) throw new NotFoundException('Override not found');
    return mapped;
  }

  async feePolicies(ctx: RequestContext, query: NavFeePolicyListQuery): Promise<Paged<NavFeePolicyView>> {
    const statusFilter = this.parseFeePolicyStatusFilter(query.status);
    const where: Prisma.NavFeePolicyWhereInput = {
      ...(query.portfolioId ? { portfolioId: query.portfolioId } : {}),
      ...(statusFilter ? { status: { in: [...statusFilter] } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.navFeePolicy.count({ where }),
      this.prisma.navFeePolicy.findMany({
        where,
        include: { portfolio: true },
        orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const data = await this.toFeePolicyViews(rows, ctx.userId);
    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async approveFeePolicy(ctx: RequestContext, id: string, note?: string): Promise<NavFeePolicyView> {
    const policy = await this.requireFeePolicy(id);
    if (policy.status !== 'DRAFT') throw new ConflictException(`Only draft fee policies can be approved (current status: ${policy.status}).`);
    if (policy.createdById === ctx.userId) throw new ForbiddenException('Independent approval required: the approver must differ from the creator.');
    const updated = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.navFeePolicy.updateMany({
        where: { portfolioId: policy.portfolioId, status: 'APPROVED', id: { not: policy.id } },
        data: { status: 'SUPERSEDED' },
      });
      const current = await tx.navFeePolicy.update({
        where: { id },
        data: { status: 'APPROVED', decidedById: ctx.userId, decidedAt: now, decisionNote: note ?? null },
        include: { portfolio: true },
      });
      await this.audit.record(
        { ctx, entityType: 'NavFeePolicy', entityId: id, action: 'NAV_FEE_POLICY_APPROVED', before: { status: policy.status }, after: { status: 'APPROVED' }, metadata: { portfolioId: policy.portfolioId, note: note ?? null } },
        tx,
      );
      return current;
    });
    const [mapped] = await this.toFeePolicyViews([updated], ctx.userId);
    if (!mapped) throw new NotFoundException('Fee policy not found');
    return mapped;
  }

  async rejectFeePolicy(ctx: RequestContext, id: string, note: string): Promise<NavFeePolicyView> {
    const policy = await this.requireFeePolicy(id);
    if (policy.status !== 'DRAFT') throw new ConflictException(`Only draft fee policies can be rejected (current status: ${policy.status}).`);
    if (policy.createdById === ctx.userId) throw new ForbiddenException('Independent approval required: the approver must differ from the creator.');
    const updated = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const current = await tx.navFeePolicy.update({
        where: { id },
        data: { status: 'REJECTED', decidedById: ctx.userId, decidedAt: now, decisionNote: note },
        include: { portfolio: true },
      });
      await this.audit.record(
        { ctx, entityType: 'NavFeePolicy', entityId: id, action: 'NAV_FEE_POLICY_REJECTED', before: { status: policy.status }, after: { status: 'REJECTED' }, metadata: { portfolioId: policy.portfolioId, note } },
        tx,
      );
      return current;
    });
    const [mapped] = await this.toFeePolicyViews([updated], ctx.userId);
    if (!mapped) throw new NotFoundException('Fee policy not found');
    return mapped;
  }

  async draftFeePolicy(ctx: RequestContext, input: DraftFeePolicyInput): Promise<NavFeePolicyView> {
    const portfolio = await this.prisma.portfolio.findUnique({
      where: { id: input.portfolioId },
      select: { id: true, ref: true, name: true, baseCurrency: true, status: true },
    });
    if (!portfolio) throw new NotFoundException('Portfolio not found');
    const effectiveFrom = dateOnly(input.effectiveFrom);
    const [lastVersion, lastReleased] = await Promise.all([
      this.prisma.navFeePolicy.findFirst({
        where: { portfolioId: input.portfolioId },
        orderBy: { version: 'desc' },
        select: { version: true },
      }),
      this.prisma.navRun.findFirst({
        where: { portfolioId: input.portfolioId, status: 'RELEASED' },
        orderBy: [{ valuationDate: 'desc' }, { version: 'desc' }],
        select: { valuationDate: true },
      }),
    ]);
    if (lastReleased?.valuationDate && effectiveFrom <= lastReleased.valuationDate) {
      throw new ConflictException(`Effective date must be after the last released NAV date (${toISODate(lastReleased.valuationDate)}).`);
    }
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.navFeePolicy.create({
        data: {
          portfolioId: input.portfolioId,
          version: (lastVersion?.version ?? 0) + 1,
          status: 'DRAFT',
          managementFeePct: D(input.managementFeePct).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
          performanceFeePct: D(input.performanceFeePct ?? 0).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
          effectiveFrom,
          source: 'MANUAL',
          note: input.note ?? null,
          createdById: ctx.userId,
        },
        include: { portfolio: true },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'NavFeePolicy',
          entityId: row.id,
          action: 'NAV_FEE_POLICY_DRAFTED',
          after: {
            portfolioId: row.portfolioId,
            version: row.version,
            managementFeePct: row.managementFeePct.toString(),
            performanceFeePct: row.performanceFeePct.toString(),
            effectiveFrom: toISODate(row.effectiveFrom),
          },
          metadata: { note: input.note ?? null },
        },
        tx,
      );
      return row;
    });
    const [mapped] = await this.toFeePolicyViews([created], ctx.userId);
    if (!mapped) throw new NotFoundException('Fee policy not found');
    return mapped;
  }

  async restatements(query: NavRestatementListQuery): Promise<Paged<NavRestatementView>> {
    const where: Prisma.NavRestatementWhereInput = {
      ...(query.portfolioId ? { portfolioId: query.portfolioId } : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.navRestatement.count({ where }),
      this.prisma.navRestatement.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    const portfolioIds = [...new Set(rows.map((row) => row.portfolioId))];
    const runIds = [...new Set(rows.flatMap((row) => [row.runId, row.supersededRunId]))];
    const userIds = [...new Set(rows.map((row) => row.createdById))];
    const [portfolios, runs, users] = await Promise.all([
      portfolioIds.length
        ? this.prisma.portfolio.findMany({
            where: { id: { in: portfolioIds } },
            select: { id: true, ref: true, name: true, baseCurrency: true, status: true },
          })
        : Promise.resolve([]),
      runIds.length ? this.prisma.navRun.findMany({ where: { id: { in: runIds } }, select: { id: true, ref: true } }) : Promise.resolve([]),
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ]);
    const portfolioById = new Map(portfolios.map((row) => [row.id, row]));
    const runById = new Map(runs.map((row) => [row.id, row]));
    const userById = new Map(users.map((row) => [row.id, row.name]));
    const data: NavRestatementView[] = rows.map((row) => {
      const portfolio = portfolioById.get(row.portfolioId);
      const correctionRun = runById.get(row.runId);
      const supersededRun = runById.get(row.supersededRunId);
      if (!portfolio) throw new NotFoundException(`Portfolio not found for restatement ${row.ref}.`);
      if (!correctionRun) throw new NotFoundException(`Correction run not found for restatement ${row.ref}.`);
      if (!supersededRun) throw new NotFoundException(`Superseded run not found for restatement ${row.ref}.`);
      return {
        id: row.id,
        ref: row.ref,
        portfolio: {
          id: portfolio.id,
          ref: portfolio.ref,
          name: portfolio.name,
          baseCurrency: portfolio.baseCurrency,
          status: portfolio.status,
        },
        valuationDate: toISODate(row.valuationDate),
        run: { id: correctionRun.id, ref: correctionRun.ref },
        superseded: { id: supersededRun.id, ref: supersededRun.ref },
        oldNav: row.oldNav.toString(),
        newNav: row.newNav.toString(),
        delta: row.delta.toString(),
        oldNavPerUnit: row.oldNavPerUnit?.toString() ?? null,
        newNavPerUnit: row.newNavPerUnit?.toString() ?? null,
        reason: row.reason,
        affected: this.toRestatementAffected(row.affected),
        createdBy: { id: row.createdById, name: userById.get(row.createdById) ?? null },
        createdAt: row.createdAt.toISOString(),
      };
    });

    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async summary(ctx: RequestContext): Promise<NavSummary> {
    const [portfolios, openRuns, inReview, pendingOverrides, pendingFeePolicies] = await Promise.all([
      this.prisma.portfolio.count({ where: { status: 'ACTIVE' } }),
      this.prisma.navRun.findMany({ where: { status: { in: ['DRAFT', 'IN_REVIEW'] } }, select: { id: true } }),
      this.prisma.navRun.count({ where: { status: 'IN_REVIEW' } }),
      this.prisma.navPriceOverride.count({ where: { status: 'PENDING' } }),
      this.prisma.navFeePolicy.count({ where: { status: 'DRAFT' } }),
    ]);

    const openRunIds = openRuns.map((row) => row.id);
    const materialByRun = openRunIds.length
      ? await this.prisma.navException.groupBy({
          by: ['runId'],
          where: { runId: { in: openRunIds }, status: 'OPEN', severity: 'MATERIAL' },
          _count: { _all: true },
        })
      : [];

    const blockedRuns = materialByRun.length;
    let awaitingMyApproval = 0;
    if (ctx.permissions.includes(P.NAV_APPROVE)) {
      const [runsToRelease, overridesToDecide, policiesToDecide] = await Promise.all([
        this.prisma.navRun.count({
          where: { status: 'IN_REVIEW', preparedById: { not: ctx.userId }, submittedById: { not: ctx.userId } },
        }),
        this.prisma.navPriceOverride.count({ where: { status: 'PENDING', requestedById: { not: ctx.userId } } }),
        this.prisma.navFeePolicy.count({ where: { status: 'DRAFT', createdById: { not: ctx.userId } } }),
      ]);
      awaitingMyApproval = runsToRelease + overridesToDecide + policiesToDecide;
    }

    return {
      portfolios,
      openRuns: openRuns.length,
      blockedRuns,
      inReview,
      pendingOverrides,
      pendingFeePolicies,
      awaitingMyApproval,
    };
  }

  private orderBy(sort: string | undefined, order: 'asc' | 'desc'): Prisma.NavRunOrderByWithRelationInput[] {
    switch (sort) {
      case 'valuationDate':
        return [{ valuationDate: order }, { version: order }];
      case 'version':
        return [{ version: order }, { valuationDate: order }];
      case 'ref':
        return [{ ref: order }];
      case 'status':
        return [{ status: order }, { valuationDate: 'desc' }];
      case 'releasedAt':
        return [{ releasedAt: order }, { valuationDate: 'desc' }];
      case 'createdAt':
      default:
        return [{ createdAt: order }];
    }
  }

  private parseStatusFilter(raw: string | undefined): Set<NavRunStatus> | null {
    if (!raw) return null;
    const values = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (values.length === 0) return null;
    const out = new Set<NavRunStatus>();
    for (const value of values) {
      if (!navRunStatuses.has(value as NavRunStatus)) {
        throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: { status: `Unknown run status: ${value}` } });
      }
      out.add(value as NavRunStatus);
    }
    return out;
  }

  private parseOverrideStatusFilter(raw: string | undefined): Set<NavOverrideStatus> | null {
    if (!raw) return null;
    const values = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (values.length === 0) return null;
    const out = new Set<NavOverrideStatus>();
    for (const value of values) {
      if (!navOverrideStatuses.has(value as NavOverrideStatus)) {
        throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: { status: `Unknown override status: ${value}` } });
      }
      out.add(value as NavOverrideStatus);
    }
    return out;
  }

  private parseFeePolicyStatusFilter(raw: string | undefined): Set<NavFeePolicyStatus> | null {
    if (!raw) return null;
    const values = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (values.length === 0) return null;
    const out = new Set<NavFeePolicyStatus>();
    for (const value of values) {
      if (!navFeePolicyStatuses.has(value as NavFeePolicyStatus)) {
        throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: { status: `Unknown fee policy status: ${value}` } });
      }
      out.add(value as NavFeePolicyStatus);
    }
    return out;
  }

  private parseUnitEventStatusFilter(raw: string | undefined): Set<NavUnitEventStatus> | null {
    if (!raw) return null;
    const values = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (values.length === 0) return null;
    const out = new Set<NavUnitEventStatus>();
    for (const value of values) {
      if (!navUnitEventStatuses.has(value as NavUnitEventStatus)) {
        throw new BadRequestException({ statusCode: 400, message: 'Validation failed', errors: { status: `Unknown unit event status: ${value}` } });
      }
      out.add(value as NavUnitEventStatus);
    }
    return out;
  }

  private toRestatementAffected(input: Prisma.JsonValue): NavRestatementView['affected'] {
    if (!Array.isArray(input)) return [];
    return input.flatMap((row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return [];
      const record = row as Record<string, unknown>;
      const kind = record.kind;
      const id = record.id;
      const label = record.label;
      if (
        (kind !== 'STATEMENT' && kind !== 'REPORT' && kind !== 'PERFORMANCE_LOCK' && kind !== 'OTHER') ||
        typeof id !== 'string' ||
        typeof label !== 'string'
      ) {
        return [];
      }
      return [{ kind, id, label }];
    });
  }

  private async requireOverride(id: string) {
    const row = await this.prisma.navPriceOverride.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('NAV override not found');
    return row;
  }

  private async requireFeePolicy(id: string) {
    const row = await this.prisma.navFeePolicy.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('NAV fee policy not found');
    return row;
  }

  private async toOverrideViews(rows: OverrideRow[], actorUserId: string | null): Promise<NavOverrideView[]> {
    if (rows.length === 0) return [];
    const securityIds = [...new Set(rows.map((r) => r.securityId))];
    const userIds = [...new Set(rows.flatMap((r) => [r.requestedById, r.decidedById].filter((x): x is string => !!x)))];
    const [securities, users] = await Promise.all([
      this.prisma.security.findMany({ where: { id: { in: securityIds } }, select: { id: true, ticker: true, name: true, currency: true } }),
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
    ]);
    const securityMap = new Map(securities.map((s) => [s.id, s]));
    const userMap = new Map(users.map((u) => [u.id, u.name]));

    return rows.map((row) => {
      const security = securityMap.get(row.securityId);
      if (!security) {
        throw new NotFoundException(`Security ${row.securityId} not found`);
      }
      const quantity = this.snapshotPositionQuantity(row.run.inputs, row.securityId);
      const valueImpact =
        row.originalPrice !== null && quantity
          ? D(quantity)
              .mul(D(row.overridePrice).sub(D(row.originalPrice)))
              .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
              .toString()
          : null;
      const canDecide = row.status === 'PENDING' && actorUserId !== null && row.requestedById !== actorUserId;
      return {
        id: row.id,
        run: { id: row.runId, ref: row.run.ref },
        portfolio: { id: row.run.portfolio.id, ref: row.run.portfolio.ref, name: row.run.portfolio.name, baseCurrency: row.run.portfolio.baseCurrency, status: row.run.portfolio.status },
        security: { id: security.id, ticker: security.ticker, name: security.name, currency: security.currency },
        originalPrice: row.originalPrice?.toString() ?? null,
        originalPriceDate: row.originalPriceDate ? toISODate(row.originalPriceDate) : null,
        originalSource: row.originalSource,
        overridePrice: row.overridePrice.toString(),
        currency: row.currency,
        reason: row.reason,
        evidenceRef: row.evidenceRef,
        status: row.status as NavOverrideStatus,
        requestedBy: { id: row.requestedById, name: userMap.get(row.requestedById) ?? null },
        requestedAt: row.requestedAt.toISOString(),
        decidedBy: row.decidedById ? { id: row.decidedById, name: userMap.get(row.decidedById) ?? null } : null,
        decidedAt: row.decidedAt?.toISOString() ?? null,
        decisionNote: row.decisionNote,
        valueImpact,
        carriedFromId: row.carriedFromId,
        actions: { approve: canDecide, reject: canDecide },
      };
    });
  }

  private async toFeePolicyViews(rows: FeePolicyRow[], actorUserId: string | null): Promise<NavFeePolicyView[]> {
    if (rows.length === 0) return [];
    const portfolioIds = [...new Set(rows.map((r) => r.portfolioId))];
    const userIds = [...new Set(rows.flatMap((r) => [r.createdById, r.decidedById].filter((x): x is string => !!x)))];
    const today = toISODate(catNowParts().day);
    const [users, inForceRows] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
      this.prisma.navFeePolicy.findMany({
        where: { portfolioId: { in: portfolioIds }, status: { in: ['APPROVED', 'SUPERSEDED'] }, effectiveFrom: { lte: dateOnly(today) } },
        select: { id: true, portfolioId: true },
        orderBy: [{ portfolioId: 'asc' }, { effectiveFrom: 'desc' }, { version: 'desc' }],
      }),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u.name]));
    const inForceByPortfolio = new Map<string, string>();
    for (const row of inForceRows) {
      if (!inForceByPortfolio.has(row.portfolioId)) inForceByPortfolio.set(row.portfolioId, row.id);
    }

    return rows.map((row) => {
      const canDecide = row.status === 'DRAFT' && actorUserId !== null && row.createdById !== actorUserId;
      return {
        id: row.id,
        portfolio: { id: row.portfolio.id, ref: row.portfolio.ref, name: row.portfolio.name, baseCurrency: row.portfolio.baseCurrency, status: row.portfolio.status },
        version: row.version,
        status: row.status as NavFeePolicyStatus,
        managementFeePct: row.managementFeePct.toString(),
        performanceFeePct: row.performanceFeePct.toString(),
        performanceFeeAccrued: false,
        basis: 'PRIOR_NAV',
        dayCount: 'ACT_365',
        effectiveFrom: toISODate(row.effectiveFrom),
        source: row.source as NavFeePolicyView['source'],
        note: row.note,
        createdBy: { id: row.createdById, name: userMap.get(row.createdById) ?? null },
        createdAt: row.createdAt.toISOString(),
        decidedBy: row.decidedById ? { id: row.decidedById, name: userMap.get(row.decidedById) ?? null } : null,
        decidedAt: row.decidedAt?.toISOString() ?? null,
        decisionNote: row.decisionNote,
        inForce: inForceByPortfolio.get(row.portfolioId) === row.id,
        actions: { approve: canDecide, reject: canDecide },
      };
    });
  }

  private snapshotPositionQuantity(inputs: Prisma.JsonValue, securityId: string): string | null {
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return null;
    const root = inputs as Record<string, unknown>;
    const positions = root.positions;
    if (!Array.isArray(positions)) return null;
    const row = positions.find((p) => p && typeof p === 'object' && (p as Record<string, unknown>).securityId === securityId) as Record<string, unknown> | undefined;
    const quantity = row?.quantity;
    return typeof quantity === 'string' ? quantity : null;
  }

  private async toUnitEventViews(
    rows: UnitEventRow[],
    portfolio: { id: string; ref: string; name: string; baseCurrency: string; status: string },
  ): Promise<NavUnitEventView[]> {
    if (rows.length === 0) return [];
    const txIds = rows.map((row) => row.transactionId).filter((id): id is string => !!id);
    const txs = txIds.length ? await this.prisma.investmentTransaction.findMany({ where: { id: { in: txIds } }, select: { id: true, ref: true } }) : [];
    const txById = new Map(txs.map((row) => [row.id, row.ref]));
    return rows.map((row) => ({
      id: row.id,
      portfolio: { id: portfolio.id, ref: portfolio.ref, name: portfolio.name, baseCurrency: portfolio.baseCurrency, status: portfolio.status },
      run: { id: row.run.id, ref: row.run.ref },
      kind: row.kind,
      status: row.status,
      valueDate: toISODate(row.valueDate),
      units: row.units.toString(),
      amount: row.amount.toString(),
      navPerUnit: row.navPerUnit.toString(),
      transaction: row.transactionId ? { id: row.transactionId, ref: txById.get(row.transactionId) ?? row.transactionId } : null,
      appliedAt: row.appliedAt?.toISOString() ?? null,
    }));
  }

  private async toSummaries(rows: RunRow[]): Promise<NavRunSummary[]> {
    if (rows.length === 0) return [];

    const runIds = rows.map((r) => r.id);
    const userIds = new Set<string>();
    const relatedRunIds = new Set<string>();
    for (const row of rows) {
      userIds.add(row.preparedById);
      if (row.submittedById) userIds.add(row.submittedById);
      if (row.releasedById) userIds.add(row.releasedById);
      if (row.supersedesRunId) relatedRunIds.add(row.supersedesRunId);
      if (row.supersededById) relatedRunIds.add(row.supersededById);
      if (row.previousRunId) relatedRunIds.add(row.previousRunId);
    }

    const [users, exceptionCounts, relatedRuns] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } }),
      this.prisma.navException.groupBy({
        by: ['runId', 'severity'],
        where: { runId: { in: runIds }, status: 'OPEN', severity: { in: ['MATERIAL', 'WARN'] } },
        _count: { _all: true },
      }),
      relatedRunIds.size
        ? this.prisma.navRun.findMany({ where: { id: { in: [...relatedRunIds] } }, select: { id: true, ref: true } })
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u.name]));
    const severityMap = this.toSeverityMap(exceptionCounts);
    const runRefMap = new Map(relatedRuns.map((r) => [r.id, r.ref]));

    return rows.map((row) => {
      const counts = severityMap.get(row.id) ?? { material: 0, warn: 0 };
      const status = this.deriveStatus(row.status, counts.material);
      return {
        id: row.id,
        ref: row.ref,
        portfolio: { id: row.portfolio.id, ref: row.portfolio.ref, name: row.portfolio.name, baseCurrency: row.portfolio.baseCurrency, status: row.portfolio.status },
        valuationDate: toISODate(row.valuationDate),
        version: row.version,
        status,
        storedStatus: row.status,
        mode: row.mode as NavRunMode,
        currency: row.currency,
        nav: row.nav.toString(),
        grossAssets: row.grossAssets.toString(),
        accruedFees: row.accruedFees.toString(),
        unitsOutstanding: row.unitsOutstanding.toString(),
        navPerUnit: row.navPerUnit?.toString() ?? null,
        priceCoveragePct: row.priceCoveragePct.toString(),
        openMaterialExceptions: counts.material,
        openWarnExceptions: counts.warn,
        preparedBy: { id: row.preparedById, name: userMap.get(row.preparedById) ?? null },
        preparedAt: row.preparedAt.toISOString(),
        submittedBy: row.submittedById ? { id: row.submittedById, name: userMap.get(row.submittedById) ?? null } : null,
        releasedBy: row.releasedById ? { id: row.releasedById, name: userMap.get(row.releasedById) ?? null } : null,
        releasedAt: row.releasedAt?.toISOString() ?? null,
        supersedes: row.supersedesRunId ? { id: row.supersedesRunId, ref: runRefMap.get(row.supersedesRunId) ?? row.supersedesRunId } : null,
        supersededBy: row.supersededById ? { id: row.supersededById, ref: runRefMap.get(row.supersededById) ?? row.supersededById } : null,
        correctionReason: row.correctionReason,
        invalidatedReason: row.invalidatedReason,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  private toSeverityMap(rows: Array<{ runId: string; severity: NavExceptionSeverity; _count: { _all: number } }>): Map<string, { material: number; warn: number }> {
    const map = new Map<string, { material: number; warn: number }>();
    for (const row of rows) {
      const curr = map.get(row.runId) ?? { material: 0, warn: 0 };
      if (row.severity === 'MATERIAL') curr.material += row._count._all;
      if (row.severity === 'WARN') curr.warn += row._count._all;
      map.set(row.runId, curr);
    }
    return map;
  }

  private deriveStatus(stored: NavRunStoredStatus, openMaterialExceptions: number): NavRunStatus {
    if ((stored === 'DRAFT' || stored === 'IN_REVIEW') && openMaterialExceptions > 0) return 'BLOCKED';
    return stored;
  }

  private async requireRun(id: string) {
    const row = await this.prisma.navRun.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('NAV run not found');
    return row;
  }

  private async countOpenMaterial(runId: string): Promise<number> {
    return this.prisma.navException.count({ where: { runId, status: 'OPEN', severity: 'MATERIAL' } });
  }

  private async flowSummary(portfolioId: string, fromDate: Date | null, toDate: Date): Promise<{ count: number; cashIn: Prisma.Decimal; cashOut: Prisma.Decimal; fees: Prisma.Decimal; lastUpdatedAt: string | null }> {
    const txs = await this.prisma.investmentTransaction.findMany({
      where: {
        portfolioId,
        status: 'COMPLETED',
        type: { in: ['CASH_IN', 'CASH_OUT', 'FEE'] },
        tradeDate: { ...(fromDate ? { gt: fromDate } : {}), lte: toDate },
      },
      select: { type: true, amount: true, updatedAt: true },
    });
    let cashIn = D(0);
    let cashOut = D(0);
    let fees = D(0);
    let lastUpdatedAt: Date | null = null;
    for (const tx of txs) {
      if (tx.type === 'CASH_IN') cashIn = cashIn.add(tx.amount);
      if (tx.type === 'CASH_OUT') cashOut = cashOut.add(tx.amount);
      if (tx.type === 'FEE') fees = fees.add(tx.amount);
      if (!lastUpdatedAt || tx.updatedAt > lastUpdatedAt) lastUpdatedAt = tx.updatedAt;
    }
    return { count: txs.length, cashIn, cashOut, fees, lastUpdatedAt: lastUpdatedAt?.toISOString() ?? null };
  }
}

function openRunsByPortfolioMap<T extends { portfolioId: string; id: string }>(runs: T[]) {
  const out = new Map<string, T>();
  for (const run of runs) {
    if (!out.has(run.portfolioId)) out.set(run.portfolioId, run);
  }
  return out;
}

function openRunsIdsFromPortfolios(ids: string[], byPortfolio: Map<string, { id: string }>): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const run = byPortfolio.get(id);
    if (run) out.push(run.id);
  }
  return out;
}

function maxIsoDate(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

function nextBusinessDay(fromDate: Date): string {
  const d = new Date(fromDate);
  d.setUTCDate(d.getUTCDate() + 1);
  while (isWeekend(d)) d.setUTCDate(d.getUTCDate() + 1);
  return toISODate(d);
}

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

function catNowParts(now: Date = new Date()): { day: Date; hour: number; minute: number } {
  const CAT_OFFSET_MS = 2 * 60 * 60 * 1000;
  const shifted = new Date(now.getTime() + CAT_OFFSET_MS);
  return {
    day: new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate())),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function suggestedNavValuationDate(cutOffTime: string): string {
  const [cutOffHour, cutOffMinute] = cutOffTime.split(':').map((x) => Number(x));
  const cat = catNowParts();
  let day = cat.day;
  const beforeCutoff = cat.hour < (cutOffHour ?? 0) || (cat.hour === (cutOffHour ?? 0) && cat.minute < (cutOffMinute ?? 0));
  if (beforeCutoff) day = new Date(day.getTime() - 24 * 60 * 60 * 1000);
  while (isWeekend(day)) day = new Date(day.getTime() - 24 * 60 * 60 * 1000);
  return toISODate(day);
}

function cutoffInstant(valuationDate: string, cutOffTime: string): Date {
  const [year, month, day] = valuationDate.split('-').map((x) => Number(x));
  const [hour, minute] = cutOffTime.split(':').map((x) => Number(x));
  return new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1, (hour ?? 0) - 2, minute ?? 0, 0, 0));
}
