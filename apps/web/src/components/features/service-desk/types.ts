export type WorkCategory = 'money' | 'publications' | 'requests' | 'signatures' | 'kyc';
export type WorkDot = 'red' | 'amber' | 'blue' | 'grey';

export interface WorkItem {
  id: string;
  category: WorkCategory;
  dot: WorkDot;
  urgent: boolean;
  title: string;
  detail: string;
  due: string;
  href: string;
}

export interface ServiceInvestor {
  id: string;
  ref: string;
  name: string;
  initials: string;
  mandate: string;
  manager: string | null;
  next: { label: string; when: string };
  state: string;
  urgency: number;
}

/** GET /insights/service-desk */
export interface ServiceDeskData {
  asOf: string;
  kpis: {
    needsAction: { total: number; money: number; docs: number; kyc: number; requests: number; signatures: number };
    moneyIn: { amount: string; count: number };
    moneyOut: { amount: string; count: number };
    publicationQueue: { count: number; draft: number; approved: number };
    openRequests: { count: number; oldestAge: string | null; breached: number; dueSoon: number; unassigned: number };
    sla: { windowDays: number; requests: number; judged: number; withinSlaPct: number | null; medianFirstResponseHours: number | null; breached: number; dueSoon: number };
    signatures: { pending: number; dueSoon: number };
    serviceRisk: { count: number; overdue: number; expiring: number };
  };
  work: WorkItem[];
  investors: ServiceInvestor[];
}

export interface InvestorPick {
  id: string;
  ref: string;
  name: string;
}

export type SlaState = 'MET' | 'MISSED' | 'BREACHED' | 'DUE_SOON' | 'ON_TRACK' | 'NONE';

/** GET /service-desk/requests */
export interface RequestSummary {
  id: string;
  ref: string;
  subject: string;
  category: string | null;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  priorityLabel: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'WAITING_CLIENT' | 'RESOLVED' | 'CLOSED';
  statusLabel: string;
  investor: { id: string; ref: string; name: string };
  ownerId: string | null;
  owner: { id: string; name: string } | null;
  slaDueAt: string | null;
  sla: SlaState;
  slaLabel: string;
  firstResponseAt: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  messageCount: number;
  lastMessage: { at: string; authorType: 'INVESTOR' | 'STAFF'; internal: boolean; preview: string } | null;
}
export interface RequestList {
  data: RequestSummary[];
  counts: Record<string, number>;
}
/** GET /service-desk/requests/:id */
export interface RequestDetail extends RequestSummary {
  createdBy: string | null;
  messages: Array<{ id: string; authorType: 'INVESTOR' | 'STAFF'; authorName: string; internal: boolean; body: string; createdAt: string }>;
}
export interface OwnerOption {
  id: string;
  name: string;
}

/** GET /service-desk/signatures */
export interface SignatureRow {
  id: string;
  ref: string;
  investor: { id: string; ref: string; name: string };
  title: string;
  instructions: string | null;
  document: { id: string; ref: string; title: string } | null;
  status: 'PENDING' | 'SIGNED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
  statusLabel: string;
  requestedBy: string | null;
  dueAt: string | null;
  signedBy: string | null;
  signedName: string | null;
  signedAt: string | null;
  declinedReason: string | null;
  createdAt: string;
}
export interface SignatureList {
  data: SignatureRow[];
  counts: Record<string, number>;
  notice: string;
}
