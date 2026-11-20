import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { INVESTOR_TYPE_LABELS, OPS_PRIORITY_LABELS, formatCompactMoney, formatDate, initials, titleCase, type InvestorType, type OpsPriority } from '@nexus/shared';
import { AuditService } from '../../common/audit/audit.service';
import type { RequestContext } from '../../common/auth/request-context';
import { D, money, sum, todayUtc, toISODate } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ServiceDeskService } from '../service-desk/service-desk.service';
import { SignaturesService } from '../service-desk/signatures.service';

export const secureMessageSchema = z.object({
  investorId: z.string().min(1, 'Choose an investor'),
  subject: z.string().trim().min(3, 'Add a subject').max(160),
  message: z.string().trim().min(5, 'Write your message').max(2000),
});
export type SecureMessageInput = z.infer<typeof secureMessageSchema>;

export const serviceRequestCreateSchema = z.object({
  investorId: z.string().min(1, 'Choose an investor'),
  subject: z.string().trim().min(3, 'Add a subject').max(160),
  message: z.string().trim().min(5, 'Describe the request').max(2000),
});
export type ServiceRequestCreateInput = z.infer<typeof serviceRequestCreateSchema>;

type Category = 'money' | 'publications' | 'requests' | 'signatures' | 'kyc';
type Dot = 'red' | 'amber' | 'blue' | 'grey';
interface WorkItem {
  id: string;
  category: Category;
  dot: Dot;
  urgent: boolean;
  title: string;
  detail: string;
  due: string;
  sortKey: number;
  href: string;
}

const DAY = 86400000;
const daysBetween = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / DAY);
const dueLabel = (d: Date | null, today: Date): { label: string; days: number | null } => {
  if (!d) return { label: 'No date', days: null };
  const n = daysBetween(d, today);
  if (n < 0) return { label: `${Math.abs(n)}d overdue`, days: n };
  if (n === 0) return { label: 'Today', days: 0 };
  if (n === 1) return { label: 'Tomorrow', days: 1 };
  return { label: `In ${n}d`, days: n };
};
const dotFor = (days: number | null): Dot => (days === null ? 'grey' : days <= 1 ? 'red' : days <= 7 ? 'amber' : 'blue');
const ageLabel = (d: Date) => {
  const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  if (mins < 60) return `${mins} min old`;
  if (mins < 60 * 48) return `${Math.round(mins / 60)}h old`;
  return `${Math.round(mins / 1440)}d old`;
};

const PUBLICATION_CATEGORIES = ['STATEMENT', 'INVESTOR_REPORT', 'NOTICE'] as const;
const KYC_ATTENTION = ['PENDING', 'IN_REVIEW', 'EXPIRED', 'REJECTED'] as const;

/** Insights: Investor Services desk. All queues are real records; no sample data. */
@Injectable()
export class ServiceDeskInsightsService {
  constructor(
    protected readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly serviceDesk: ServiceDeskService,
    private readonly signatures: SignaturesService,
  ) {}

  async desk() {
    const today = todayUtc();
    const in30 = new Date(today.getTime() + 30 * DAY);

    const [events, publications, requests, signatureRows, slaMetrics, kycRows, apps, investors] = await Promise.all([
      this.prisma.capitalCall.findMany({
        // client servicing queue: the firm's own (house account) calls are not collected from a client
        where: { status: { in: ['ISSUED', 'OVERDUE'] }, commitment: { investor: { isHouse: false } } },
        orderBy: { dueDate: 'asc' },
        select: { id: true, ref: true, kind: true, amount: true, dueDate: true, status: true, commitment: { select: { investorId: true, investor: { select: { legalName: true } }, fund: { select: { name: true } } } } },
      }),
      this.prisma.document.findMany({
        where: { category: { in: [...PUBLICATION_CATEGORIES] }, status: { in: ['DRAFT', 'APPROVED'] }, investorId: { not: null } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, ref: true, title: true, status: true, createdAt: true, investor: { select: { id: true, legalName: true } } },
      }),
      // real service requests (two-way desk) and pending typed-name signatures
      this.serviceDesk.openForDesk(),
      this.signatures.pendingForDesk(),
      this.serviceDesk.slaMetrics(),
      this.prisma.investor.findMany({
        where: { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: { in: [...KYC_ATTENTION] } }, { kycNextReviewAt: { lte: in30 } }] },
        orderBy: { kycNextReviewAt: 'asc' },
        take: 25,
        select: { id: true, ref: true, legalName: true, kycStatus: true, kycNextReviewAt: true },
      }),
      this.prisma.investorApplication.findMany({
        where: { status: { in: ['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUESTED'] } },
        orderBy: { submittedAt: 'asc' },
        take: 15,
        select: { id: true, reference: true, legalName: true, status: true, submittedAt: true },
      }),
      this.prisma.investor.findMany({
        where: { isHouse: false },
        orderBy: { legalName: 'asc' },
        take: 40,
        select: { id: true, ref: true, legalName: true, investorType: true, status: true, kycStatus: true, kycNextReviewAt: true, relationshipManager: { select: { name: true } } },
      }),
    ]);

    const work: WorkItem[] = [];

    // money: issued capital calls and pending distributions
    for (const e of events) {
      const due = dueLabel(e.dueDate, today);
      const isCall = e.kind === 'CALL';
      work.push({
        id: `cap-${e.id}`,
        category: 'money',
        dot: e.status === 'OVERDUE' ? 'red' : dotFor(due.days),
        urgent: e.status === 'OVERDUE' || (due.days !== null && due.days <= 1),
        title: `${isCall ? 'Collect' : 'Release'} ${e.commitment.fund.name} ${isCall ? 'capital call' : 'distribution'} ${e.ref}`,
        detail: `${e.commitment.investor.legalName} · ${formatCompactMoney(e.amount.toFixed(2))} · ${e.dueDate ? `due ${formatDate(e.dueDate)}` : 'no due date'}`,
        due: due.label,
        sortKey: due.days ?? 999,
        href: `/internal/investors/${e.commitment.investorId}`,
      });
    }

    // publications: statements / reports not yet published
    for (const d of publications) {
      const age = daysBetween(today, d.createdAt);
      work.push({
        id: `doc-${d.id}`,
        category: 'publications',
        dot: d.status === 'APPROVED' || age >= 3 ? 'amber' : 'blue',
        urgent: d.status === 'APPROVED' && age >= 2,
        title: d.status === 'APPROVED' ? `Publish ${d.title}` : `Approve ${d.title}`,
        detail: `${d.investor?.legalName ?? 'Investor'} · ${d.ref} · ${d.status === 'APPROVED' ? 'approved, awaiting publication' : 'draft awaiting independent approval'}`,
        due: age <= 0 ? 'Today' : `${age}d waiting`,
        sortKey: 2 - age,
        href: `/internal/documents?doc=${d.id}`,
      });
    }

    // requests: open service requests with their SLA clock (requests waiting on the investor are not staff work)
    for (const r of requests) {
      if (r.status === 'WAITING_CLIENT') continue;
      const hoursLeft = r.slaDueAt ? (r.slaDueAt.getTime() - Date.now()) / 3_600_000 : 999;
      const hot = r.priority === 'URGENT' || r.priority === 'HIGH';
      work.push({
        id: `req-${r.id}`,
        category: 'requests',
        dot: r.sla === 'BREACHED' ? 'red' : r.sla === 'DUE_SOON' || hot ? 'amber' : 'blue',
        urgent: r.sla === 'BREACHED' || r.sla === 'DUE_SOON' || r.priority === 'URGENT',
        title: `Answer: ${r.subject}`,
        detail: `${r.investor.legalName} · ${r.ref} · ${OPS_PRIORITY_LABELS[r.priority as OpsPriority]} priority${r.ownerId ? '' : ' · unassigned'}`,
        due: r.answered ? 'In progress' : r.slaLabel,
        sortKey: r.answered ? 500 : hoursLeft / 24,
        href: `/internal/service?tab=requests&request=${r.id}`,
      });
    }

    // signatures: typed-name requests still waiting on the investor (chasing, not an approval)
    for (const sg of signatureRows) {
      const due = dueLabel(sg.dueAt, today);
      work.push({
        id: `sig-${sg.id}`,
        category: 'signatures',
        dot: dotFor(due.days),
        urgent: due.days !== null && due.days <= 2,
        title: `Awaiting signature: ${sg.title}`,
        detail: `${sg.investor.legalName} · ${sg.ref} · requested ${formatDate(sg.createdAt)}`,
        due: sg.dueAt ? due.label : 'No due date',
        sortKey: due.days ?? 60,
        href: '/internal/service?tab=signatures',
      });
    }

    // KYC & access: investors needing review + applications in flight
    for (const k of kycRows) {
      const due = dueLabel(k.kycNextReviewAt, today);
      const expired = k.kycStatus === 'EXPIRED' || k.kycStatus === 'REJECTED';
      work.push({
        id: `kyc-${k.id}`,
        category: 'kyc',
        dot: expired || (due.days !== null && due.days < 0) ? 'red' : 'amber',
        urgent: expired || (due.days !== null && due.days <= 0),
        title: expired ? `Resolve ${k.legalName} access restriction` : `Refresh ${k.legalName} KYC`,
        detail: `${k.ref} · KYC ${titleCase(k.kycStatus)}${k.kycNextReviewAt ? ` · review ${formatDate(k.kycNextReviewAt)}` : ''}`,
        due: due.label,
        sortKey: due.days ?? 30,
        href: `/internal/investors/${k.id}`,
      });
    }
    for (const a of apps) {
      const age = a.submittedAt ? daysBetween(today, a.submittedAt) : 0;
      work.push({
        id: `app-${a.id}`,
        category: 'kyc',
        dot: a.status === 'INFORMATION_REQUESTED' ? 'blue' : age >= 3 ? 'amber' : 'blue',
        urgent: false,
        title: a.status === 'INFORMATION_REQUESTED' ? `Await information: ${a.legalName ?? a.reference}` : `Review application: ${a.legalName ?? a.reference}`,
        detail: `${a.reference} · ${titleCase(a.status)}${a.submittedAt ? ` · submitted ${formatDate(a.submittedAt)}` : ''}`,
        due: age <= 0 ? 'Today' : `${age}d waiting`,
        sortKey: 5 - age,
        href: `/internal/onboarding/${a.id}`,
      });
    }

    const dotRank: Record<Dot, number> = { red: 0, amber: 1, blue: 2, grey: 3 };
    work.sort((a, b) => dotRank[a.dot] - dotRank[b.dot] || a.sortKey - b.sortKey);

    const urgent = work.filter((w) => w.urgent);
    const byCat = (c: Category) => urgent.filter((w) => w.category === c).length;

    const calls = events.filter((e) => e.kind === 'CALL');
    const dists = events.filter((e) => e.kind === 'DISTRIBUTION');
    const kycOverdue = kycRows.filter((k) => k.kycStatus === 'EXPIRED' || k.kycStatus === 'REJECTED' || (k.kycNextReviewAt && k.kycNextReviewAt < today)).length;
    const kycExpiring = kycRows.length - kycOverdue;
    const oldestRequest = requests[0];
    const openBreached = requests.filter((r) => r.sla === 'BREACHED').length;
    const openDueSoon = requests.filter((r) => r.sla === 'DUE_SOON').length;
    const sigSoon = signatureRows.filter((sg) => sg.dueAt && daysBetween(sg.dueAt, today) <= 2).length;

    // Investor 360: the next obligation per investor
    const nextByInvestor = new Map<string, { label: string; when: string; days: number }>();
    const consider = (investorId: string, label: string, d: Date | null, fallbackDays = 60) => {
      const days = d ? daysBetween(d, today) : fallbackDays;
      const cur = nextByInvestor.get(investorId);
      if (!cur || days < cur.days) nextByInvestor.set(investorId, { label, when: d ? dueLabel(d, today).label : '—', days });
    };
    for (const e of events) consider(e.commitment.investorId, e.kind === 'CALL' ? 'Capital call due' : 'Distribution release', e.dueDate);
    for (const d of publications) if (d.investor) consider(d.investor.id, d.status === 'APPROVED' ? 'Statement release' : 'Statement approval', today, 0);
    for (const k of investors) if (k.kycNextReviewAt) consider(k.id, 'KYC review', k.kycNextReviewAt, 365);

    return {
      asOf: toISODate(today),
      kpis: {
        needsAction: { total: urgent.length, money: byCat('money'), docs: byCat('publications'), kyc: byCat('kyc'), requests: byCat('requests'), signatures: byCat('signatures') },
        moneyIn: { amount: sum(calls.map((c) => c.amount)).toFixed(2), count: calls.length },
        moneyOut: { amount: sum(dists.map((c) => c.amount)).toFixed(2), count: dists.length },
        publicationQueue: { count: publications.length, draft: publications.filter((p) => p.status === 'DRAFT').length, approved: publications.filter((p) => p.status === 'APPROVED').length },
        openRequests: { count: requests.length, oldestAge: oldestRequest ? ageLabel(oldestRequest.createdAt) : null, breached: openBreached, dueSoon: openDueSoon, unassigned: requests.filter((r) => !r.ownerId).length },
        // from stored request and message timestamps over the last 90 days
        sla: { ...slaMetrics, breached: openBreached, dueSoon: openDueSoon },
        signatures: { pending: signatureRows.length, dueSoon: sigSoon },
        serviceRisk: { count: kycOverdue + kycExpiring, overdue: kycOverdue, expiring: kycExpiring },
      },
      work: work.map(({ sortKey: _sortKey, ...w }) => w),
      investors: investors
        .map((i) => {
          const next = nextByInvestor.get(i.id);
          const restricted = i.kycStatus === 'EXPIRED' || i.kycStatus === 'REJECTED';
          const state = i.status === 'SUSPENDED' ? 'Suspended' : i.status === 'CLOSED' ? 'Closed' : restricted ? 'Restricted' : i.kycStatus === 'VERIFIED' ? 'Active' : 'KYC review';
          return {
            id: i.id,
            ref: i.ref,
            name: i.legalName,
            initials: initials(i.legalName),
            mandate: INVESTOR_TYPE_LABELS[i.investorType as InvestorType] ?? titleCase(i.investorType),
            manager: i.relationshipManager?.name ?? null,
            next: next ? { label: next.label, when: next.when } : { label: 'Annual review', when: '—' },
            state,
            urgency: next?.days ?? 999,
          };
        })
        .sort((a, b) => a.urgency - b.urgency || a.name.localeCompare(b.name)),
    };
  }

  /** Lightweight counts for the Investors register KPI row. */
  async investorsSummary() {
    const today = todayUtc();
    const in30 = new Date(today.getTime() + 30 * DAY);
    const [total, active, verified, attention, aum] = await Promise.all([
      this.prisma.investor.count({ where: { isHouse: false } }),
      this.prisma.investor.count({ where: { status: 'ACTIVE', isHouse: false } }),
      this.prisma.investor.count({ where: { status: 'ACTIVE', isHouse: false, kycStatus: 'VERIFIED' } }),
      this.prisma.investor.count({ where: { status: 'ACTIVE', isHouse: false, OR: [{ kycStatus: { in: [...KYC_ATTENTION] } }, { kycNextReviewAt: { lte: in30 } }] } }),
      this.prisma.holding.aggregate({ where: { portfolio: { status: { not: 'CLOSED' } } }, _sum: { marketValue: true } }),
    ]);
    return { total, active, kycVerified: verified, kycAttention: attention, aum: money(D(aum._sum.marketValue)).toFixed(2) };
  }

  /** Records a secure message to the investor organisation (shows in the investor portal notifications). */
  async sendSecureMessage(ctx: RequestContext, input: SecureMessageInput) {
    const investor = await this.prisma.investor.findUnique({ where: { id: input.investorId }, select: { id: true, legalName: true, organisationId: true } });
    if (!investor) throw new NotFoundException('Investor not found');
    await this.prisma.$transaction(async (tx) => {
      const n = await this.notifications.notify(
        {
          organisationId: investor.organisationId,
          type: 'SECURE_MESSAGE',
          title: input.subject,
          body: `${input.message}\n\nFrom ${ctx.name}, ${ctx.orgName}`.slice(0, 2000),
          link: '/portal/overview',
          entityType: 'Investor',
          entityId: investor.id,
        },
        tx,
      );
      await this.audit.record({ ctx, entityType: 'Investor', entityId: investor.id, action: 'SECURE_MESSAGE_SENT', after: { subject: input.subject, notificationId: n.id } }, tx);
    });
    return { ok: true, investor: investor.legalName };
  }

  /** Staff-logged service request on behalf of an investor: kept for the existing route, now a real ServiceRequest (visible to the investor). */
  async createServiceRequest(ctx: RequestContext, input: ServiceRequestCreateInput) {
    const created = await this.serviceDesk.createOnBehalf(ctx, { investorId: input.investorId, subject: input.subject, category: 'General', message: input.message });
    return { ok: true, id: created.id, ref: created.ref, status: created.status };
  }
}
