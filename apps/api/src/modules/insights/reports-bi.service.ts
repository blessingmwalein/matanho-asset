import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DOCUMENT_CATEGORY_LABELS, type DocumentCategory } from '@nexus/shared';
import { toISODate, todayUtc } from '../../common/decimal';
import { PrismaService } from '../../common/prisma/prisma.service';

/** Document categories that make up the report library. */
const REPORT_CATEGORIES: DocumentCategory[] = ['STATEMENT', 'INVESTOR_REPORT', 'NOTICE', 'AUDITED_FINANCIALS', 'CAPITAL_CALL', 'COMPLIANCE_EVIDENCE'];

/** Display type of each category (the BI chart groups by this). */
const TYPE_LABEL: Partial<Record<DocumentCategory, string>> = {
  STATEMENT: 'Statement',
  INVESTOR_REPORT: 'Investor report',
  NOTICE: 'Notice',
  AUDITED_FINANCIALS: 'Audited financials',
  CAPITAL_CALL: 'Capital call',
  COMPLIANCE_EVIDENCE: 'Regulatory',
};

export type ReportStatus = 'Published' | 'Review' | 'Approved' | 'Draft' | 'Rejected';
const statusOf = (s: string): ReportStatus => {
  switch (s) {
    case 'PUBLISHED':
      return 'Published';
    case 'APPROVED':
      return 'Approved';
    case 'DRAFT':
      return 'Draft';
    case 'REJECTED':
      return 'Rejected';
    default:
      return 'Review'; // UPLOADED, UNDER_REVIEW
  }
};

/** Insights: Reports & BI library. Real documents only; the control card is derived from live workflow state. */
@Injectable()
export class ReportsBiInsightsService {
  constructor(protected readonly prisma: PrismaService) {}

  async library() {
    const today = todayUtc();
    const where: Prisma.DocumentWhereInput = { category: { in: REPORT_CATEGORIES } };
    const [docs, exceptions, latestValuation, draftsAwaiting] = await Promise.all([
      this.prisma.document.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        take: 500,
        select: {
          id: true,
          ref: true,
          title: true,
          category: true,
          status: true,
          audience: true,
          createdById: true,
          updatedAt: true,
          createdAt: true,
          reportDate: true,
          investor: { select: { id: true, legalName: true } },
          portfolio: { select: { id: true, name: true } },
          company: { select: { id: true, name: true } },
          ownerOrg: { select: { name: true } },
        },
      }),
      this.prisma.reconciliationException.count({ where: { status: 'OPEN' } }),
      this.prisma.portfolioValuation.aggregate({ _max: { asOf: true } }),
      this.prisma.document.count({ where: { category: { in: ['STATEMENT', 'INVESTOR_REPORT'] }, status: 'DRAFT', investorId: { not: null } } }),
    ]);

    const creatorIds = Array.from(new Set(docs.map((d) => d.createdById).filter((x): x is string => !!x)));
    const users = creatorIds.length ? await this.prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true } }) : [];
    const userName = new Map(users.map((u) => [u.id, u.name]));

    const reports = docs.map((d) => ({
      id: d.id,
      ref: d.ref,
      title: d.title,
      category: d.category,
      type: TYPE_LABEL[d.category as DocumentCategory] ?? DOCUMENT_CATEGORY_LABELS[d.category as DocumentCategory],
      audience: d.investor?.legalName ?? d.company?.name ?? (d.audience === 'INTERNAL' ? 'Internal' : d.audience === 'INVESTOR' ? (d.portfolio?.name ?? 'Investors') : d.audience.charAt(0) + d.audience.slice(1).toLowerCase()),
      clientFacing: d.audience === 'INVESTOR' || !!d.investor,
      owner: (d.createdById ? userName.get(d.createdById) : null) ?? d.ownerOrg?.name ?? 'Investment office',
      updatedAt: d.updatedAt.toISOString(),
      status: statusOf(d.status),
      rawStatus: d.status,
    }));

    const valuationAge = latestValuation._max.asOf ? Math.round((today.getTime() - latestValuation._max.asOf.getTime()) / 86400000) : null;
    const drafts = reports.filter((r) => r.rawStatus === 'DRAFT').length;

    return {
      asOf: toISODate(today),
      reports,
      types: Array.from(new Set(reports.map((r) => r.type))).sort(),
      owners: Array.from(new Set(reports.map((r) => r.owner))).sort(),
      control: {
        nav: { state: valuationAge === null ? 'none' : valuationAge <= 7 ? 'current' : 'stale', ageDays: valuationAge, asOf: latestValuation._max.asOf ? toISODate(latestValuation._max.asOf) : null },
        dataQuality: { openExceptions: exceptions },
        unapprovedDrafts: drafts,
        awaitingApproval: draftsAwaiting,
        humanReviewer: 'Enforced',
      },
    };
  }
}
