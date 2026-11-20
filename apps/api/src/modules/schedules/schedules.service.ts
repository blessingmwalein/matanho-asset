import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type ReportRun, type ReportSchedule } from '@prisma/client';
import { SCHEDULE_FREQUENCY_LABELS, type ReportScheduleInput, type UpdateReportScheduleInput } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DocumentsService } from '../documents/documents.service';
import { NotificationsService } from '../notifications/notifications.service';
import { REPORT_BY_TYPE, REPORT_DEFINITIONS, type ReportParams, type ReportResult } from '../reports/report-definitions';
import { toCsv } from '../reports/report-output';
import { StatementsService } from '../reports/statements.service';
import { cadenceLabel, computeNextRun, reportingPeriod } from './schedule-calc';

export const STATEMENT_KIND = 'investor-statement';
const IN_PROGRESS = 'Run in progress';
const STALE_AFTER_MS = 15 * 60_000;
const SYSTEM_USER_ID = 'system:scheduler';

type Merged = Pick<ReportSchedule, 'name' | 'kind' | 'frequency' | 'dayOfWeek' | 'dayOfMonth' | 'portfolioId' | 'investorId' | 'isActive'>;
type Outcome = { status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED'; documentId: string | null; message: string };

/**
 * Report schedules. A schedule produces its report through the existing reports services as a DRAFT document: statements and
 * CSV reports still need independent approval before anything is published, and nothing is emailed (delivery is not built).
 * `ReportRun` is unique per schedule and run date, and a run is claimed (compare-and-set on `nextRunAt` plus the unique row)
 * before any work starts, so two instances or a restart can never produce the same run twice.
 */
@Injectable()
export class SchedulesService {
  private readonly log = new Logger('Schedules');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly docs: DocumentsService,
    private readonly statements: StatementsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── catalogue ─────────────────────────────────────────────────────────────
  kinds() {
    return {
      data: [
        {
          kind: STATEMENT_KIND,
          title: 'Investor statement',
          description: 'One statement per run for the chosen portfolio, covering the period that just ended. Created as a draft document that needs independent approval before it is published to the investor.',
          needsPortfolio: true,
          params: ['portfolioId'] as string[],
        },
        ...REPORT_DEFINITIONS.map((d) => ({ kind: d.type, title: d.title, description: `${d.description} Saved as a CSV draft document for internal review.`, needsPortfolio: false, params: (d.params ?? []) as string[] })),
      ],
    };
  }

  // ── views ─────────────────────────────────────────────────────────────────
  private async view(rows: ReportSchedule[]) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [portfolios, investors, users, runs] = await Promise.all([
      this.prisma.portfolio.findMany({ where: { id: { in: rows.map((r) => r.portfolioId).filter((x): x is string => !!x) } }, select: { id: true, ref: true, name: true, investor: { select: { id: true, legalName: true } } } }),
      this.prisma.investor.findMany({ where: { id: { in: rows.map((r) => r.investorId).filter((x): x is string => !!x) } }, select: { id: true, legalName: true } }),
      this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      this.prisma.reportRun.findMany({ where: { scheduleId: { in: ids } }, orderBy: { runDate: 'desc' }, take: Math.max(20, ids.length * 3) }),
    ]);
    const docs = await this.documentsById(runs.map((r) => r.documentId));
    const lastRun = new Map<string, ReportRun>();
    for (const r of runs) if (!lastRun.has(r.scheduleId)) lastRun.set(r.scheduleId, r);
    const kind = new Map(this.kinds().data.map((k) => [k.kind, k.title]));
    return rows.map((s) => {
      const pf = portfolios.find((p) => p.id === s.portfolioId);
      const inv = investors.find((i) => i.id === s.investorId);
      const run = lastRun.get(s.id);
      return {
        id: s.id,
        name: s.name,
        kind: s.kind,
        kindLabel: kind.get(s.kind) ?? s.kind,
        frequency: s.frequency,
        frequencyLabel: SCHEDULE_FREQUENCY_LABELS[s.frequency],
        dayOfWeek: s.dayOfWeek,
        dayOfMonth: s.dayOfMonth,
        cadence: cadenceLabel(s),
        portfolioId: s.portfolioId,
        portfolioName: pf ? `${pf.name} (${pf.ref})` : null,
        investorId: s.investorId,
        investorName: inv?.legalName ?? pf?.investor.legalName ?? null,
        isActive: s.isActive,
        nextRunAt: s.nextRunAt,
        lastRunAt: s.lastRunAt,
        createdBy: s.createdById ? (users.find((u) => u.id === s.createdById)?.name ?? null) : null,
        createdAt: s.createdAt,
        lastRun: run ? { id: run.id, runDate: run.runDate, status: run.status, message: run.message, documentId: run.documentId, documentRef: run.documentId ? (docs.get(run.documentId)?.ref ?? null) : null } : null,
      };
    });
  }

  private async documentsById(ids: Array<string | null>) {
    const wanted = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!wanted.length) return new Map<string, { id: string; ref: string; title: string; status: string }>();
    const docs = await this.prisma.document.findMany({ where: { id: { in: wanted } }, select: { id: true, ref: true, title: true, status: true } });
    return new Map(docs.map((d) => [d.id, d]));
  }

  private async load(id: string) {
    const s = await this.prisma.reportSchedule.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Schedule not found');
    return s;
  }

  async list() {
    const rows = await this.prisma.reportSchedule.findMany({ orderBy: [{ isActive: 'desc' }, { nextRunAt: 'asc' }, { createdAt: 'desc' }] });
    return { data: await this.view(rows) };
  }

  async runs(id: string) {
    await this.load(id);
    const runs = await this.prisma.reportRun.findMany({ where: { scheduleId: id }, orderBy: { runDate: 'desc' }, take: 50 });
    const docs = await this.documentsById(runs.map((r) => r.documentId));
    return {
      data: runs.map((r) => {
        const d = r.documentId ? docs.get(r.documentId) : undefined;
        return { id: r.id, runDate: r.runDate, status: r.status, message: r.message, documentId: r.documentId, documentRef: d?.ref ?? null, documentTitle: d?.title ?? null, documentStatus: d?.status ?? null, createdAt: r.createdAt };
      }),
    };
  }

  // ── validation ────────────────────────────────────────────────────────────
  private async validate(m: Merged) {
    if (m.kind !== STATEMENT_KIND && !REPORT_BY_TYPE.has(m.kind)) throw new UnprocessableEntityException(`Unknown report "${m.kind}".`);
    if (m.frequency === 'WEEKLY' && (m.dayOfWeek === null || m.dayOfWeek === undefined)) throw new UnprocessableEntityException('Select the day of the week.');
    if (m.frequency !== 'WEEKLY' && (m.dayOfMonth === null || m.dayOfMonth === undefined)) throw new UnprocessableEntityException('Select the day of the month (1-28).');
    if (m.kind === STATEMENT_KIND && !m.portfolioId) throw new UnprocessableEntityException('Choose the portfolio for a statement schedule.');
    const def = REPORT_BY_TYPE.get(m.kind);
    if (def && m.portfolioId && !def.params?.includes('portfolioId')) throw new UnprocessableEntityException(`"${def.title}" cannot be limited to a portfolio.`);
    if (def && m.investorId && !def.params?.includes('investorId')) throw new UnprocessableEntityException(`"${def.title}" cannot be limited to an investor.`);
    let investorId = m.investorId;
    if (m.portfolioId) {
      const pf = await this.prisma.portfolio.findUnique({ where: { id: m.portfolioId }, select: { investorId: true, investor: { select: { isHouse: true } } } });
      if (!pf || pf.investor.isHouse) throw new NotFoundException('Portfolio not found');
      if (investorId && investorId !== pf.investorId) throw new UnprocessableEntityException('That portfolio belongs to a different investor.');
      investorId = pf.investorId;
    }
    if (investorId && !m.portfolioId) {
      const inv = await this.prisma.investor.findFirst({ where: { id: investorId, isHouse: false }, select: { id: true } });
      if (!inv) throw new NotFoundException('Investor not found');
    }
    return { investorId: investorId ?? null };
  }

  // ── CRUD ──────────────────────────────────────────────────────────────────
  async create(ctx: RequestContext, input: ReportScheduleInput) {
    const merged: Merged = { name: input.name, kind: input.kind, frequency: input.frequency, dayOfWeek: input.frequency === 'WEEKLY' ? (input.dayOfWeek ?? null) : null, dayOfMonth: input.frequency === 'WEEKLY' ? null : (input.dayOfMonth ?? null), portfolioId: input.portfolioId ?? null, investorId: input.investorId ?? null, isActive: input.isActive };
    const { investorId } = await this.validate(merged);
    const nextRunAt = merged.isActive ? computeNextRun(merged, new Date()) : null;
    const row = await this.prisma.$transaction(async (tx) => {
      const s = await tx.reportSchedule.create({ data: { ...merged, investorId, nextRunAt, createdById: ctx.userId } });
      await this.audit.record({ ctx, entityType: 'ReportSchedule', entityId: s.id, action: 'REPORT_SCHEDULE_CREATED', after: { name: s.name, kind: s.kind, cadence: cadenceLabel(s), portfolioId: s.portfolioId, isActive: s.isActive, nextRunAt } }, tx);
      return s;
    });
    return (await this.view([row]))[0];
  }

  /** Partial update: only keys present in the body change (the update schema carries no defaults). */
  async update(ctx: RequestContext, id: string, input: UpdateReportScheduleInput) {
    const s = await this.load(id);
    const pick = <K extends keyof Merged>(key: K, value: Merged[K] | undefined): Merged[K] => (value === undefined ? (s[key] as Merged[K]) : value);
    const frequency = pick('frequency', input.frequency);
    const merged: Merged = {
      name: pick('name', input.name),
      kind: pick('kind', input.kind),
      frequency,
      dayOfWeek: frequency === 'WEEKLY' ? pick('dayOfWeek', input.dayOfWeek ?? undefined) : null,
      dayOfMonth: frequency === 'WEEKLY' ? null : pick('dayOfMonth', input.dayOfMonth ?? undefined),
      portfolioId: input.portfolioId === undefined ? s.portfolioId : input.portfolioId,
      investorId: input.investorId === undefined ? s.investorId : input.investorId,
      isActive: pick('isActive', input.isActive),
    };
    // switching the frequency makes the other day field stale: it must be provided in the same request
    if (frequency !== s.frequency) {
      if (frequency === 'WEEKLY' && input.dayOfWeek === undefined) throw new UnprocessableEntityException('Select the day of the week.');
      if (frequency !== 'WEEKLY' && s.frequency === 'WEEKLY' && input.dayOfMonth === undefined) throw new UnprocessableEntityException('Select the day of the month (1-28).');
    }
    const { investorId } = await this.validate(merged);
    const cadenceChanged = merged.frequency !== s.frequency || merged.dayOfWeek !== s.dayOfWeek || merged.dayOfMonth !== s.dayOfMonth;
    const nextRunAt = !merged.isActive ? null : cadenceChanged || !s.isActive || !s.nextRunAt ? computeNextRun(merged, new Date()) : s.nextRunAt;
    const row = await this.prisma.$transaction(async (tx) => {
      const u = await tx.reportSchedule.update({ where: { id }, data: { ...merged, investorId, nextRunAt } });
      await this.audit.record(
        {
          ctx,
          entityType: 'ReportSchedule',
          entityId: id,
          action: s.isActive !== u.isActive ? (u.isActive ? 'REPORT_SCHEDULE_RESUMED' : 'REPORT_SCHEDULE_PAUSED') : 'REPORT_SCHEDULE_UPDATED',
          before: { name: s.name, kind: s.kind, cadence: cadenceLabel(s), portfolioId: s.portfolioId, investorId: s.investorId, isActive: s.isActive, nextRunAt: s.nextRunAt },
          after: { name: u.name, kind: u.kind, cadence: cadenceLabel(u), portfolioId: u.portfolioId, investorId: u.investorId, isActive: u.isActive, nextRunAt: u.nextRunAt },
        },
        tx,
      );
      return u;
    });
    return (await this.view([row]))[0];
  }

  async remove(ctx: RequestContext, id: string) {
    const s = await this.load(id);
    const runs = await this.prisma.reportRun.count({ where: { scheduleId: id } });
    await this.prisma.$transaction(async (tx) => {
      await tx.reportSchedule.delete({ where: { id } }); // run history goes with it; the documents it produced stay
      await this.audit.record({ ctx, entityType: 'ReportSchedule', entityId: id, action: 'REPORT_SCHEDULE_DELETED', before: { name: s.name, kind: s.kind, cadence: cadenceLabel(s), isActive: s.isActive }, metadata: { runsDeleted: runs } }, tx);
    });
    return { ok: true };
  }

  // ── running ───────────────────────────────────────────────────────────────
  /** Manual run for today. Once per schedule and day unless the earlier run failed. Never changes the schedule's next run. */
  async runNow(ctx: RequestContext, id: string) {
    const s = await this.load(id);
    const runDate = todayUtc();
    const run = await this.execute(s, { runDate, trigger: 'MANUAL', ctx });
    if (!run) throw new ConflictException('A run for today is already in progress.');
    const docs = await this.documentsById([run.documentId]);
    const d = run.documentId ? docs.get(run.documentId) : undefined;
    return { id: run.id, runDate: run.runDate, status: run.status, message: run.message, documentId: run.documentId, documentRef: d?.ref ?? null };
  }

  /** Timer entry point: runs every active schedule whose time has come. Never throws. */
  async processDue(now: Date = new Date()): Promise<number> {
    let ran = 0;
    try {
      const due = await this.prisma.reportSchedule.findMany({ where: { isActive: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: 'asc' }, take: 20 });
      for (const s of due) {
        try {
          if (!s.nextRunAt) continue;
          // claim this occurrence: only the instance that moves nextRunAt forward may run it
          const claimed = await this.prisma.reportSchedule.updateMany({ where: { id: s.id, isActive: true, nextRunAt: s.nextRunAt }, data: { nextRunAt: computeNextRun(s, now) } });
          if (claimed.count !== 1) continue;
          const runDate = new Date(`${toISODate(s.nextRunAt)}T00:00:00.000Z`);
          const run = await this.execute(s, { runDate, trigger: 'SCHEDULED', ctx: null });
          if (run) ran++;
        } catch (e) {
          this.log.error(`Schedule ${s.id} failed outside a run: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      this.log.error(`Could not look for due schedules: ${(e as Error).message}`);
    }
    return ran;
  }

  /** Claims the (schedule, date) run row. Returns its id, or null when someone else owns it (scheduled) / throws 409 (manual). */
  private async claim(s: ReportSchedule, runDate: Date, trigger: 'SCHEDULED' | 'MANUAL'): Promise<string | null> {
    try {
      return (await this.prisma.reportRun.create({ data: { scheduleId: s.id, runDate, status: 'SKIPPED', message: IN_PROGRESS } })).id;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const existing = await this.prisma.reportRun.findUnique({ where: { scheduleId_runDate: { scheduleId: s.id, runDate } } });
    if (!existing) return null;
    if (trigger === 'SCHEDULED') return null; // a run for this date already exists (another instance, or a manual run)
    const stale = existing.status === 'SKIPPED' && existing.message === IN_PROGRESS && Date.now() - existing.createdAt.getTime() > STALE_AFTER_MS;
    if (existing.status === 'SUCCEEDED') throw new ConflictException('This schedule has already run today. Open its run history to see the document.');
    if (existing.status === 'FAILED' || stale) {
      const again = await this.prisma.reportRun.updateMany({ where: { id: existing.id, status: existing.status, message: existing.message }, data: { status: 'SKIPPED', message: IN_PROGRESS, documentId: null } });
      if (again.count === 1) return existing.id;
    }
    throw new ConflictException('A run for today is already in progress.');
  }

  private async execute(s: ReportSchedule, opts: { runDate: Date; trigger: 'SCHEDULED' | 'MANUAL'; ctx: RequestContext | null }): Promise<ReportRun | null> {
    const runId = await this.claim(s, opts.runDate, opts.trigger);
    if (!runId) return null;

    let out: Outcome;
    let ref: string | null = null;
    try {
      const made = await this.generate(s, opts.runDate, opts.ctx);
      ref = made.ref;
      out = made.skipped ? { status: 'SKIPPED', documentId: null, message: made.skipped } : { status: 'SUCCEEDED', documentId: made.documentId, message: `Draft ${made.ref} created. It needs independent approval before it can be published.` };
    } catch (e) {
      const message = (e as Error).message || 'Report generation failed';
      this.log.warn(`Schedule ${s.id} run failed: ${message}`);
      out = { status: 'FAILED', documentId: null, message: message.slice(0, 500) };
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const run = await tx.reportRun.update({ where: { id: runId }, data: { status: out.status, documentId: out.documentId, message: out.message } });
        await tx.reportSchedule.update({ where: { id: s.id }, data: { lastRunAt: new Date() } });
        if (out.status !== 'SKIPPED') {
          await this.notifications.notifyStaff(
            {
              type: 'REPORT_SCHEDULE_RUN',
              title: out.status === 'SUCCEEDED' ? `Scheduled report ready: ${s.name}` : `Scheduled report failed: ${s.name}`,
              body: out.message,
              link: out.documentId ? `/internal/documents?doc=${out.documentId}` : '/internal/reports',
              entityType: 'ReportSchedule',
              entityId: s.id,
            },
            tx,
          );
        }
        await this.audit.record(
          {
            ctx: opts.ctx,
            entityType: 'ReportSchedule',
            entityId: s.id,
            action: out.status === 'FAILED' ? 'REPORT_SCHEDULE_RUN_FAILED' : 'REPORT_SCHEDULE_RUN',
            after: { runId, status: out.status, documentId: out.documentId, documentRef: ref, runDate: toISODate(opts.runDate), message: out.message },
            metadata: { trigger: opts.trigger, scheduleName: s.name, kind: s.kind, system: !opts.ctx },
          },
          tx,
        );
        return run;
      });
    } catch (e) {
      this.log.error(`Could not record the result of schedule ${s.id} (${out.status}): ${(e as Error).message}`);
      if (opts.trigger === 'MANUAL') throw e;
      return null;
    }
  }

  /** The actor of an unattended run: a clearly named system identity (it can never be an approver). */
  private async systemContext(): Promise<RequestContext> {
    const am = await this.prisma.organisation.findFirst({ where: { type: 'ASSET_MANAGER' }, select: { id: true, name: true } });
    if (!am) throw new BadRequestException('No asset-manager organisation found');
    return { userId: SYSTEM_USER_ID, email: 'scheduler@system.local', name: 'Report scheduler', orgId: am.id, orgType: 'ASSET_MANAGER', orgName: am.name, roleKey: 'SYSTEM', roleName: 'System', permissions: [] };
  }

  private async generate(s: ReportSchedule, runDate: Date, ctx: RequestContext | null): Promise<{ documentId: string; ref: string; skipped?: undefined } | { documentId: null; ref: null; skipped: string }> {
    const actor = ctx ?? (await this.systemContext());
    const { from, to } = reportingPeriod(s.frequency, runDate);

    if (s.kind === STATEMENT_KIND) {
      if (!s.portfolioId) throw new Error('This statement schedule has no portfolio.');
      const pf = await this.prisma.portfolio.findUnique({ where: { id: s.portfolioId }, select: { status: true } });
      if (!pf) throw new Error('The portfolio no longer exists.');
      if (pf.status === 'CLOSED') return { documentId: null, ref: null, skipped: 'The portfolio is closed: no statement was produced.' };
      const doc = await this.statements.generate(actor, { portfolioId: s.portfolioId, asOf: toISODate(to), periodStart: toISODate(from) });
      return { documentId: doc.id, ref: doc.ref };
    }

    const def = REPORT_BY_TYPE.get(s.kind);
    if (!def) throw new Error(`Unknown report "${s.kind}".`);
    const has = (p: 'portfolioId' | 'investorId' | 'from' | 'to') => def.params?.includes(p) ?? false;
    const params: ReportParams = {
      ...(s.portfolioId && has('portfolioId') ? { portfolioId: s.portfolioId } : {}),
      ...(s.investorId && has('investorId') ? { investorId: s.investorId } : {}),
      ...(has('from') ? { from: toISODate(from) } : {}),
      ...(has('to') ? { to: toISODate(to) } : {}),
    };
    const built = await def.build(this.prisma, params);
    const result: ReportResult = { type: def.type, title: def.title, description: def.description, generatedAt: new Date().toISOString(), params, ...built };
    const buffer = Buffer.from(toCsv(result), 'utf8');
    // internal draft: no investor link, so it can never be published to a client portal
    const doc = await this.docs.create(
      { buffer, originalname: `${def.type}-${toISODate(to)}.csv`, mimetype: 'text/csv', size: buffer.length },
      { title: `${def.title}: scheduled run ${toISODate(runDate)}`, category: 'INVESTOR_REPORT', status: 'DRAFT', audience: 'INTERNAL', portfolioId: params.portfolioId ?? null, reportDate: to },
      { ctx: actor },
    );
    return { documentId: doc.id, ref: doc.ref };
  }
}
