import { DOCUMENT_SLOTS, type ApplicationStatus, type InvestorType } from '@nexus/shared';
import type { ApplicationDetail, ApplicationDoc, ApplicationRow } from './types';

/* ──────────────────────────────────────────────────────────────────────────────
 * Pure derivations for the Onboarding & KYC workspace. Everything here is computed from what the API already
 * returns (`ApplicationRow` for the queue, `ApplicationDetail` for the open case). Nothing is invented:
 *   - "blockers" are the readiness checks that fail (documents, declarations, ownership, tax & bank, consent);
 *   - "risk" is an indicator derived from the applicant's own declarations (the investor risk rating itself is
 *     only set by the approver);
 *   - "screening" counts the four declaration answers (PEP, sanctions, adverse media, high-risk jurisdiction):
 *     it is not an external screening result and the UI says so.
 * ────────────────────────────────────────────────────────────────────────────── */

export const TYPE_SHORT: Record<InvestorType, string> = {
  INSTITUTIONAL: 'Institutional',
  PENSION_FUND: 'Pension fund',
  CORPORATE_TREASURY: 'Corporate',
  FAMILY_OFFICE: 'Family office',
  TRUST_FOUNDATION: 'Trust',
  FUND_VEHICLE: 'Fund vehicle',
  INDIVIDUAL_HNW: 'Individual',
};
export const typeShort = (t: InvestorType | null | undefined) => (t ? TYPE_SHORT[t] : 'Applicant');

/** "Chipo Dube" -> "C. Dube" */
export function shortName(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Unassigned';
  if (parts.length === 1) return parts[0]!;
  return `${parts[0]![0]!.toUpperCase()}. ${parts[parts.length - 1]}`;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ── Case facts (shared by queue rows and the open case) ───────────────────── */
export interface CaseFacts {
  status: ApplicationStatus;
  flags: string[];
  score: number;
  blockers: number;
}
export const factsOfRow = (r: ApplicationRow): CaseFacts => ({ status: r.status, flags: r.riskFlags ?? [], score: r.readinessScore, blockers: r.missingCount });
export const factsOfDetail = (a: ApplicationDetail): CaseFacts => ({ status: a.status, flags: a.riskFlags ?? [], score: a.readiness.score, blockers: a.readiness.missing.length });

/** Statuses where a person has to act (start the review, decide). */
export const NEEDS_ACTION: ReadonlySet<ApplicationStatus> = new Set<ApplicationStatus>(['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW']);
const OPEN: ReadonlySet<ApplicationStatus> = new Set<ApplicationStatus>(['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'INFORMATION_REQUESTED']);

export type CaseState = 'action' | 'ready' | 'waiting' | 'approved' | 'rejected';
export function caseState(f: CaseFacts): CaseState {
  if (f.status === 'APPROVED') return 'approved';
  if (f.status === 'REJECTED') return 'rejected';
  if (f.status === 'DRAFT' || f.status === 'INFORMATION_REQUESTED') return 'waiting';
  return f.blockers === 0 ? 'ready' : 'action';
}
export const STATE_LABEL: Record<CaseState, string> = { action: 'Action', ready: 'Ready', waiting: 'Waiting', approved: 'Approved', rejected: 'Rejected' };

/* ── Risk and screening ─────────────────────────────────────────────────────── */
export type RiskLevel = 'Low' | 'Medium' | 'High';
const SCREENING_FLAG = /^(PEP|Sanctions|Adverse media|Enhanced-risk)/i;
const SEVERE_FLAG = /^(PEP|Sanctions)/i;

export const screeningFlags = (flags: readonly string[]) => flags.filter((f) => SCREENING_FLAG.test(f));
export const isEnhanced = (flags: readonly string[]) => screeningFlags(flags).length > 0;
export function riskLevel(flags: readonly string[]): RiskLevel {
  if (flags.some((f) => SEVERE_FLAG.test(f)) || flags.length >= 3) return 'High';
  return flags.length > 0 ? 'Medium' : 'Low';
}
export const isEdd = (flags: readonly string[]) => isEnhanced(flags) || riskLevel(flags) === 'High';
export const RISK_NOTE = 'Indicator derived from the applicant’s own declarations. The investor risk rating is set by the approver.';

/* ── Queue filter ───────────────────────────────────────────────────────────── */
export type QueueFilter = 'needs' | 'ready' | 'edd' | 'waiting' | 'decided' | 'all';
export const FILTER_LABELS: Record<QueueFilter, string> = {
  needs: 'Needs action',
  ready: 'Ready to approve',
  edd: 'High risk / EDD',
  waiting: 'Waiting on applicant',
  decided: 'Decided',
  all: 'All cases',
};
export const FILTER_ORDER: QueueFilter[] = ['needs', 'ready', 'edd', 'waiting', 'decided', 'all'];

export function matchesFilter(f: CaseFacts, filter: QueueFilter): boolean {
  switch (filter) {
    case 'needs':
      return NEEDS_ACTION.has(f.status);
    case 'ready':
      return NEEDS_ACTION.has(f.status) && f.blockers === 0;
    case 'edd':
      return OPEN.has(f.status) && isEdd(f.flags);
    case 'waiting':
      return f.status === 'INFORMATION_REQUESTED' || f.status === 'DRAFT';
    case 'decided':
      return f.status === 'APPROVED' || f.status === 'REJECTED';
    default:
      return true;
  }
}

/** People first: cases that need a person, then those waiting on the applicant, then decided ones. The API order (most recent first) is kept inside each group. */
const PRIORITY: Record<ApplicationStatus, number> = { SUBMITTED: 0, RESUBMITTED: 0, UNDER_REVIEW: 0, INFORMATION_REQUESTED: 1, DRAFT: 1, APPROVED: 2, REJECTED: 2 };
export const sortQueue = (rows: ApplicationRow[]) => rows.map((r, i) => ({ r, i })).sort((a, b) => PRIORITY[a.r.status] - PRIORITY[b.r.status] || a.i - b.i).map((x) => x.r);

export function matchesSearch(r: ApplicationRow, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [r.legalName, r.reference, r.assignedReviewer, r.contactName, r.contactEmail, r.country, typeShort(r.investorType)].some((v) => (v ?? '').toLowerCase().includes(needle));
}

/* ── Next action ────────────────────────────────────────────────────────────── */
export function nextAction(f: CaseFacts, extra?: { missing?: string[]; investorRef?: string | null }): string {
  switch (f.status) {
    case 'DRAFT':
      return 'Applicant has not submitted the application';
    case 'INFORMATION_REQUESTED':
      return 'Waiting for the applicant to answer the information request';
    case 'SUBMITTED':
    case 'RESUBMITTED':
      return f.blockers > 0 ? `Start the review, then resolve ${plural(f.blockers, 'open item')}` : 'Start the review';
    case 'UNDER_REVIEW': {
      if (f.blockers > 0) {
        const m = extra?.missing ?? [];
        if (m.length) return `Resolve: ${m.slice(0, 2).join(' · ')}${m.length > 2 ? ` · +${m.length - 2} more` : ''}`;
        return `Resolve ${plural(f.blockers, 'open readiness item')}`;
      }
      return isEnhanced(f.flags) ? 'Review the flagged declarations, then approve or reject' : 'Approve and create the investor record';
    }
    case 'APPROVED':
      return extra?.investorRef ? `Set up the portfolio mandate for ${extra.investorRef}` : 'Approved';
    case 'REJECTED':
      return 'Rejected, reopen the case to continue';
    default:
      return '—';
  }
}

/** Tone of the progress bar: blue to teal once most controls are met, amber to orange while they are not. */
export const barGradient = (score: number) => (score >= 75 ? 'linear-gradient(90deg,#2358ee,#08a8ba)' : 'linear-gradient(90deg,#e8a21f,#e0642a)');

/* ── Screening (declaration answers) ────────────────────────────────────────── */
type Answer = 'NO' | 'YES' | 'UNKNOWN';
export const SCREENING_QUESTIONS = [
  { key: 'pep', label: 'Politically exposed person (PEP)', short: 'PEP' },
  { key: 'sanctions', label: 'Sanctions exposure', short: 'Sanctions' },
  { key: 'adverseMedia', label: 'Adverse media / legal matters', short: 'Adverse media' },
  { key: 'highRiskJurisdiction', label: 'High-risk jurisdiction nexus', short: 'High-risk jurisdiction' },
] as const;

export interface ScreeningModel {
  answers: Array<{ key: string; label: string; short: string; value: Answer | undefined }>;
  answered: number;
  clear: number;
  flagged: string[];
  percent: number;
  label: 'Clear' | 'Enhanced review' | 'Awaiting declarations';
  tone: 'green' | 'amber' | 'grey';
}
export function screeningModel(app: ApplicationDetail): ScreeningModel {
  const d = app.declaration;
  const p = app.payload;
  const answers = SCREENING_QUESTIONS.map((q) => ({ ...q, value: ((d?.[q.key] ?? p[q.key]) as Answer | undefined) }));
  const answered = answers.filter((a) => a.value).length;
  const clear = answers.filter((a) => a.value === 'NO').length;
  const flaggedAnswers = answers.filter((a) => a.value === 'YES' || a.value === 'UNKNOWN').map((a) => a.short);
  const enhanced = flaggedAnswers.length > 0 || isEnhanced(app.riskFlags ?? []);
  const label: ScreeningModel['label'] = enhanced ? 'Enhanced review' : answered === SCREENING_QUESTIONS.length ? 'Clear' : 'Awaiting declarations';
  return {
    answers,
    answered,
    clear,
    flagged: flaggedAnswers,
    percent: Math.round((clear / SCREENING_QUESTIONS.length) * 100),
    label,
    tone: label === 'Clear' ? 'green' : label === 'Enhanced review' ? 'amber' : 'grey',
  };
}

/* ── Evidence (document slots + uploads) ────────────────────────────────────── */
export interface EvidenceItem {
  key: string;
  title: string;
  help: string | null;
  required: boolean;
  slotId: string | null;
  /** latest usable upload */
  doc: ApplicationDoc | null;
  /** latest upload that was rejected (when no usable one exists) */
  rejected: ApplicationDoc | null;
}

const newestFirst = (a: ApplicationDoc, b: ApplicationDoc) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0);

export function buildEvidence(app: ApplicationDetail): EvidenceItem[] {
  const slotIds = new Set(DOCUMENT_SLOTS.map((s) => s.id));
  const bySlot = new Map<string, ApplicationDoc[]>();
  const extras: ApplicationDoc[] = [];
  for (const d of app.documents) {
    if (d.requirementKey && slotIds.has(d.requirementKey)) bySlot.set(d.requirementKey, [...(bySlot.get(d.requirementKey) ?? []), d]);
    else extras.push(d);
  }
  const items: EvidenceItem[] = DOCUMENT_SLOTS.map((s) => {
    const docs = (bySlot.get(s.id) ?? []).slice().sort(newestFirst);
    const doc = docs.find((d) => d.status !== 'REJECTED') ?? null;
    return { key: s.id, title: s.title, help: s.help, required: s.required, slotId: s.id, doc, rejected: doc ? null : (docs[0] ?? null) };
  });
  for (const d of extras.slice().sort(newestFirst)) {
    const rejected = d.status === 'REJECTED';
    items.push({ key: d.id, title: d.title, help: null, required: false, slotId: null, doc: rejected ? null : d, rejected: rejected ? d : null });
  }
  return items;
}

export function evidenceCounts(items: EvidenceItem[]) {
  const required = items.filter((i) => i.required);
  const receivedRequired = required.filter((i) => i.doc).length;
  return { requiredTotal: required.length, requiredReceived: receivedRequired, receivedTotal: items.filter((i) => i.doc).length, missingRequired: required.filter((i) => !i.doc) };
}

/** Short file-type tile text for the evidence cards. */
export function fileTag(doc: ApplicationDoc | null): string {
  const v = doc?.versions.find((x) => x.versionNo === doc.currentVersionNo) ?? doc?.versions[0];
  const name = v?.fileName?.toLowerCase() ?? '';
  const mime = v?.mimeType ?? '';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'PDF';
  if (mime.startsWith('image/')) return 'IMG';
  if (mime.includes('sheet') || mime.includes('excel') || name.endsWith('.csv') || name.endsWith('.xlsx')) return 'XLS';
  return 'DOC';
}

/* ── Timeline (notes + audit history) ───────────────────────────────────────── */
export interface TimelineEntry {
  id: string;
  title: string;
  body?: string;
  actor?: string | null;
  at: string;
  tone: 'info' | 'success' | 'danger' | 'warning' | 'neutral';
}

const NOTE_TITLE = { NOTE: 'Internal note', INFO_REQUEST: 'Information requested', DECISION: 'Decision recorded', APPLICANT_RESPONSE: 'Applicant response' } as const;
const NOTE_TONE = { NOTE: 'neutral', INFO_REQUEST: 'warning', DECISION: 'info', APPLICANT_RESPONSE: 'success' } as const;
const ACTION_TITLE: Record<string, string> = {
  APPLICATION_DRAFT_CREATED: 'Draft created',
  APPLICATION_STAFF_DRAFT_CREATED: 'Draft created by staff',
  APPLICATION_SUBMITTED: 'Application submitted',
  APPLICATION_RESUBMITTED: 'Application resubmitted by the applicant',
  APPLICATION_REVIEW_STARTED: 'Review started',
  APPLICATION_NOTE_ADDED: 'Internal note added',
  APPLICATION_INFO_REQUESTED: 'Information requested',
  APPLICATION_APPROVED: 'Application approved',
  APPLICATION_REJECTED: 'Application rejected',
  APPLICATION_REOPENED: 'Application reopened',
};
/** Actions that already have a note written in the same transaction (the note carries the text). */
const NOTED_ACTIONS = new Set(['APPLICATION_NOTE_ADDED', 'APPLICATION_INFO_REQUESTED', 'APPLICATION_APPROVED', 'APPLICATION_REJECTED', 'APPLICATION_REOPENED']);

const humanise = (action: string) => {
  const s = action.toLowerCase().replace(/^application_/, '').replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function buildTimeline(app: ApplicationDetail): TimelineEntry[] {
  const noteTimes = app.notes.map((n) => new Date(n.createdAt).getTime());
  const entries: TimelineEntry[] = app.notes.map((n) => ({
    id: `note-${n.id}`,
    title: NOTE_TITLE[n.kind],
    body: n.body,
    actor: n.authorName ?? (n.kind === 'APPLICANT_RESPONSE' ? 'Applicant' : null),
    at: n.createdAt,
    tone: NOTE_TONE[n.kind],
  }));
  for (const h of app.history) {
    const t = new Date(h.at).getTime();
    if (NOTED_ACTIONS.has(h.action) && noteTimes.some((nt) => Math.abs(nt - t) < 60_000)) continue;
    entries.push({
      id: `audit-${h.id}`,
      title: ACTION_TITLE[h.action] ?? humanise(h.action),
      actor: h.actor,
      at: h.at,
      tone: /REJECT/.test(h.action) ? 'danger' : /APPROVED/.test(h.action) ? 'success' : 'neutral',
    });
  }
  return entries.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

/* ── Dates (Central Africa Time, the platform's operating zone) ─────────────── */
const TZ = 'Africa/Harare';
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

/** "Today 10:42", "Yesterday 18:03", "12 Nov 10:42". Call only after mount (data is client-fetched, so this is true for every caller). */
export function whenLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const k = dayKey(d);
  if (k === dayKey(new Date())) return `Today ${hm(d)}`;
  if (k === dayKey(new Date(Date.now() - 86_400_000))) return `Yesterday ${hm(d)}`;
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' }).format(d)} ${hm(d)}`;
}
export function whenTitle(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(d)}, ${hm(d)} CAT`;
}
