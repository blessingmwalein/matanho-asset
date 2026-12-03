import { z } from 'zod';
import { APPLICATION_STATUS_LABELS, INVESTOR_TYPE_LABELS, KYC_STATUS_LABELS, P, titleCase, type ApplicationStatus } from '@nexus/shared';
import { applicationListSchema } from '../../applications/applications.service';
import { investorListSchema } from '../../investors/investors.service';
import type { ExportDataset, QueryOf } from '../export.types';
import type { ExportDeps } from './deps';
import { col, joinParts, label, loadAll, pagedSource, wholeSource, wide } from './source';

/**
 * The onboarding page keeps its queue (needs action, ready, EDD...) and its search in the browser, derived from each row's status, missing
 * items and declaration flags (`onboarding-review/case-model.ts`). The same rules here, over the same rows, make the file the queue the user sees.
 */
const NEEDS_ACTION: ReadonlySet<ApplicationStatus> = new Set<ApplicationStatus>(['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW']);
const OPEN: ReadonlySet<ApplicationStatus> = new Set<ApplicationStatus>(['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUESTED']);
const SCREENING_FLAG = /^(PEP|Sanctions|Adverse media|Enhanced-risk)/i;
const SEVERE_FLAG = /^(PEP|Sanctions)/i;
const QUEUES = ['needs', 'ready', 'edd', 'waiting', 'decided', 'all'] as const;
type Row = { status: ApplicationStatus; missingCount: number; riskFlags: string[] | null };
const flagsOf = (r: Row): string[] => r.riskFlags ?? [];
const riskLevel = (flags: string[]): 'Low' | 'Medium' | 'High' => (flags.some((f) => SEVERE_FLAG.test(f)) || flags.length >= 3 ? 'High' : flags.length > 0 ? 'Medium' : 'Low');
const inQueue = (r: Row, queue: (typeof QUEUES)[number]): boolean => {
  const flags = flagsOf(r);
  switch (queue) {
    case 'needs':
      return NEEDS_ACTION.has(r.status);
    case 'ready':
      return NEEDS_ACTION.has(r.status) && r.missingCount === 0;
    case 'edd':
      return OPEN.has(r.status) && (flags.some((f) => SCREENING_FLAG.test(f)) || riskLevel(flags) === 'High');
    case 'waiting':
      return r.status === 'INFORMATION_REQUESTED' || r.status === 'DRAFT';
    case 'decided':
      return r.status === 'APPROVED' || r.status === 'REJECTED';
    default:
      return true;
  }
};
const caseState = (r: Row): string => (r.status === 'APPROVED' ? 'Approved' : r.status === 'REJECTED' ? 'Rejected' : r.status === 'DRAFT' || r.status === 'INFORMATION_REQUESTED' ? 'Waiting' : r.missingCount === 0 ? 'Ready' : 'Action');

const onboardingQuery = applicationListSchema.extend({ queue: z.enum(QUEUES).optional() });

/** The investor register and the onboarding applications. */
export function clientDatasets(d: ExportDeps): ExportDataset<any>[] {
  const investors: ExportDataset<QueryOf<typeof investorListSchema>> = {
    key: 'investors',
    title: 'Investor register',
    description: 'Investors with type, country, KYC status, risk rating, portfolio count, total portfolio value and relationship manager.',
    permission: P.INVESTORS_READ,
    query: investorListSchema,
    columns: [
      col('ref', 'Reference', 'text', 14),
      col('legalName', 'Investor', 'text', 32),
      col('investorType', 'Type', 'text', 16),
      col('country', 'Country', 'text', 14),
      wide('email', 'Email', 'text', 30),
      wide('contactName', 'Contact', 'text', 22),
      col('kycStatus', 'KYC', 'text', 14),
      col('riskRating', 'Risk rating', 'text', 12),
      col('status', 'Status', 'text', 12),
      col('portfolioCount', 'Portfolios', 'number', 11),
      col('totalPortfolioValue', 'Portfolio value', 'money', 18),
      col('baseCurrency', 'Currency', 'text', 9),
      col('relationshipManager', 'Relationship manager', 'text', 22),
      wide('createdAt', 'Created', 'date', 12),
    ],
    rows: (_ctx, q) =>
      pagedSource({
        fetch: (page, pageSize) => d.investors.list({ ...q, page, pageSize }),
        map: (i) => ({
          ref: i.ref,
          legalName: i.legalName,
          investorType: label(INVESTOR_TYPE_LABELS, i.investorType),
          country: i.country,
          email: i.email,
          contactName: i.contactName,
          kycStatus: label(KYC_STATUS_LABELS, i.kycStatus),
          riskRating: i.riskRating ? titleCase(i.riskRating) : null,
          status: titleCase(i.status),
          portfolioCount: i.portfolioCount,
          totalPortfolioValue: i.totalPortfolioValue,
          baseCurrency: i.baseCurrency,
          relationshipManager: i.relationshipManager,
          createdAt: i.createdAt,
        }),
      }),
  };

  const onboarding: ExportDataset<QueryOf<typeof onboardingQuery>> = {
    key: 'onboarding',
    title: 'Onboarding applications',
    description: 'Every investor application with status, case state, submission date, risk indicator, reviewer and readiness, filtered as the queue on the page.',
    permission: P.ONBOARDING_READ,
    query: onboardingQuery,
    columns: [
      col('reference', 'Reference', 'text', 16),
      col('status', 'Status', 'text', 20),
      col('caseState', 'Case state', 'text', 11),
      col('legalName', 'Applicant', 'text', 32),
      col('investorType', 'Type', 'text', 16),
      col('country', 'Country', 'text', 14),
      wide('contactName', 'Contact', 'text', 22),
      wide('contactEmail', 'Contact email', 'text', 30),
      col('riskIndicator', 'Risk indicator', 'text', 12),
      col('riskFlags', 'Declaration flags', 'text', 30),
      col('submittedAt', 'Submitted', 'datetime', 20),
      wide('lastSavedAt', 'Last saved', 'datetime', 20),
      col('assignedReviewer', 'Reviewer', 'text', 20),
      col('readinessScore', 'Readiness', 'percent', 11),
      col('missingCount', 'Blockers', 'number', 10),
    ],
    rows: (_ctx, q) =>
      wholeSource(
        async () => {
          // the queue and the search are applied here, over every application, exactly as the page applies them in the browser
          const needle = q.q?.trim().toLowerCase();
          const { queue, q: _search, ...rest } = q;
          const all = await loadAll((page, pageSize) => d.applications.list({ ...rest, page, pageSize }));
          return all.filter(
            (a) =>
              (!queue || inQueue(a, queue)) &&
              (!needle || [a.legalName, a.reference, a.assignedReviewer, a.contactName, a.contactEmail, a.country, a.investorType ? INVESTOR_TYPE_LABELS[a.investorType] : null].some((v) => (v ?? '').toLowerCase().includes(needle))),
          );
        },
        (a) => ({
          reference: a.reference,
          status: label(APPLICATION_STATUS_LABELS, a.status),
          caseState: caseState(a),
          legalName: a.legalName,
          investorType: a.investorType ? label(INVESTOR_TYPE_LABELS, a.investorType) : null,
          country: a.country,
          contactName: a.contactName,
          contactEmail: a.contactEmail,
          riskIndicator: riskLevel(flagsOf(a)),
          riskFlags: joinParts(flagsOf(a)),
          submittedAt: a.submittedAt,
          lastSavedAt: a.lastSavedAt,
          assignedReviewer: a.assignedReviewer,
          readinessScore: a.readinessScore,
          missingCount: a.missingCount,
        }),
      ),
  };

  return [investors, onboarding];
}
