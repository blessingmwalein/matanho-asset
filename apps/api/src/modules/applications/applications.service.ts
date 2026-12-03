import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { z } from 'zod';
import {
  APPLICATION_STATUSES,
  DOCUMENT_SLOTS,
  P,
  computeReadiness,
  deriveRiskFlags,
  type ApplicationPayload,
  type ApplicationStatus,
  type ReadinessResult,
} from '@nexus/shared';
import type {
  addNoteSchema,
  approveApplicationSchema,
  rejectApplicationSchema,
  reopenApplicationSchema,
  requestInfoSchema,
} from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { buildOrderBy, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReferenceService } from '../../common/references/reference.service';
import { hashToken } from '../public-onboarding/public-onboarding.service';
import { SettingsService } from '../settings/settings.service';

export const applicationListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  q: z.string().trim().optional(),
  sort: z.string().trim().optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
  status: z.enum(APPLICATION_STATUSES).optional(),
});
export type ApplicationListQuery = z.infer<typeof applicationListSchema>;

type FullApplication = Prisma.InvestorApplicationGetPayload<{
  include: { owners: true; signatories: true; declaration: true; documents: { select: { requirementKey: true; status: true } } };
}>;

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'investor';

/**
 * Build the payload the readiness / approval gates evaluate: the draft JSON payload, completed
 * from the normalised rows when the JSON lacks them (owners, signatories, consent, signature).
 */
function effectivePayload(app: FullApplication): Partial<ApplicationPayload> {
  const base = ((app.payload as unknown as Partial<ApplicationPayload>) ?? {}) as Partial<ApplicationPayload>;
  const p: Partial<ApplicationPayload> = { ...base };
  if ((!p.owners || p.owners.length === 0) && app.owners.length) {
    p.owners = app.owners.map((o) => ({
      fullName: o.fullName,
      ownershipPercent: Number(o.ownershipPercent),
      nationality: o.nationality,
      idReference: o.idReference,
      email: o.email ?? '',
      phone: o.phone ?? '',
      isController: o.isController,
    }));
  }
  if ((!p.signatories || p.signatories.length === 0) && app.signatories.length) {
    p.signatories = app.signatories.map((s) => ({ fullName: s.fullName, role: s.role, email: s.email, authority: s.authority ?? '' }));
  }
  if (p.consent === undefined && app.consentAt) p.consent = true;
  if (!p.signatureName && app.signatureName) p.signatureName = app.signatureName;
  if (!p.investorType && app.investorType) p.investorType = app.investorType;
  if (!p.legalName && app.legalName) p.legalName = app.legalName;
  if (!p.country && app.country) p.country = app.country;
  if (!p.contactName && app.contactName) p.contactName = app.contactName;
  if (!p.email && app.contactEmail) p.email = app.contactEmail;
  return p;
}

const uploadedSlots = (docs: Array<{ requirementKey: string | null; status: string }>) =>
  Array.from(new Set(docs.filter((d) => d.requirementKey && d.status !== 'REJECTED').map((d) => d.requirementKey as string)));

function allowedActions(status: ApplicationStatus) {
  return {
    startReview: status === 'SUBMITTED' || status === 'RESUBMITTED',
    note: true,
    requestInfo: status === 'SUBMITTED' || status === 'RESUBMITTED' || status === 'UNDER_REVIEW',
    // client ruling 3 Dec 2026: an approver may approve straight from INFORMATION_REQUESTED (the open request is withdrawn and audited)
    approve: status === 'UNDER_REVIEW' || status === 'INFORMATION_REQUESTED',
    reject: status === 'UNDER_REVIEW' || status === 'INFORMATION_REQUESTED',
    reopen: status === 'REJECTED',
  };
}

/**
 * Plain-language reasons an action is unavailable to the person looking at the case, computed with the SAME rules the endpoints enforce
 * (status machine, permission, readiness, maker-checker) so the screen can say why a button is disabled instead of just disabling it.
 * An empty list means the action can be taken now.
 */
export interface ActionBlockers {
  startReview: string[];
  requestInfo: string[];
  approve: string[];
  reject: string[];
  reopen: string[];
}

const statusWords = (s: string) => s.toLowerCase().replace(/_/g, ' ');

function computeBlockers(a: {
  status: ApplicationStatus;
  permissions: string[];
  userId: string;
  assignedReviewerId: string | null;
  /** staff member who created the application on the applicant's behalf (null for self-service) */
  createdById: string | null;
  makerChecker: boolean;
  readiness: ReadinessResult;
  uploadedSlots: string[];
}): ActionBlockers {
  const { status } = a;
  const canReview = a.permissions.includes(P.ONBOARDING_REVIEW);
  const canDecide = a.permissions.includes(P.ONBOARDING_APPROVE);
  const noReview = 'You do not hold the review permission (onboarding.review).';
  const noApprove = 'You do not hold the approve permission (onboarding.approve).';
  const decided = status === 'APPROVED' ? 'This application is already approved.' : status === 'REJECTED' ? 'This application was rejected. Reopen it first.' : null;

  const startReview: string[] = [];
  if (status === 'DRAFT') startReview.push('The applicant has not submitted this application yet.');
  else if (status === 'UNDER_REVIEW') startReview.push('The review has already started.');
  else if (status === 'INFORMATION_REQUESTED') startReview.push('Waiting for the applicant to answer the information request.');
  else if (decided) startReview.push(decided);
  if (!canReview) startReview.push(noReview);

  const requestInfo: string[] = [];
  if (status === 'DRAFT') requestInfo.push('The applicant has not submitted this application yet.');
  else if (status === 'INFORMATION_REQUESTED') requestInfo.push('Information has already been requested: waiting for the applicant.');
  else if (decided) requestInfo.push(decided);
  if (!canReview) requestInfo.push(noReview);

  const approve: string[] = [];
  if (status === 'SUBMITTED' || status === 'RESUBMITTED') approve.push(`Start the review first (status is ${status === 'RESUBMITTED' ? 'Resubmitted' : 'Submitted'}).`);
  else if (status === 'APPROVED') approve.push('This application is already approved.');
  else if (status !== 'UNDER_REVIEW' && status !== 'INFORMATION_REQUESTED') approve.push(`Status must be Under review (it is ${statusWords(status)}).${status === 'REJECTED' ? ' Reopen it first.' : ''}`);
  if (!canDecide) approve.push(noApprove);
  if (status !== 'APPROVED') {
    const missingDocs = DOCUMENT_SLOTS.filter((d) => d.required && !a.uploadedSlots.includes(d.id));
    if (missingDocs.length) approve.push(`${missingDocs.length} required document${missingDocs.length === 1 ? ' is' : 's are'} missing: ${missingDocs.map((d) => d.title).join(', ')}.`);
    const otherOpen = a.readiness.missing.filter((m) => m.key !== 'documents');
    if (otherOpen.length) approve.push(`${otherOpen.length} readiness item${otherOpen.length === 1 ? ' is' : 's are'} open: ${otherOpen.map((m) => m.label).join('; ')}.`);
  }
  if ((status === 'UNDER_REVIEW' || status === 'INFORMATION_REQUESTED') && a.makerChecker) {
    if (a.assignedReviewerId === a.userId) approve.push('You started this review; an independent approver is required.');
    else if (a.createdById === a.userId) approve.push('You created this application for the applicant; an independent approver is required.');
  }

  const reject: string[] = [];
  if (status === 'SUBMITTED' || status === 'RESUBMITTED') reject.push(`Start the review first (status is ${status === 'RESUBMITTED' ? 'Resubmitted' : 'Submitted'}): an application is rejected while it is under review or waiting for information.`);
  else if (status === 'DRAFT') reject.push('The applicant has not submitted this application yet.');
  else if (status === 'APPROVED') reject.push('This application is already approved and cannot be rejected.');
  else if (status === 'REJECTED') reject.push('This application is already rejected.');
  if (!canDecide) reject.push(noApprove);

  const reopen: string[] = [];
  if (status !== 'REJECTED') reopen.push(`Only a rejected application can be reopened (it is ${statusWords(status)}).`);
  if (!canDecide) reopen.push(noApprove);

  return { startReview, requestInfo, approve, reject, reopen };
}

/** One line telling the signed-in user what to do next, from the same facts as the blockers. */
function nextStepFor(a: { status: ApplicationStatus; blockers: ActionBlockers; flags: string[]; readiness: ReadinessResult; uploadedSlots: string[]; makerChecker: boolean }): string {
  const { status, blockers: b } = a;
  switch (status) {
    case 'DRAFT':
      return 'The applicant has not submitted yet: there is nothing to review.';
    case 'INFORMATION_REQUESTED':
      if (b.approve.length === 0) return 'Waiting for the applicant to answer the information request. If the file is already complete you can approve now (the request is withdrawn and recorded), or reject with a reason.';
      return b.reject.length === 0 ? 'Waiting for the applicant to answer the information request. You can still reject the application with a reason.' : 'Waiting for the applicant to answer the information request.';
    case 'SUBMITTED':
    case 'RESUBMITTED':
      return b.startReview.length === 0
        ? `Start the review to assign yourself${a.makerChecker ? '. Whoever starts a review cannot also approve it: a different person holding the approve permission must' : ''}.`
        : 'A reviewer holding the review permission must start the review.';
    case 'UNDER_REVIEW': {
      if (b.approve.length === 0) return a.flags.length ? `Review the ${a.flags.length} declaration flag${a.flags.length === 1 ? '' : 's'}, then approve (acknowledging them) or reject with a reason.` : 'Approve to create the investor record, or reject with a reason.';
      const missingDocs = DOCUMENT_SLOTS.filter((d) => d.required && !a.uploadedSlots.includes(d.id));
      if (missingDocs.length) return `Request the missing document${missingDocs.length === 1 ? '' : 's'} from the applicant (${missingDocs.slice(0, 3).map((d) => d.title).join(', ')}${missingDocs.length > 3 ? `, and ${missingDocs.length - 3} more` : ''}), then approve.`;
      if (a.readiness.missing.length) return 'Resolve the open readiness items (request them from the applicant), then approve.';
      if (b.approve.some((r) => r.startsWith('You started') || r.startsWith('You created'))) return 'Ask a different approver to decide this case. You can still add notes, request information or reject.';
      return 'Ask a compliance officer who holds the approve permission to decide this case.';
    }
    case 'APPROVED':
      return 'Approved. Open the investor record to set up the portfolio mandate.';
    case 'REJECTED':
      return b.reopen.length === 0 ? 'Rejected. Reopen the case to continue the review.' : 'Rejected. Only an approver can reopen it.';
    default:
      return '';
  }
}

const snapshot = (a: { status: string; assignedReviewerId: string | null; decidedById: string | null; decidedAt: Date | null; decisionReason: string | null }) => ({
  status: a.status,
  assignedReviewerId: a.assignedReviewerId,
  decidedById: a.decidedById,
  decidedAt: a.decidedAt,
  decisionReason: a.decisionReason,
});

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: ReferenceService,
    private readonly settings: SettingsService,
  ) {}

  // ── reads ─────────────────────────────────────────────────────────────────
  async list(q: ApplicationListQuery) {
    const where: Prisma.InvestorApplicationWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            OR: [
              { reference: { contains: q.q, mode: 'insensitive' } },
              { legalName: { contains: q.q, mode: 'insensitive' } },
              { contactEmail: { contains: q.q, mode: 'insensitive' } },
              { country: { contains: q.q, mode: 'insensitive' } },
              { contactName: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy = buildOrderBy<Prisma.InvestorApplicationOrderByWithRelationInput>(
      q,
      {
        reference: (d) => ({ reference: d }),
        legalName: (d) => ({ legalName: d }),
        country: (d) => ({ country: d }),
        status: (d) => ({ status: d }),
        submittedAt: (d) => ({ submittedAt: { sort: d, nulls: 'last' } }),
        lastSavedAt: (d) => ({ lastSavedAt: d }),
      },
      { lastSavedAt: 'desc' },
    );
    const [rows, total] = await Promise.all([
      this.prisma.investorApplication.findMany({
        where,
        orderBy,
        ...pageArgs(q),
        include: { owners: true, signatories: true, declaration: true, documents: { select: { requirementKey: true, status: true } } },
      }),
      this.prisma.investorApplication.count({ where }),
    ]);
    const reviewers = await this.userNames(rows.flatMap((r) => [r.assignedReviewerId, r.createdById]));
    const data = rows.map((r) => {
      const readiness = computeReadiness(effectivePayload(r), uploadedSlots(r.documents));
      return {
        id: r.id,
        reference: r.reference,
        status: r.status,
        legalName: r.legalName,
        investorType: r.investorType,
        country: r.country,
        contactName: r.contactName,
        contactEmail: r.contactEmail,
        riskFlags: r.riskFlags,
        submittedAt: r.submittedAt,
        lastSavedAt: r.lastSavedAt,
        assignedReviewer: r.assignedReviewerId ? (reviewers.get(r.assignedReviewerId) ?? null) : null,
        /** the staff user who entered this application on an applicant's behalf (null = applicant self-service) */
        createdBy: r.createdById ? (reviewers.get(r.createdById) ?? null) : null,
        readinessScore: readiness.score,
        missingCount: readiness.missing.length,
      };
    });
    return paged(data, total, q);
  }

  /** Counts per status for the register's KPI strip / filter chips. */
  async summary() {
    const rows = await this.prisma.investorApplication.groupBy({ by: ['status'], _count: { _all: true } });
    const byStatus = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0])) as Record<ApplicationStatus, number>;
    for (const r of rows) byStatus[r.status as ApplicationStatus] = r._count._all;
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const pending = byStatus.SUBMITTED + byStatus.RESUBMITTED + byStatus.UNDER_REVIEW;
    return { total, pending, byStatus };
  }

  async detail(ctx: RequestContext, id: string) {
    const app = await this.prisma.investorApplication.findUnique({
      where: { id },
      include: {
        owners: { orderBy: { createdAt: 'asc' } },
        signatories: { orderBy: { createdAt: 'asc' } },
        declaration: true,
        documents: {
          orderBy: { createdAt: 'asc' },
          include: { versions: { orderBy: { versionNo: 'desc' } } },
        },
        notes: { orderBy: { createdAt: 'desc' } },
        investor: { select: { id: true, ref: true, legalName: true } },
      },
    });
    if (!app) throw new NotFoundException('Application not found');

    const history = await this.prisma.auditEvent.findMany({
      where: { entityType: 'InvestorApplication', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    const names = await this.userNames([app.assignedReviewerId, app.decidedById, app.createdById]);

    const payload = effectivePayload(app as unknown as FullApplication);
    const uploaded = uploadedSlots(app.documents);
    const readiness: ReadinessResult = computeReadiness(payload, uploaded);
    const flags = Array.from(new Set([...(app.riskFlags ?? []), ...deriveRiskFlags(payload)]));
    const slotTitle = new Map(DOCUMENT_SLOTS.map((s) => [s.id, s]));
    const status = app.status as ApplicationStatus;
    const makerChecker = await this.settings.makerChecker('onboarding');
    const blockers = computeBlockers({ status, permissions: ctx.permissions, userId: ctx.userId, assignedReviewerId: app.assignedReviewerId, createdById: app.createdById ?? null, makerChecker, readiness, uploadedSlots: uploaded });

    return {
      id: app.id,
      reference: app.reference,
      status: app.status as ApplicationStatus,
      step: app.step,
      version: app.version,
      submittedAt: app.submittedAt,
      lastSavedAt: app.lastSavedAt,
      createdAt: app.createdAt,
      consentAt: app.consentAt,
      signatureName: app.signatureName,
      decisionReason: app.decisionReason,
      decidedAt: app.decidedAt,
      decidedBy: app.decidedById ? (names.get(app.decidedById) ?? null) : null,
      assignedReviewer: app.assignedReviewerId ? { id: app.assignedReviewerId, name: names.get(app.assignedReviewerId) ?? null } : null,
      /** the staff user who entered this application on the applicant's behalf; null = the applicant started it on /apply */
      createdBy: app.createdById ? { id: app.createdById, name: names.get(app.createdById) ?? null } : null,
      investor: app.investor,
      payload,
      owners: app.owners.map((o) => ({
        id: o.id,
        fullName: o.fullName,
        ownershipPercent: o.ownershipPercent.toString(),
        nationality: o.nationality,
        idReference: o.idReference,
        email: o.email,
        phone: o.phone,
        isController: o.isController,
      })),
      signatories: app.signatories.map((s) => ({ id: s.id, fullName: s.fullName, role: s.role, email: s.email, authority: s.authority })),
      declaration: app.declaration
        ? {
            pep: app.declaration.pep,
            sanctions: app.declaration.sanctions,
            adverseMedia: app.declaration.adverseMedia,
            highRiskJurisdiction: app.declaration.highRiskJurisdiction,
            sourceOfFunds: app.declaration.sourceOfFunds,
            sourceOfWealth: app.declaration.sourceOfWealth,
            expectedActivity: app.declaration.expectedActivity,
            transactionFrequency: app.declaration.transactionFrequency,
            riskNarrative: app.declaration.riskNarrative,
            taxResidency: app.declaration.taxResidency,
            fatca: app.declaration.fatca,
            crs: app.declaration.crs,
            usIndicia: app.declaration.usIndicia,
            bankName: app.declaration.bankName,
            bankAccountHolder: app.declaration.bankAccountHolder,
            bankAccountMasked: `•••• ${app.declaration.bankAccountNumber.slice(-4)}`,
            bankCurrency: app.declaration.bankCurrency,
            swiftBic: app.declaration.swiftBic,
            consentGiven: app.declaration.consentGiven,
            consentAt: app.declaration.consentAt,
            signatureName: app.declaration.signatureName,
          }
        : null,
      riskFlags: flags,
      documents: app.documents.map((d) => {
        const slot = d.requirementKey ? slotTitle.get(d.requirementKey) : undefined;
        return {
          id: d.id,
          ref: d.ref,
          title: d.title,
          category: d.category,
          status: d.status,
          requirementKey: d.requirementKey,
          slotTitle: slot?.title ?? null,
          required: slot?.required ?? false,
          currentVersionNo: d.currentVersionNo,
          createdAt: d.createdAt,
          versions: d.versions.map((v) => ({
            versionNo: v.versionNo,
            fileName: v.fileName,
            mimeType: v.mimeType,
            sizeBytes: v.sizeBytes,
            sha256: v.sha256,
            note: v.note,
            uploadedByName: v.uploadedByName,
            createdAt: v.createdAt,
          })),
        };
      }),
      notes: app.notes.map((n) => ({ id: n.id, kind: n.kind, body: n.body, authorName: n.authorName, createdAt: n.createdAt })),
      history: history.map((h) => ({
        id: h.id,
        action: h.action,
        actor: h.actorEmail,
        at: h.createdAt,
        before: h.before,
        after: h.after,
        metadata: h.metadata,
      })),
      readiness,
      actions: allowedActions(status),
      /** why each action is unavailable to the signed-in user right now (empty = available); the same rules the endpoints enforce */
      blockers,
      /** things the approver must still confirm inside the approval itself (the dialog), not reasons to disable the button */
      approvalConfirmations: flags.length && status !== 'APPROVED' && status !== 'REJECTED' ? [`Declaration flags must be acknowledged: ${flags.join('; ')}.`] : [],
      /** one line: what the signed-in user should do next on this case */
      nextStep: nextStepFor({ status, blockers, flags, readiness, uploadedSlots: uploaded, makerChecker }),
    };
  }

  private async userNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const uniq = Array.from(new Set(ids.filter((i): i is string => !!i)));
    if (!uniq.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: uniq } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  // ── staff-created application ─────────────────────────────────────────────
  /**
   * A blank DRAFT created by a staff member on an applicant's behalf, attributed to them (`createdById`) and audited. It is the same record the
   * public wizard edits, reached with the same private resume token (returned once here, only its hash is stored), so a refresh of the staff page
   * resumes THIS draft and nobody else's. Staff never receive another person's token: it cannot be read back.
   */
  async createStaffDraft(ctx: RequestContext) {
    const resumeToken = randomBytes(24).toString('base64url');
    const app = await this.prisma.$transaction(async (tx) => {
      const reference = await this.refs.application(tx);
      const created = await tx.investorApplication.create({
        data: { reference, status: 'DRAFT', step: 0, resumeTokenHash: hashToken(resumeToken), payload: {}, createdById: ctx.userId },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'InvestorApplication',
          entityId: created.id,
          action: 'APPLICATION_STAFF_DRAFT_CREATED',
          after: { reference, status: 'DRAFT', createdById: ctx.userId },
          metadata: { reference, channel: 'STAFF', createdByName: ctx.name },
        },
        tx,
      );
      return created;
    });
    return { id: app.id, reference: app.reference, resumeToken, createdBy: { id: ctx.userId, name: ctx.name } };
  }

  // ── workflow ──────────────────────────────────────────────────────────────
  /**
   * Guarded status transition inside one transaction: the UPDATE only matches while the application is
   * still in an allowed `from` status, so concurrent / repeated requests cannot double-apply.
   */
  private async transition(
    ctx: RequestContext,
    id: string,
    opts: {
      from: ApplicationStatus[];
      to: ApplicationStatus;
      action: string;
      data?: Prisma.InvestorApplicationUncheckedUpdateManyInput;
      note?: { kind: 'NOTE' | 'INFO_REQUEST' | 'DECISION'; body: string };
      metadata?: Record<string, unknown>;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.investorApplication.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Application not found');
      if (!opts.from.includes(before.status as ApplicationStatus)) {
        throw new ConflictException(`This application is ${before.status.toLowerCase().replace(/_/g, ' ')} and cannot be moved to ${opts.to.toLowerCase().replace(/_/g, ' ')}.`);
      }
      const claimed = await tx.investorApplication.updateMany({
        where: { id, status: { in: opts.from } },
        data: { status: opts.to, ...(opts.data ?? {}) },
      });
      if (claimed.count === 0) throw new ConflictException('The application was updated by someone else. Refresh and try again.');
      if (opts.note) {
        await tx.applicationNote.create({
          data: { applicationId: id, authorId: ctx.userId, authorName: ctx.name, kind: opts.note.kind, body: opts.note.body },
        });
      }
      const after = await tx.investorApplication.findUniqueOrThrow({ where: { id } });
      await this.audit.record(
        {
          ctx,
          entityType: 'InvestorApplication',
          entityId: id,
          action: opts.action,
          before: snapshot(before),
          after: snapshot(after),
          metadata: { reference: before.reference, ...opts.metadata },
        },
        tx,
      );
      return { id: after.id, reference: after.reference, status: after.status };
    });
  }

  startReview(ctx: RequestContext, id: string) {
    return this.transition(ctx, id, {
      from: ['SUBMITTED', 'RESUBMITTED'],
      to: 'UNDER_REVIEW',
      action: 'APPLICATION_REVIEW_STARTED',
      data: { assignedReviewerId: ctx.userId },
    });
  }

  async addNote(ctx: RequestContext, id: string, body: z.infer<typeof addNoteSchema>) {
    const app = await this.prisma.investorApplication.findUnique({ where: { id }, select: { id: true, reference: true } });
    if (!app) throw new NotFoundException('Application not found');
    // the note and its audit row commit together (an action must not succeed unaudited)
    const note = await this.prisma.$transaction(async (tx) => {
      const created = await tx.applicationNote.create({
        data: { applicationId: id, authorId: ctx.userId, authorName: ctx.name, kind: 'NOTE', body: body.body },
      });
      await this.audit.record(
        {
          ctx,
          entityType: 'InvestorApplication',
          entityId: id,
          action: 'APPLICATION_NOTE_ADDED',
          after: { noteId: created.id, kind: 'NOTE' },
          metadata: { reference: app.reference },
        },
        tx,
      );
      return created;
    });
    return { id: note.id, kind: note.kind, body: note.body, authorName: note.authorName, createdAt: note.createdAt };
  }

  requestInfo(ctx: RequestContext, id: string, body: z.infer<typeof requestInfoSchema>) {
    return this.transition(ctx, id, {
      from: ['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW'],
      to: 'INFORMATION_REQUESTED',
      action: 'APPLICATION_INFO_REQUESTED',
      note: { kind: 'INFO_REQUEST', body: body.message },
      metadata: { step: body.step ?? null },
    });
  }

  reject(ctx: RequestContext, id: string, body: z.infer<typeof rejectApplicationSchema>) {
    return this.transition(ctx, id, {
      from: ['UNDER_REVIEW', 'INFORMATION_REQUESTED'],
      to: 'REJECTED',
      action: 'APPLICATION_REJECTED',
      data: { decidedById: ctx.userId, decidedAt: new Date(), decisionReason: body.reason },
      note: { kind: 'DECISION', body: `Rejected: ${body.reason}` },
    });
  }

  reopen(ctx: RequestContext, id: string, body: z.infer<typeof reopenApplicationSchema>) {
    return this.transition(ctx, id, {
      from: ['REJECTED'],
      to: 'UNDER_REVIEW',
      action: 'APPLICATION_REOPENED',
      data: { decidedById: null, decidedAt: null, decisionReason: null, assignedReviewerId: ctx.userId },
      note: { kind: 'DECISION', body: `Reopened for review: ${body.reason}` },
    });
  }

  /**
   * Approval is a human decision (never automatic). One transaction:
   *   gate (documents, 100% ownership for entities, consent) → Organisation(INVESTOR) → Investor →
   *   default InvestmentAccount → link owners / signatories / declaration / documents → status APPROVED → audit.
   * Idempotent: `Investor.applicationId` is unique and the status flip is claim-guarded, so a retry or a
   * double click returns the existing investor and never creates a second one.
   */
  async approve(ctx: RequestContext, id: string, body: z.infer<typeof approveApplicationSchema>) {
    const existing = await this.prisma.investor.findUnique({ where: { applicationId: id }, select: { id: true, ref: true, legalName: true } });
    if (existing) return { alreadyApproved: true, application: { id, status: 'APPROVED' as const }, investor: existing };

    const app = await this.prisma.investorApplication.findUnique({
      where: { id },
      include: { owners: true, signatories: true, declaration: true, documents: { select: { requirementKey: true, status: true } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    if (app.status !== 'UNDER_REVIEW' && app.status !== 'INFORMATION_REQUESTED') {
      throw new ConflictException(
        app.status === 'APPROVED'
          ? 'This application is already approved.'
          : `Only applications under review or waiting for information can be approved (current status: ${app.status.toLowerCase().replace(/_/g, ' ')}).`,
      );
    }
    const withdrawsInformationRequest = app.status === 'INFORMATION_REQUESTED';

    // Maker-checker (policy.makerChecker.onboarding, on by default): whoever started the review cannot also approve it.
    if ((app.assignedReviewerId === ctx.userId || app.createdById === ctx.userId) && (await this.settings.makerChecker('onboarding'))) {
      throw new ForbiddenException(
        app.assignedReviewerId === ctx.userId
          ? 'Independent approval required: you started this review, so a different compliance officer must approve it.'
          : 'Independent approval required: you created this application for the applicant, so a different compliance officer must approve it.',
      );
    }

    // KYC becomes VERIFIED here only if the file is complete: no readiness blocker (every required evidence document uploaded, ownership,
    // declarations, consent) and every declaration flag acknowledged by the approver in this decision.
    const payload = effectivePayload(app);
    const readiness = computeReadiness(payload, uploadedSlots(app.documents));
    if (!readiness.canSubmit) {
      throw new UnprocessableEntityException({
        message: `Approval blocked: ${readiness.missing.map((m) => m.label).join('; ')} not complete.`,
        errors: Object.fromEntries(readiness.missing.map((m) => [m.key, m.detail])),
      });
    }
    const flags = Array.from(new Set([...(app.riskFlags ?? []), ...deriveRiskFlags(payload)]));
    if (flags.length && !body.acknowledgeFlags) {
      throw new UnprocessableEntityException({
        message: `Approval blocked: acknowledge the ${flags.length} declaration flag${flags.length === 1 ? '' : 's'} before KYC can be verified (${flags.join('; ')}).`,
        errors: { acknowledgeFlags: `Confirm you have reviewed: ${flags.join('; ')}` },
        flags,
      });
    }
    // the evidence the decision rests on: every non-rejected document at its current version, with its fingerprint
    const evidenceDocs = await this.prisma.document.findMany({
      where: { applicationId: id, status: { not: 'REJECTED' } },
      orderBy: { createdAt: 'asc' },
      select: { ref: true, title: true, requirementKey: true, currentVersionNo: true, versions: { select: { versionNo: true, fileName: true, sha256: true } } },
    });
    const evidence = evidenceDocs.map((d) => {
      const v = d.versions.find((x) => x.versionNo === d.currentVersionNo) ?? d.versions[d.versions.length - 1];
      return { ref: d.ref, title: d.title, requirementKey: d.requirementKey, versionNo: v?.versionNo ?? d.currentVersionNo, fileName: v?.fileName ?? null, sha256: v?.sha256 ?? null };
    });
    if (body.relationshipManagerId) {
      const rm = await this.prisma.user.findFirst({
        where: { id: body.relationshipManagerId, status: 'ACTIVE', memberships: { some: { organisation: { type: 'ASSET_MANAGER' } } } },
        select: { id: true },
      });
      if (!rm) throw new UnprocessableEntityException({ message: 'Relationship manager must be an active internal user', errors: { relationshipManagerId: 'Select an active internal user' } });
    }

    const p = payload as ApplicationPayload;
    const now = new Date();

    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const claimed = await tx.investorApplication.updateMany({
            where: { id, status: { in: ['UNDER_REVIEW', 'INFORMATION_REQUESTED'] } },
            data: { status: 'APPROVED', decidedById: ctx.userId, decidedAt: now, decisionReason: body.note ?? 'Approved after document and declaration review.' },
          });
          if (claimed.count === 0) throw new ConflictException('The application was already decided by someone else.');

          const ref = await this.refs.investor(tx);
          const org = await tx.organisation.create({
            data: {
              type: 'INVESTOR',
              name: p.legalName,
              legalName: p.legalName,
              slug: `${slugify(p.legalName)}-${ref.toLowerCase()}`,
              country: p.country,
              email: p.email,
            },
          });
          const acct = p.bankAccountNumber ?? app.declaration?.bankAccountNumber ?? '';
          const investor = await tx.investor.create({
            data: {
              ref,
              organisationId: org.id,
              applicationId: id,
              legalName: p.legalName,
              investorType: p.investorType,
              registrationNumber: p.registrationNumber,
              country: p.country,
              taxIdentificationNumber: p.taxIdentificationNumber,
              registeredAddress: p.registeredAddress,
              contactName: p.contactName,
              email: p.email,
              phone: p.telephone,
              investmentObjective: p.investmentObjective,
              classification: p.investorClassification,
              baseCurrency: p.baseCurrency ?? 'USD',
              kycStatus: 'VERIFIED',
              riskRating: body.riskRating,
              kycReviewedAt: now,
              kycNextReviewAt: new Date(now.getTime() + 365 * 86400000),
              relationshipManagerId: body.relationshipManagerId ?? null,
              status: 'ACTIVE',
              bankName: p.bankName,
              bankAccountHolder: p.bankAccountHolder,
              bankAccountMasked: acct ? `•••• ${acct.slice(-4)}` : null,
              bankCurrency: p.bankCurrency,
              swiftBic: p.swiftBic,
              createdById: ctx.userId,
            },
          });
          const accountRef = await this.refs.generic('ACC', 4, tx);
          const account = await tx.investmentAccount.create({
            data: { ref: accountRef, investorId: investor.id, name: 'Main investment account', type: 'MANDATE', baseCurrency: investor.baseCurrency, createdById: ctx.userId },
          });

          // link the application's normalised rows (create them from the payload if the public flow only stored JSON)
          const ownersLinked = await tx.beneficialOwner.updateMany({ where: { applicationId: id }, data: { investorId: investor.id } });
          if (ownersLinked.count === 0 && p.owners?.length) {
            await tx.beneficialOwner.createMany({
              data: p.owners.map((o) => ({
                applicationId: id,
                investorId: investor.id,
                fullName: o.fullName,
                ownershipPercent: o.ownershipPercent,
                nationality: o.nationality,
                idReference: o.idReference,
                email: o.email || null,
                phone: o.phone || null,
                isController: o.isController ?? false,
              })),
            });
          }
          const sigLinked = await tx.authorisedSignatory.updateMany({ where: { applicationId: id }, data: { investorId: investor.id } });
          if (sigLinked.count === 0 && p.signatories?.length) {
            await tx.authorisedSignatory.createMany({
              data: p.signatories.map((s) => ({ applicationId: id, investorId: investor.id, fullName: s.fullName, role: s.role, email: s.email, authority: s.authority || null })),
            });
          }
          const declLinked = await tx.investorDeclaration.updateMany({ where: { applicationId: id }, data: { investorId: investor.id } });
          if (declLinked.count === 0) {
            await tx.investorDeclaration.create({
              data: {
                applicationId: id,
                investorId: investor.id,
                pep: p.pep,
                sanctions: p.sanctions,
                adverseMedia: p.adverseMedia,
                highRiskJurisdiction: p.highRiskJurisdiction,
                sourceOfFunds: p.sourceOfFunds,
                sourceOfWealth: p.sourceOfWealth,
                expectedActivity: p.expectedActivity,
                transactionFrequency: p.transactionFrequency,
                riskNarrative: p.riskNarrative || null,
                taxResidency: p.taxResidency,
                fatca: p.fatca,
                crs: p.crs,
                usIndicia: p.usIndicia ?? false,
                bankName: p.bankName,
                bankAccountHolder: p.bankAccountHolder,
                bankAccountNumber: p.bankAccountNumber,
                bankCurrency: p.bankCurrency,
                swiftBic: p.swiftBic,
                consentGiven: true,
                consentAt: app.consentAt ?? now,
                signatureName: p.signatureName ?? app.signatureName ?? '',
                riskFlags: deriveRiskFlags(p),
              },
            });
          }
          // onboarding evidence becomes part of the investor's document file (still internal-only)
          await tx.document.updateMany({ where: { applicationId: id, investorId: null }, data: { investorId: investor.id } });

          await tx.applicationNote.create({
            data: {
              applicationId: id,
              authorId: ctx.userId,
              authorName: ctx.name,
              kind: 'DECISION',
              body: `${withdrawsInformationRequest ? 'Open information request withdrawn by the approver. ' : ''}Approved. Investor ${investor.ref} created (risk rating ${body.riskRating.toLowerCase()}). KYC verified on ${evidence.length} evidence document${evidence.length === 1 ? '' : 's'} (${evidence.map((e) => `${e.ref} v${e.versionNo}`).join(', ')})${flags.length ? `; ${flags.length} declaration flag${flags.length === 1 ? '' : 's'} acknowledged` : ''}.${body.note ? ` ${body.note}` : ''}`,
            },
          });

          const after = await tx.investorApplication.findUniqueOrThrow({ where: { id } });
          await this.audit.record(
            {
              ctx,
              entityType: 'InvestorApplication',
              entityId: id,
              action: 'APPLICATION_APPROVED',
              before: snapshot(app),
              after: { ...snapshot(after), investorId: investor.id, investorRef: investor.ref, accountId: account.id, riskRating: body.riskRating },
              metadata: { reference: app.reference, evidence, acknowledgedFlags: flags, readinessScore: readiness.score, ...(withdrawsInformationRequest ? { informationRequestWithdrawn: true, statusBefore: 'INFORMATION_REQUESTED' } : {}) },
            },
            tx,
          );
          await this.audit.record(
            {
              ctx,
              entityType: 'Investor',
              entityId: investor.id,
              action: 'INVESTOR_CREATED',
              after: { ref: investor.ref, legalName: investor.legalName, kycStatus: investor.kycStatus, riskRating: investor.riskRating, applicationId: id },
              metadata: { source: 'onboarding approval', accountRef: account.ref },
            },
            tx,
          );
          return { alreadyApproved: false, application: { id, status: after.status }, investor: { id: investor.id, ref: investor.ref, legalName: investor.legalName } };
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
      return result;
    } catch (e) {
      // a concurrent / retried approval: return the investor the first request created
      const isRace = e instanceof ConflictException || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002');
      if (isRace) {
        const inv = await this.prisma.investor.findUnique({ where: { applicationId: id }, select: { id: true, ref: true, legalName: true } });
        if (inv) return { alreadyApproved: true, application: { id, status: 'APPROVED' as const }, investor: inv };
      }
      throw e;
    }
  }
}

