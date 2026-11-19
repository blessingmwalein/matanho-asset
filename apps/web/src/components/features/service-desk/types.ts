export type WorkCategory = 'money' | 'publications' | 'requests' | 'kyc';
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
  notificationId?: string;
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
    needsAction: { total: number; money: number; docs: number; kyc: number; requests: number };
    moneyIn: { amount: string; count: number };
    moneyOut: { amount: string; count: number };
    publicationQueue: { count: number; draft: number; approved: number };
    openRequests: { count: number; oldestAge: string | null };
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
