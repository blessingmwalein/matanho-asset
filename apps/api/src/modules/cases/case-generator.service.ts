import { Injectable, Logger } from '@nestjs/common';
import { Prisma, type CaseSeverity, type CaseStatus, type CaseType } from '@prisma/client';
import { LIMIT_ACTION_LABELS, LIMIT_METRIC_DIRECTION, LIMIT_METRIC_LABELS, titleCase } from '@nexus/shared';
import { randomUUID } from 'node:crypto';
import type { RequestContext } from '../../common/auth/request-context';
import { toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LimitEngine } from '../limits/limit-engine.service';
import { NotificationsService } from '../notifications/notifications.service';

const THROTTLE_MS = 60_000;
export const OPEN_CASE: CaseStatus[] = ['OPEN', 'IN_REVIEW', 'ESCALATED'];
const CLEARED = /^Condition cleared on \d{4}-\d{2}-\d{2}\.?$/;

interface CaseSpec {
  key: string;
  type: CaseType;
  severity: CaseSeverity;
  subject: string;
  detail: string;
  dueAt: Date | null;
  entityType: string;
  entityId: string;
}
interface ExistingCase {
  id: string;
  ref: string;
  sourceKey: string | null;
  status: CaseStatus;
  resolution: string | null;
}
export interface CaseSyncResult {
  created: number;
  reopened: number;
  closed: number;
  at: string;
  /** false when the limit book could not be evaluated: limit cases were left untouched */
  limitsEvaluated: boolean;
}
type Actor = Pick<RequestContext, 'userId' | 'email' | 'roleKey' | 'orgId' | 'ip'> | null | undefined;

const SEVERITY_OF_ACTION = { BLOCK: 'CRITICAL', APPROVAL: 'HIGH', WARN: 'MEDIUM' } as const;
const fmt = (n: number, unit: string) => (unit === '%' ? `${n.toFixed(2)}%` : `${n.toFixed(2)}×`);

/**
 * Compliance cases opened automatically from two live conditions: a limit breach (one case per limit and portfolio, or "book" for
 * firm-wide limits) and an overdue KYC review. Idempotent by `sourceKey`: a case opens once, closes itself ("Condition cleared on
 * <date>") when the condition clears, and reopens if the same condition comes back. A case that a person closed is never reopened
 * and never duplicated.
 */
@Injectable()
export class CaseGenerator {
  private readonly log = new Logger('ComplianceCases');
  private lastRun = 0;
  private running: Promise<CaseSyncResult> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: LimitEngine,
    private readonly notifications: NotificationsService,
  ) {}

  /** Lazy entry point for GET routes: at most once a minute per process, never throws. */
  async syncThrottled(): Promise<void> {
    if (Date.now() - this.lastRun < THROTTLE_MS) return;
    try {
      await this.sync();
    } catch (e) {
      this.log.warn(`Case sync failed: ${(e as Error).message}`);
    }
  }

  sync(ctx?: Actor): Promise<CaseSyncResult> {
    if (this.running) return this.running;
    this.lastRun = Date.now();
    this.running = this.run(ctx).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async conditions(): Promise<{ specs: CaseSpec[]; limitsEvaluated: boolean }> {
    const today = todayUtc();
    const [evaluation, kyc] = await Promise.all([
      this.engine.evaluate().catch((e: Error) => {
        this.log.warn(`Limit evaluation failed, limit cases left as they are: ${e.message}`);
        return null;
      }),
      this.prisma.investor.findMany({
        where: { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: 'EXPIRED' }, { kycNextReviewAt: { lt: today } }] },
        orderBy: { kycNextReviewAt: 'asc' },
        take: 200,
        select: { id: true, ref: true, legalName: true, kycStatus: true, kycNextReviewAt: true },
      }),
    ]);
    const specs: CaseSpec[] = [];
    for (const r of evaluation?.rows ?? []) {
      if (r.state !== 'breach') continue;
      const limit = LIMIT_METRIC_DIRECTION[r.metric] === 'MAX' ? 'maximum' : 'minimum';
      specs.push({
        key: `limit:${r.limitId}:${r.portfolioId ?? 'book'}`,
        type: 'LIMIT_BREACH',
        severity: SEVERITY_OF_ACTION[r.action],
        subject: `Limit breach: ${r.name}${r.portfolioName ? ` · ${r.portfolioName}` : ' · firm-wide'}`,
        detail: `${LIMIT_METRIC_LABELS[r.metric]}: ${fmt(r.current, r.unit)} against a ${fmt(r.threshold, r.unit)} ${limit} (${r.ref}, action: ${LIMIT_ACTION_LABELS[r.action]}).${r.driver ? ` Driver: ${r.driver}.` : ''} Measured on ${evaluation?.asOf ?? toISODate(today)}.`,
        dueAt: null,
        entityType: 'LimitDefinition',
        entityId: r.limitId,
      });
    }
    for (const k of kyc) {
      const expired = k.kycStatus === 'EXPIRED';
      const days = k.kycNextReviewAt ? Math.round((today.getTime() - k.kycNextReviewAt.getTime()) / 86_400_000) : null;
      specs.push({
        key: `kyc:${k.id}`,
        type: 'KYC_EXPIRY',
        severity: expired || (days !== null && days > 30) ? 'HIGH' : 'MEDIUM',
        subject: `KYC review overdue: ${k.legalName} (${k.ref})`,
        detail: `KYC status ${titleCase(k.kycStatus).toLowerCase()}${k.kycNextReviewAt ? `; the review was due on ${toISODate(k.kycNextReviewAt)}${days !== null && days > 0 ? ` (${days} day${days === 1 ? '' : 's'} ago)` : ''}` : ''}.`,
        dueAt: k.kycNextReviewAt,
        entityType: 'Investor',
        entityId: k.id,
      });
    }
    return { specs, limitsEvaluated: evaluation !== null };
  }

  private async run(ctx?: Actor): Promise<CaseSyncResult> {
    const [{ specs, limitsEvaluated }, existing] = await Promise.all([
      this.conditions(),
      this.prisma.complianceCase.findMany({ where: { sourceKey: { not: null } }, select: { id: true, ref: true, sourceKey: true, status: true, resolution: true } }),
    ]);
    const today = toISODate(todayUtc());
    const byKey = new Map(existing.map((e) => [e.sourceKey as string, e]));
    const desired = new Set(specs.map((s) => s.key));
    const fresh = specs.filter((s) => !byKey.has(s.key));
    const reopen = specs.filter((s) => {
      const e = byKey.get(s.key);
      return !!e && e.status === 'CLOSED' && !!e.resolution && CLEARED.test(e.resolution);
    });
    // a limit case is only closed when the limit book was evaluated; a failed evaluation must not clear anything
    const toClose = existing.filter((e) => OPEN_CASE.includes(e.status) && !desired.has(e.sourceKey as string) && ((e.sourceKey as string).startsWith('kyc:') || ((e.sourceKey as string).startsWith('limit:') && limitsEvaluated)));
    if (!fresh.length && !reopen.length && !toClose.length) return { created: 0, reopened: 0, closed: 0, at: new Date().toISOString(), limitsEvaluated };

    const audit = (id: string, action: string, before: unknown, after: unknown, key: string): Prisma.AuditEventCreateManyInput => ({
      actorId: ctx?.userId ?? null,
      actorEmail: ctx?.email ?? null,
      actorRole: ctx?.roleKey ?? 'SYSTEM',
      orgId: ctx?.orgId ?? null,
      entityType: 'ComplianceCase',
      entityId: id,
      action,
      before: before === null ? Prisma.JsonNull : (JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue),
      after: JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue,
      metadata: { generated: true, sourceKey: key } as Prisma.InputJsonValue,
      ip: ctx?.ip ?? null,
    });

    const opened: Array<{ ref: string; spec: CaseSpec }> = [];
    await this.prisma.$transaction(
      async (tx) => {
        const audits: Prisma.AuditEventCreateManyInput[] = [];
        if (fresh.length) {
          const counter = await tx.counter.upsert({ where: { key: 'CASE' }, create: { key: 'CASE', value: fresh.length }, update: { value: { increment: fresh.length } } });
          const first = counter.value - fresh.length + 1;
          const rows = fresh.map((s, i) => ({ id: randomUUID(), ref: `CASE-${String(first + i).padStart(4, '0')}`, s }));
          await tx.complianceCase.createMany({
            data: rows.map(({ id, ref, s }) => ({ id, ref, type: s.type, severity: s.severity, status: 'OPEN' as const, subject: s.subject, detail: s.detail, dueAt: s.dueAt, sourceKey: s.key, entityType: s.entityType, entityId: s.entityId, createdById: ctx?.userId ?? null })),
            skipDuplicates: true,
          });
          for (const { id, ref, s } of rows) {
            audits.push(audit(id, 'CASE_AUTO_OPENED', null, { ref, type: s.type, severity: s.severity, subject: s.subject, status: 'OPEN' }, s.key));
            opened.push({ ref, spec: s });
          }
        }
        for (const s of reopen) {
          const e = byKey.get(s.key)!;
          await tx.complianceCase.update({ where: { id: e.id }, data: { status: 'OPEN', resolution: null, closedAt: null, closedById: null, severity: s.severity, subject: s.subject, detail: s.detail, dueAt: s.dueAt } });
          audits.push(audit(e.id, 'CASE_REOPENED', { status: 'CLOSED', resolution: e.resolution }, { status: 'OPEN', reason: 'Condition returned' }, s.key));
          opened.push({ ref: e.ref, spec: s });
        }
        if (toClose.length) {
          const note = `Condition cleared on ${today}`;
          await tx.$executeRaw`UPDATE "ComplianceCase" SET "status" = 'CLOSED'::"CaseStatus", "resolution" = ${note}, "closedAt" = NOW(), "updatedAt" = NOW()
            WHERE "id" IN (${Prisma.join(toClose.map((e) => e.id))}) AND "status" <> 'CLOSED'::"CaseStatus"`;
          for (const e of toClose) audits.push(audit(e.id, 'CASE_AUTO_CLOSED', { status: e.status }, { status: 'CLOSED', resolution: note }, e.sourceKey as string));
        }
        if (audits.length) await tx.auditEvent.createMany({ data: audits });
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    this.log.log(`Cases synced: +${fresh.length} opened, ${reopen.length} reopened, ${toClose.length} cleared`);
    // a heads-up for the team about serious new cases (best effort: never fails the sync)
    for (const o of opened.filter((x) => x.spec.severity === 'CRITICAL' || x.spec.severity === 'HIGH').slice(0, 5)) {
      await this.notifications
        .notifyStaff({ type: 'COMPLIANCE_CASE', title: `${o.ref}: ${o.spec.subject}`, body: o.spec.detail.slice(0, 240), link: '/internal/risk?tab=cases', entityType: 'ComplianceCase' })
        .catch(() => null);
    }
    return { created: fresh.length, reopened: reopen.length, closed: toClose.length, at: new Date().toISOString(), limitsEvaluated };
  }
}
