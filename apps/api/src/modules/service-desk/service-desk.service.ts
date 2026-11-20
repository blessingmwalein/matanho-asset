import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma, ServiceMessage, ServiceRequest } from '@prisma/client';
import {
  OPS_PRIORITY_LABELS,
  SERVICE_REQUEST_STATUSES,
  SERVICE_REQUEST_STATUS_LABELS,
  type CreateServiceRequestInput,
  type OpsPriority,
  type ReplyInput,
  type ServiceRequestStatus,
  type UpdateServiceRequestInput,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { OPEN_STATUSES, isOpenStatus, slaLabel, slaState, type SlaState } from './sla';

const HOUR = 3_600_000;
const preview = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

type InvestorLite = { id: string; ref: string; legalName: string };
type RequestWithInvestor = ServiceRequest & { investor: InvestorLite };
type MessageLite = Pick<ServiceMessage, 'requestId' | 'authorType' | 'internal' | 'createdAt' | 'body'>;

export interface RequestListQuery {
  status?: string;
  q?: string;
  ownerId?: string;
  investorId?: string;
}

/** Allowed manual status moves (staff). CLOSED is terminal; RESOLVED can be reopened or closed. */
const NEXT_STATUSES: Record<ServiceRequestStatus, ServiceRequestStatus[]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_CLIENT', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['OPEN', 'WAITING_CLIENT', 'RESOLVED', 'CLOSED'],
  WAITING_CLIENT: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  RESOLVED: ['OPEN', 'IN_PROGRESS', 'CLOSED'],
  CLOSED: [],
};

/**
 * Two-way investor service desk. A request belongs to ONE investor; every investor-facing method takes the investor from the
 * caller's `RequestContext` and filters on it (never a client-supplied id), and never returns `internal` notes.
 * Staff methods are guarded by `servicedesk.manage` at the controller. All state changes are audited in the same transaction.
 */
@Injectable()
export class ServiceDeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── helpers ───────────────────────────────────────────────────────────────
  private async names(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const wanted = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!wanted.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  private async slaDue(priority: OpsPriority, from: Date): Promise<Date> {
    const hours = (await this.settings.get('servicedesk.sla'))[priority];
    return new Date(from.getTime() + hours * HOUR);
  }

  private async loadStaff(id: string): Promise<RequestWithInvestor> {
    const r = await this.prisma.serviceRequest.findFirst({ where: { id, investor: { isHouse: false } }, include: { investor: { select: { id: true, ref: true, legalName: true } } } });
    if (!r) throw new NotFoundException('Request not found');
    return r;
  }

  private firstReplyAt(msgs: MessageLite[]): Date | null {
    return msgs.find((m) => m.authorType === 'STAFF' && !m.internal)?.createdAt ?? null;
  }

  private staffSummary(r: RequestWithInvestor, msgs: MessageLite[], names: Map<string, string>, now: Date) {
    const first = this.firstReplyAt(msgs);
    const state = slaState(r, first, now);
    const last = msgs[msgs.length - 1] ?? null;
    return {
      id: r.id,
      ref: r.ref,
      subject: r.subject,
      category: r.category,
      priority: r.priority,
      priorityLabel: OPS_PRIORITY_LABELS[r.priority],
      status: r.status,
      statusLabel: SERVICE_REQUEST_STATUS_LABELS[r.status],
      investor: { id: r.investor.id, ref: r.investor.ref, name: r.investor.legalName },
      ownerId: r.ownerId,
      owner: r.ownerId ? { id: r.ownerId, name: names.get(r.ownerId) ?? 'Unknown user' } : null,
      slaDueAt: r.slaDueAt,
      sla: state,
      slaLabel: slaLabel(r, state, now),
      firstResponseAt: first,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      resolvedAt: r.resolvedAt,
      messageCount: msgs.length,
      lastMessage: last ? { at: last.createdAt, authorType: last.authorType, internal: last.internal, preview: preview(last.body) } : null,
    };
  }

  // ── staff: read ───────────────────────────────────────────────────────────
  async list(q: RequestListQuery) {
    const and: Prisma.ServiceRequestWhereInput[] = [{ investor: { isHouse: false } }];
    if (q.status === 'open') and.push({ status: { in: [...OPEN_STATUSES] } });
    else if (q.status === 'closed') and.push({ status: { in: ['RESOLVED', 'CLOSED'] } });
    else if (q.status) {
      const wanted = q.status.split(',').map((s) => s.trim()).filter((s): s is ServiceRequestStatus => (SERVICE_REQUEST_STATUSES as readonly string[]).includes(s));
      if (wanted.length) and.push({ status: { in: wanted } });
    }
    if (q.ownerId === 'unassigned') and.push({ ownerId: null });
    else if (q.ownerId) and.push({ ownerId: q.ownerId });
    if (q.investorId) and.push({ investorId: q.investorId });
    const needle = q.q?.trim();
    if (needle) {
      and.push({ OR: [{ subject: { contains: needle, mode: 'insensitive' } }, { ref: { contains: needle, mode: 'insensitive' } }, { investor: { legalName: { contains: needle, mode: 'insensitive' } } }] });
    }

    const [rows, groups] = await Promise.all([
      this.prisma.serviceRequest.findMany({ where: { AND: and }, include: { investor: { select: { id: true, ref: true, legalName: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.serviceRequest.groupBy({ by: ['status'], where: { investor: { isHouse: false } }, _count: { _all: true } }),
    ]);
    const [msgs, names] = await Promise.all([
      rows.length
        ? this.prisma.serviceMessage.findMany({ where: { requestId: { in: rows.map((r) => r.id) } }, select: { requestId: true, authorType: true, internal: true, createdAt: true, body: true }, orderBy: { createdAt: 'asc' } })
        : Promise.resolve([] as MessageLite[]),
      this.names(rows.map((r) => r.ownerId)),
    ]);
    const byRequest = new Map<string, MessageLite[]>();
    for (const m of msgs) (byRequest.get(m.requestId) ?? byRequest.set(m.requestId, []).get(m.requestId)!).push(m);
    const now = new Date();
    const counts: Record<string, number> = Object.fromEntries(SERVICE_REQUEST_STATUSES.map((s) => [s, 0]));
    for (const g of groups) counts[g.status] = g._count._all;
    return { data: rows.map((r) => this.staffSummary(r, byRequest.get(r.id) ?? [], names, now)), counts };
  }

  /** Staff users who can own a request (hold `servicedesk.manage`). */
  async owners() {
    const members = await this.prisma.organisationMembership.findMany({
      where: { organisation: { type: 'ASSET_MANAGER' }, user: { status: 'ACTIVE' }, role: { permissions: { has: 'servicedesk.manage' } } },
      select: { user: { select: { id: true, name: true } } },
    });
    return { data: members.map((m) => ({ id: m.user.id, name: m.user.name })).sort((a, b) => a.name.localeCompare(b.name)) };
  }

  async get(id: string) {
    const r = await this.loadStaff(id);
    const msgs = await this.prisma.serviceMessage.findMany({ where: { requestId: id }, orderBy: { createdAt: 'asc' } });
    const names = await this.names([r.ownerId, r.createdByUserId, ...msgs.map((m) => m.authorUserId)]);
    return {
      ...this.staffSummary(r, msgs, names, new Date()),
      createdBy: names.get(r.createdByUserId) ?? null,
      messages: msgs.map((m) => ({ id: m.id, authorType: m.authorType, authorName: names.get(m.authorUserId) ?? 'Unknown user', internal: m.internal, body: m.body, createdAt: m.createdAt })),
    };
  }

  // ── staff: write ──────────────────────────────────────────────────────────
  /** Staff log a request on behalf of an investor (phone / email). Visible to the investor like any other request. */
  async createOnBehalf(ctx: RequestContext, input: CreateServiceRequestInput & { investorId: string; priority?: OpsPriority }) {
    const investor = await this.prisma.investor.findFirst({ where: { id: input.investorId, isHouse: false }, select: { id: true, ref: true, legalName: true, organisationId: true } });
    if (!investor) throw new NotFoundException('Investor not found');
    return this.createRecord(ctx, investor, { ...input, authorType: 'STAFF', priority: input.priority ?? 'NORMAL' });
  }

  async reply(ctx: RequestContext, id: string, input: ReplyInput) {
    const r = await this.loadStaff(id);
    if (!input.internal && r.status === 'CLOSED') throw new ConflictException('This request is closed. Add an internal note, or log a new request for the investor.');
    // a client-visible reply hands the ball back to the investor
    const next: ServiceRequestStatus = !input.internal && (r.status === 'OPEN' || r.status === 'IN_PROGRESS') ? 'WAITING_CLIENT' : r.status;
    const investor = await this.prisma.investor.findUnique({ where: { id: r.investorId }, select: { organisationId: true } });
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.serviceMessage.create({ data: { requestId: id, authorUserId: ctx.userId, authorType: 'STAFF', body: input.body, internal: input.internal } });
      await tx.serviceRequest.update({ where: { id }, data: { updatedAt: new Date(), ...(next !== r.status ? { status: next } : {}) } });
      if (!input.internal && investor) {
        await this.notifications.notify(
          { organisationId: investor.organisationId, type: 'SERVICE_REPLY', title: `Reply to your request ${r.ref}`, body: `${r.subject}: ${preview(input.body, 200)}`, link: `/portal/requests?request=${id}`, entityType: 'ServiceRequest', entityId: id },
          tx,
        );
      }
      await this.audit.record(
        {
          ctx,
          entityType: 'ServiceRequest',
          entityId: id,
          action: input.internal ? 'SERVICE_NOTE_ADDED' : 'SERVICE_REPLY_SENT',
          before: { status: r.status },
          after: { status: next, messageId: m.id, internal: input.internal },
          metadata: { ref: r.ref, investor: r.investor.legalName },
        },
        tx,
      );
      return m;
    });
    return { ok: true, messageId: msg.id, status: next };
  }

  async update(ctx: RequestContext, id: string, input: UpdateServiceRequestInput) {
    const r = await this.loadStaff(id);
    if (r.status === 'CLOSED') throw new ConflictException('A closed request cannot be changed. Log a new request for the investor instead.');
    const data: Prisma.ServiceRequestUpdateInput = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};

    if (input.status !== undefined && input.status !== r.status) {
      if (!NEXT_STATUSES[r.status].includes(input.status)) throw new ConflictException(`A ${SERVICE_REQUEST_STATUS_LABELS[r.status].toLowerCase()} request cannot move to ${SERVICE_REQUEST_STATUS_LABELS[input.status].toLowerCase()}.`);
      data.status = input.status;
      before.status = r.status;
      after.status = input.status;
      if (input.status === 'RESOLVED' || input.status === 'CLOSED') {
        if (!r.resolvedAt) data.resolvedAt = new Date();
      } else data.resolvedAt = null; // reopened
    }
    if (input.priority !== undefined && input.priority !== r.priority) {
      data.priority = input.priority;
      data.slaDueAt = await this.slaDue(input.priority, r.createdAt);
      before.priority = r.priority;
      before.slaDueAt = r.slaDueAt;
      after.priority = input.priority;
      after.slaDueAt = data.slaDueAt;
    }
    if (input.ownerId !== undefined && input.ownerId !== r.ownerId) {
      if (input.ownerId) {
        const ok = await this.prisma.organisationMembership.findFirst({
          where: { userId: input.ownerId, organisation: { type: 'ASSET_MANAGER' }, user: { status: 'ACTIVE' }, role: { permissions: { has: 'servicedesk.manage' } } },
          select: { id: true },
        });
        if (!ok) throw new UnprocessableEntityException('The owner must be an active staff member with service desk access.');
      }
      data.ownerId = input.ownerId;
      before.ownerId = r.ownerId;
      after.ownerId = input.ownerId;
    }
    if (!Object.keys(after).length) {
      if (input.status !== undefined && input.status === r.status) throw new ConflictException(`This request is already ${SERVICE_REQUEST_STATUS_LABELS[r.status].toLowerCase()}.`);
      return this.get(id); // nothing to change
    }

    const investor = await this.prisma.investor.findUnique({ where: { id: r.investorId }, select: { organisationId: true } });
    await this.prisma.$transaction(async (tx) => {
      // conflict-safe: only update when nobody changed the status since we read it
      const done = await tx.serviceRequest.updateMany({ where: { id, status: r.status }, data: data as Prisma.ServiceRequestUncheckedUpdateManyInput });
      if (done.count !== 1) throw new ConflictException('This request was changed by someone else. Refresh and try again.');
      if ((input.status === 'RESOLVED' || input.status === 'CLOSED') && investor) {
        await this.notifications.notify(
          { organisationId: investor.organisationId, type: 'SERVICE_RESOLVED', title: `Request ${r.ref} ${input.status === 'RESOLVED' ? 'resolved' : 'closed'}`, body: r.subject, link: `/portal/requests?request=${id}`, entityType: 'ServiceRequest', entityId: id },
          tx,
        );
      }
      await this.audit.record({ ctx, entityType: 'ServiceRequest', entityId: id, action: 'SERVICE_REQUEST_UPDATED', before, after, metadata: { ref: r.ref, investor: r.investor.legalName } }, tx);
    });
    return this.get(id);
  }

  // ── creation (investor and staff on behalf) ───────────────────────────────
  private async createRecord(
    ctx: RequestContext,
    investor: { id: string; ref: string; legalName: string; organisationId: string },
    input: { subject: string; category: string; message: string; authorType: 'INVESTOR' | 'STAFF'; priority: OpsPriority },
  ) {
    const now = new Date();
    const [ref, slaDueAt] = await Promise.all([this.refs.generic('SR', 4), this.slaDue(input.priority, now)]);
    const onBehalf = input.authorType === 'STAFF';
    const r = await this.prisma.$transaction(async (tx) => {
      const created = await tx.serviceRequest.create({
        data: {
          ref,
          investorId: investor.id,
          subject: input.subject,
          category: input.category,
          priority: input.priority,
          status: 'OPEN',
          slaDueAt,
          createdByUserId: ctx.userId,
          messages: { create: { authorUserId: ctx.userId, authorType: input.authorType, body: input.message, internal: false } },
        },
      });
      if (onBehalf) {
        await this.notifications.notify(
          { organisationId: investor.organisationId, type: 'SERVICE_REPLY', title: `Request ${ref} logged for you`, body: `${input.subject}: ${preview(input.message, 200)}`, link: `/portal/requests?request=${created.id}`, entityType: 'ServiceRequest', entityId: created.id },
          tx,
        );
      } else {
        await this.notifications.notifyStaff(
          { type: 'SERVICE_REQUEST', title: `New service request: ${input.subject}`, body: `${investor.legalName} (${ctx.name}): ${preview(input.message, 300)}`, link: `/internal/service?tab=requests&request=${created.id}`, entityType: 'ServiceRequest', entityId: created.id },
          tx,
        );
      }
      await this.audit.record(
        { ctx, entityType: 'ServiceRequest', entityId: created.id, action: 'SERVICE_REQUEST_CREATED', after: { ref, subject: input.subject, category: input.category, priority: input.priority, slaDueAt }, metadata: { investorId: investor.id, onBehalf } },
        tx,
      );
      return created;
    });
    return { ok: true, id: r.id, ref: r.ref, status: r.status };
  }

  // ── investor portal (scoped to ctx.investorId) ────────────────────────────
  /** "Contact IR" and the portal request form: the investor is the caller's own organisation. */
  async createFromInvestor(ctx: RequestContext, input: CreateServiceRequestInput) {
    const investorId = this.investorOf(ctx);
    const investor = await this.prisma.investor.findUnique({ where: { id: investorId }, select: { id: true, ref: true, legalName: true, organisationId: true } });
    if (!investor) throw new NotFoundException('Investor not found');
    return this.createRecord(ctx, investor, { ...input, authorType: 'INVESTOR', priority: 'NORMAL' });
  }

  private investorOf(ctx: RequestContext): string {
    if (!ctx.investorId) throw new ForbiddenException('Your organisation is not linked to an investor record');
    return ctx.investorId;
  }

  /** Client-facing status wording: no internal jargon. */
  private static readonly CLIENT_STATUS: Record<ServiceRequestStatus, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_CLIENT: 'Waiting for your reply', RESOLVED: 'Resolved', CLOSED: 'Closed' };

  private investorSummary(r: ServiceRequest, msgs: MessageLite[]) {
    const last = msgs[msgs.length - 1] ?? null;
    return {
      id: r.id,
      ref: r.ref,
      subject: r.subject,
      category: r.category,
      status: r.status,
      statusLabel: ServiceDeskService.CLIENT_STATUS[r.status],
      awaitingYou: r.status === 'WAITING_CLIENT',
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      resolvedAt: r.resolvedAt,
      messageCount: msgs.length,
      lastMessage: last ? { at: last.createdAt, from: last.authorType === 'INVESTOR' ? 'You' : 'Matanho', preview: preview(last.body) } : null,
    };
  }

  async listForInvestor(ctx: RequestContext) {
    const investorId = this.investorOf(ctx);
    const rows = await this.prisma.serviceRequest.findMany({ where: { investorId }, orderBy: { updatedAt: 'desc' }, take: 100 });
    const msgs = rows.length
      ? await this.prisma.serviceMessage.findMany({ where: { requestId: { in: rows.map((r) => r.id) }, internal: false }, select: { requestId: true, authorType: true, internal: true, createdAt: true, body: true }, orderBy: { createdAt: 'asc' } })
      : [];
    const byRequest = new Map<string, MessageLite[]>();
    for (const m of msgs) (byRequest.get(m.requestId) ?? byRequest.set(m.requestId, []).get(m.requestId)!).push(m);
    return {
      data: rows.map((r) => this.investorSummary(r, byRequest.get(r.id) ?? [])),
    };
  }

  async getForInvestor(ctx: RequestContext, id: string) {
    const investorId = this.investorOf(ctx);
    const r = await this.prisma.serviceRequest.findFirst({ where: { id, investorId } });
    if (!r) throw new NotFoundException('Request not found');
    const msgs = await this.prisma.serviceMessage.findMany({ where: { requestId: id, internal: false }, orderBy: { createdAt: 'asc' } });
    const names = await this.names(msgs.map((m) => m.authorUserId));
    return {
      ...this.investorSummary(r, msgs),
      canReply: r.status !== 'CLOSED',
      messages: msgs.map((m) => ({ id: m.id, from: m.authorType === 'INVESTOR' ? ('INVESTOR' as const) : ('STAFF' as const), authorName: names.get(m.authorUserId) ?? (m.authorType === 'INVESTOR' ? 'You' : 'Matanho'), mine: m.authorUserId === ctx.userId, body: m.body, createdAt: m.createdAt })),
    };
  }

  /** Investor reply. `internal` is never accepted from an investor. A reply reopens a waiting or resolved request. */
  async replyAsInvestor(ctx: RequestContext, id: string, input: { body: string }) {
    const investorId = this.investorOf(ctx);
    const r = await this.prisma.serviceRequest.findFirst({ where: { id, investorId }, include: { investor: { select: { id: true, ref: true, legalName: true } } } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status === 'CLOSED') throw new ConflictException('This request is closed. Please open a new request.');
    const next: ServiceRequestStatus = r.status === 'WAITING_CLIENT' || r.status === 'RESOLVED' ? 'OPEN' : r.status;
    const msg = await this.prisma.$transaction(async (tx) => {
      const m = await tx.serviceMessage.create({ data: { requestId: id, authorUserId: ctx.userId, authorType: 'INVESTOR', body: input.body, internal: false } });
      await tx.serviceRequest.update({ where: { id }, data: { updatedAt: new Date(), ...(next !== r.status ? { status: next } : {}), ...(r.status === 'RESOLVED' ? { resolvedAt: null } : {}) } });
      await this.notifications.notifyStaff(
        { type: 'SERVICE_REQUEST', title: `Investor reply on ${r.ref}`, body: `${r.investor.legalName} (${ctx.name}): ${preview(input.body, 300)}`, link: `/internal/service?tab=requests&request=${id}`, entityType: 'ServiceRequest', entityId: id },
        tx,
      );
      await this.audit.record(
        { ctx, entityType: 'ServiceRequest', entityId: id, action: 'SERVICE_INVESTOR_REPLY', before: { status: r.status }, after: { status: next, messageId: m.id }, metadata: { ref: r.ref, investorId } },
        tx,
      );
      return m;
    });
    return { ok: true, messageId: msg.id, status: next, statusLabel: ServiceDeskService.CLIENT_STATUS[next] };
  }

  // ── insights ──────────────────────────────────────────────────────────────
  /** Open requests with their SLA state, for the desk dashboard (real records only). */
  async openForDesk() {
    const rows = await this.prisma.serviceRequest.findMany({
      where: { status: { in: [...OPEN_STATUSES] }, investor: { isHouse: false } },
      include: { investor: { select: { id: true, ref: true, legalName: true } } },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const msgs = rows.length
      ? await this.prisma.serviceMessage.findMany({ where: { requestId: { in: rows.map((r) => r.id) }, authorType: 'STAFF', internal: false }, select: { requestId: true, authorType: true, internal: true, createdAt: true, body: true }, orderBy: { createdAt: 'asc' } })
      : [];
    const first = new Map<string, Date>();
    for (const m of msgs) if (!first.has(m.requestId)) first.set(m.requestId, m.createdAt);
    const now = new Date();
    return rows.map((r) => {
      const state: SlaState = slaState(r, first.get(r.id) ?? null, now);
      return { id: r.id, ref: r.ref, subject: r.subject, priority: r.priority, status: r.status, investor: r.investor, ownerId: r.ownerId, slaDueAt: r.slaDueAt, sla: state, slaLabel: slaLabel(r, state, now), createdAt: r.createdAt, answered: first.has(r.id), open: isOpenStatus(r.status) };
    });
  }

  /** SLA performance over the last 90 days: share answered within target and median first response, from stored timestamps. */
  async slaMetrics() {
    const since = new Date(Date.now() - 90 * 24 * HOUR);
    const rows = await this.prisma.serviceRequest.findMany({ where: { createdAt: { gte: since }, investor: { isHouse: false } }, select: { id: true, createdAt: true, slaDueAt: true, status: true, resolvedAt: true } });
    const msgs = rows.length
      ? await this.prisma.serviceMessage.findMany({ where: { requestId: { in: rows.map((r) => r.id) }, authorType: 'STAFF', internal: false }, select: { requestId: true, createdAt: true }, orderBy: { createdAt: 'asc' } })
      : [];
    const first = new Map<string, Date>();
    for (const m of msgs) if (!first.has(m.requestId)) first.set(m.requestId, m.createdAt);
    const now = new Date();
    let met = 0;
    let late = 0;
    let breached = 0;
    const hours: number[] = [];
    for (const r of rows) {
      const state = slaState(r, first.get(r.id) ?? null, now);
      if (state === 'MET') met++;
      else if (state === 'MISSED') late++;
      else if (state === 'BREACHED') breached++;
      const f = first.get(r.id);
      if (f) hours.push((f.getTime() - r.createdAt.getTime()) / HOUR);
    }
    hours.sort((a, b) => a - b);
    const judged = met + late + breached;
    const median = hours.length ? (hours.length % 2 ? hours[(hours.length - 1) / 2]! : (hours[hours.length / 2 - 1]! + hours[hours.length / 2]!) / 2) : null;
    return {
      windowDays: 90,
      requests: rows.length,
      judged,
      withinSlaPct: judged ? Math.round((met / judged) * 1000) / 10 : null,
      medianFirstResponseHours: median === null ? null : Math.round(median * 10) / 10,
    };
  }
}
