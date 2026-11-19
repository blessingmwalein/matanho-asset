export type RunState = 'due' | 'blocked' | 'scheduled';

export interface RunbookItem {
  id: string;
  at: string;
  area: 'Settlement' | 'Cash' | 'Valuation' | 'Reporting' | 'Onboarding';
  title: string;
  detail: string;
  state: RunState;
  href: string;
  ref: string | null;
}

export interface CalendarEntry {
  date: string;
  kind: 'CAPITAL_CALL' | 'DISTRIBUTION' | 'REPORTING_PERIOD';
  title: string;
  detail: string;
  overdue: boolean;
  href: string;
}

export interface OperationsInsight {
  asOf: string;
  today: string;
  kpis: {
    dueToday: { value: number; due: number; blocked: number };
    settlementExposure: { indicative: true; amount: string; unsettled: number; currency: string };
    cashDeadlines: { count: number; gross: string; currency: string; overdue: number };
    corporateActions: { indicative: true; count: number; due: number };
    closeBlockers: { value: number; openExceptions: number; packsToReview: number };
  };
  runbook: RunbookItem[];
  closeDependencies: {
    settlement: { pct: number; openExceptions: number; unreconciled: number };
    cash: { pct: number; outstanding: number; overdue: number };
    valuation: { pct: number; packsAwaitingReview: number; reviewable: number };
    accounting: { indicative: true; pct: number; note: string };
  };
  workload: { indicative: true; hours: Array<{ hour: string; active: number; completed: number; blocked: number }> };
  cashChart: { indicative: true; currency: string; events: Array<{ key: string; label: string; inflow: string; outflow: string; indicative: boolean }> };
  calendar: CalendarEntry[];
}

export interface HealthDetail {
  status: string;
  database?: string;
  storage?: string;
}
