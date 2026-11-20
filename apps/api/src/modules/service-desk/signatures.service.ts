import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma, SignatureRequest } from '@prisma/client';
import { SIGNATURE_STATUSES, SIGNATURE_STATUS_LABELS, type CreateSignatureRequestInput, type SignatureStatus } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { dateOnly, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { NotificationsService } from '../notifications/notifications.service';

/** What the signature means, shown next to every signing control. It is NOT a certified or qualified e-signature. */
export const SIGNATURE_NOTICE =
  'Typing your name is an acknowledgement recorded with the date, time and your sign-in. It is not a certified or qualified electronic signature.';

const normaliseName = (s: string) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export interface SignatureListQuery {
  status?: string;
  investorId?: string;
}

/**
 * Typed-name acknowledgement requests. Staff create and cancel; the investor's users sign or decline. Investor methods take the
 * investor from the caller's context only. Pending requests past their due date become EXPIRED lazily (audited, same transaction).
 */
@Injectable()
export class SignaturesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly notifications: NotificationsService,
  ) {}

  private investorOf(ctx: RequestContext): string {
    if (!ctx.investorId) throw new ForbiddenException('Your organisation is not linked to an investor record');
    return ctx.investorId;
  }

  /** PENDING requests whose due time has passed become EXPIRED. Each change is audited in the transaction that makes it. */
  async expireOverdue(investorId?: string): Promise<void> {
    const overdue = await this.prisma.signatureRequest.findMany({
      where: { status: 'PENDING', dueAt: { lt: new Date() }, ...(investorId ? { investorId } : {}) },
      select: { id: true, ref: true, investorId: true },
    });
    if (!overdue.length) return;
    await this.prisma.$transaction(async (tx) => {
      for (const s of overdue) {
        const done = await tx.signatureRequest.updateMany({ where: { id: s.id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
        if (done.count === 1) {
          await this.audit.record(
            { ctx: null, entityType: 'SignatureRequest', entityId: s.id, action: 'SIGNATURE_EXPIRED', before: { status: 'PENDING' }, after: { status: 'EXPIRED' }, metadata: { ref: s.ref, investorId: s.investorId, lazy: true } },
            tx,
          );
        }
      }
    });
  }

  private async documentsById(ids: Array<string | null>) {
    const wanted = Array.from(new Set(ids.filter((x): x is string => !!x)));
    if (!wanted.length) return new Map<string, { id: string; ref: string; title: string; status: string; audience: string; investorId: string | null }>();
    const docs = await this.prisma.document.findMany({ where: { id: { in: wanted } }, select: { id: true, ref: true, title: true, status: true, audience: true, investorId: true } });
    return new Map(docs.map((d) => [d.id, d]));
  }

  // ── staff ─────────────────────────────────────────────────────────────────
  async list(q: SignatureListQuery) {
    await this.expireOverdue();
    const status = q.status && (SIGNATURE_STATUSES as readonly string[]).includes(q.status) ? (q.status as SignatureStatus) : undefined;
    const where: Prisma.SignatureRequestWhereInput = { investor: { isHouse: false }, ...(status ? { status } : {}), ...(q.investorId ? { investorId: q.investorId } : {}) };
    const [rows, groups] = await Promise.all([
      this.prisma.signatureRequest.findMany({ where, include: { investor: { select: { id: true, ref: true, legalName: true } } }, orderBy: [{ createdAt: 'desc' }], take: 200 }),
      this.prisma.signatureRequest.groupBy({ by: ['status'], where: { investor: { isHouse: false } }, _count: { _all: true } }),
    ]);
    const [docs, users] = await Promise.all([
      this.documentsById(rows.map((r) => r.documentId)),
      this.prisma.user.findMany({ where: { id: { in: Array.from(new Set(rows.flatMap((r) => [r.requestedById, r.signedByUserId]).filter((x): x is string => !!x))) } }, select: { id: true, name: true } }),
    ]);
    const names = new Map(users.map((u) => [u.id, u.name]));
    const counts: Record<string, number> = Object.fromEntries(SIGNATURE_STATUSES.map((s) => [s, 0]));
    for (const g of groups) counts[g.status] = g._count._all;
    return {
      data: rows.map((r) => ({
        id: r.id,
        ref: r.ref,
        investor: { id: r.investor.id, ref: r.investor.ref, name: r.investor.legalName },
        title: r.title,
        instructions: r.instructions,
        document: r.documentId && docs.get(r.documentId) ? { id: r.documentId, ref: docs.get(r.documentId)!.ref, title: docs.get(r.documentId)!.title } : null,
        status: r.status,
        statusLabel: SIGNATURE_STATUS_LABELS[r.status],
        requestedBy: names.get(r.requestedById) ?? null,
        dueAt: r.dueAt,
        signedBy: r.signedByUserId ? (names.get(r.signedByUserId) ?? null) : null,
        signedName: r.signedName,
        signedAt: r.signedAt,
        declinedReason: r.declinedReason,
        createdAt: r.createdAt,
      })),
      counts,
      notice: SIGNATURE_NOTICE,
    };
  }

  async create(ctx: RequestContext, input: CreateSignatureRequestInput) {
    const investor = await this.prisma.investor.findFirst({ where: { id: input.investorId, isHouse: false }, select: { id: true, ref: true, legalName: true, organisationId: true } });
    if (!investor) throw new NotFoundException('Investor not found');
    if (input.documentId) {
      const doc = await this.prisma.document.findUnique({ where: { id: input.documentId }, select: { id: true, investorId: true, status: true, audience: true } });
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.investorId !== investor.id || doc.status !== 'PUBLISHED' || doc.audience !== 'INVESTOR') {
        throw new UnprocessableEntityException('The document must be published to this investor so they can read it before signing.');
      }
    }
    let dueAt: Date | null = null;
    if (input.dueAt) {
      if (dateOnly(input.dueAt).getTime() < todayUtc().getTime()) throw new UnprocessableEntityException('The due date must be today or later.');
      dueAt = new Date(dateOnly(input.dueAt).getTime() + 86_400_000 - 1); // end of the chosen day (UTC)
    }
    const ref = await this.refs.generic('SIG', 4);
    const row = await this.prisma.$transaction(async (tx) => {
      const s = await tx.signatureRequest.create({
        data: { ref, investorId: investor.id, documentId: input.documentId ?? null, title: input.title, instructions: input.instructions ?? null, requestedById: ctx.userId, dueAt },
      });
      await this.notifications.notify(
        { organisationId: investor.organisationId, type: 'SIGNATURE_REQUESTED', title: `Signature requested: ${input.title}`, body: input.instructions ?? 'Please review and acknowledge.', link: `/portal/requests?tab=signatures&signature=${s.id}`, entityType: 'SignatureRequest', entityId: s.id },
        tx,
      );
      await this.audit.record(
        { ctx, entityType: 'SignatureRequest', entityId: s.id, action: 'SIGNATURE_REQUESTED', after: { ref, title: input.title, documentId: input.documentId ?? null, dueAt }, metadata: { investorId: investor.id, investor: investor.legalName } },
        tx,
      );
      return s;
    });
    return { ok: true, id: row.id, ref: row.ref, status: row.status };
  }

  async cancel(ctx: RequestContext, id: string, reason?: string) {
    await this.expireOverdue();
    const s = await this.prisma.signatureRequest.findFirst({ where: { id, investor: { isHouse: false } }, select: { id: true, ref: true, status: true, investorId: true, title: true } });
    if (!s) throw new NotFoundException('Signature request not found');
    if (s.status !== 'PENDING') throw new ConflictException(`Only a pending request can be cancelled (this one is ${SIGNATURE_STATUS_LABELS[s.status].toLowerCase()}).`);
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.signatureRequest.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      if (done.count !== 1) throw new ConflictException('This request was already signed, declined or cancelled.');
      await this.audit.record({ ctx, entityType: 'SignatureRequest', entityId: id, action: 'SIGNATURE_CANCELLED', before: { status: 'PENDING' }, after: { status: 'CANCELLED', reason: reason ?? null }, metadata: { ref: s.ref, investorId: s.investorId } }, tx);
    });
    return { ok: true, status: 'CANCELLED' as const };
  }

  // ── investor portal ───────────────────────────────────────────────────────
  private investorView(r: SignatureRequest, docs: Map<string, { id: string; title: string; status: string; audience: string; investorId: string | null }>) {
    const d = r.documentId ? docs.get(r.documentId) : undefined;
    // the investor can only be pointed at a document they are actually allowed to open
    const visible = d && d.investorId === r.investorId && d.status === 'PUBLISHED' && d.audience === 'INVESTOR';
    return {
      id: r.id,
      ref: r.ref,
      title: r.title,
      instructions: r.instructions,
      document: visible ? { id: d.id, title: d.title } : null,
      status: r.status,
      statusLabel: SIGNATURE_STATUS_LABELS[r.status],
      dueAt: r.dueAt,
      signedName: r.signedName,
      signedAt: r.signedAt,
      declinedReason: r.declinedReason,
      createdAt: r.createdAt,
    };
  }

  async listForInvestor(ctx: RequestContext) {
    const investorId = this.investorOf(ctx);
    await this.expireOverdue(investorId);
    const rows = await this.prisma.signatureRequest.findMany({ where: { investorId }, orderBy: { createdAt: 'desc' }, take: 100 });
    const docs = await this.documentsById(rows.map((r) => r.documentId));
    const order: Record<string, number> = { PENDING: 0 };
    const data = rows.map((r) => this.investorView(r, docs)).sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1));
    return { data, pending: data.filter((d) => d.status === 'PENDING').length, notice: SIGNATURE_NOTICE };
  }

  private async loadOwn(ctx: RequestContext, id: string) {
    const investorId = this.investorOf(ctx);
    await this.expireOverdue(investorId);
    const s = await this.prisma.signatureRequest.findFirst({ where: { id, investorId }, include: { investor: { select: { legalName: true } } } });
    if (!s) throw new NotFoundException('Signature request not found');
    return s;
  }

  /** Typed-name acknowledgement. The typed name must match the signing user's registered name (case-insensitive). */
  async sign(ctx: RequestContext, id: string, input: { typedName: string }) {
    const s = await this.loadOwn(ctx, id);
    if (s.status !== 'PENDING') throw new ConflictException(`This request can no longer be signed (it is ${SIGNATURE_STATUS_LABELS[s.status].toLowerCase()}).`);
    if (normaliseName(input.typedName) !== normaliseName(ctx.name)) {
      throw new UnprocessableEntityException('The name you typed does not match the name registered for your user account.');
    }
    const signedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.signatureRequest.updateMany({ where: { id, investorId: s.investorId, status: 'PENDING' }, data: { status: 'SIGNED', signedByUserId: ctx.userId, signedName: input.typedName.trim(), signedAt } });
      if (done.count !== 1) throw new ConflictException('This request was already signed, declined or cancelled.');
      await this.notifications.notifyStaff(
        { type: 'SIGNATURE_SIGNED', title: `Signed: ${s.title}`, body: `${s.investor.legalName}: ${ctx.name} acknowledged ${s.ref} (typed-name acknowledgement).`, link: '/internal/service?tab=signatures', entityType: 'SignatureRequest', entityId: id },
        tx,
      );
      await this.audit.record(
        {
          ctx,
          entityType: 'SignatureRequest',
          entityId: id,
          action: 'SIGNATURE_SIGNED',
          before: { status: 'PENDING' },
          after: { status: 'SIGNED', signedName: input.typedName.trim(), signedAt, signedByUserId: ctx.userId },
          metadata: { ref: s.ref, investorId: s.investorId, kind: 'typed-name acknowledgement', ip: ctx.ip ?? null },
        },
        tx,
      );
    });
    return { ok: true, status: 'SIGNED' as const, signedAt };
  }

  async decline(ctx: RequestContext, id: string, input: { reason: string }) {
    const s = await this.loadOwn(ctx, id);
    if (s.status !== 'PENDING') throw new ConflictException(`This request can no longer be declined (it is ${SIGNATURE_STATUS_LABELS[s.status].toLowerCase()}).`);
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.signatureRequest.updateMany({ where: { id, investorId: s.investorId, status: 'PENDING' }, data: { status: 'DECLINED', declinedReason: input.reason } });
      if (done.count !== 1) throw new ConflictException('This request was already signed, declined or cancelled.');
      await this.notifications.notifyStaff(
        { type: 'SIGNATURE_DECLINED', title: `Declined: ${s.title}`, body: `${s.investor.legalName}: ${ctx.name} declined ${s.ref}. Reason: ${input.reason}`.slice(0, 1500), link: '/internal/service?tab=signatures', entityType: 'SignatureRequest', entityId: id },
        tx,
      );
      await this.audit.record(
        { ctx, entityType: 'SignatureRequest', entityId: id, action: 'SIGNATURE_DECLINED', before: { status: 'PENDING' }, after: { status: 'DECLINED', reason: input.reason }, metadata: { ref: s.ref, investorId: s.investorId, ip: ctx.ip ?? null } },
        tx,
      );
    });
    return { ok: true, status: 'DECLINED' as const };
  }

  // ── insights ──────────────────────────────────────────────────────────────
  async pendingForDesk() {
    await this.expireOverdue();
    const rows = await this.prisma.signatureRequest.findMany({
      where: { status: 'PENDING', investor: { isHouse: false } },
      include: { investor: { select: { id: true, ref: true, legalName: true } } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    return rows;
  }
}
