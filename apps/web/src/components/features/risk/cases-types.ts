import type { CaseSeverity, CaseStatus, CaseType } from '@nexus/shared';

export interface ComplianceCaseRow {
  id: string;
  ref: string;
  type: CaseType;
  typeLabel: string;
  severity: CaseSeverity;
  status: CaseStatus;
  subject: string;
  detail: string | null;
  ownerId: string | null;
  ownerName: string | null;
  dueAt: string | null;
  overdue: boolean;
  resolution: string | null;
  closedAt: string | null;
  closedBy: string | null;
  /** opened by the platform from a live condition (limit breach, overdue KYC) */
  auto: boolean;
  sourceKey: string | null;
  entityType: string | null;
  entityId: string | null;
  href: string | null;
  ageDays: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CaseList {
  data: ComplianceCaseRow[];
  counts: { open: number; inReview: number; escalated: number; closed: number; active: number; overdue: number; critical: number; high: number; medium: number; low: number };
  note: string;
}

export const CASES_KEY = ['cases'] as const;
