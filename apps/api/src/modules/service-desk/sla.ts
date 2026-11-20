/**
 * Service desk SLA clock. The due time (`slaDueAt`) is the moment by which the team must have answered the investor
 * (hours by priority from the `servicedesk.sla` setting). It is computed from stored timestamps only.
 *
 *  MET        answered (a client-visible staff reply, or the request was resolved) on or before the due time
 *  MISSED     answered, but after the due time
 *  BREACHED   not answered yet and the due time has passed
 *  DUE_SOON   not answered yet; less than a quarter of the window (or 2 hours) left
 *  ON_TRACK   not answered yet and comfortably inside the window
 *  NONE       no due time stored
 */
export type SlaState = 'MET' | 'MISSED' | 'BREACHED' | 'DUE_SOON' | 'ON_TRACK' | 'NONE';

export const OPEN_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT'] as const;
export const isOpenStatus = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);

const HOUR = 3_600_000;

export interface SlaInput {
  createdAt: Date;
  slaDueAt: Date | null;
  status: string;
  resolvedAt: Date | null;
}

/** Earliest moment the investor was answered: first client-visible staff reply, else the resolution time. */
export function respondedAt(r: Pick<SlaInput, 'status' | 'resolvedAt'>, firstReplyAt: Date | null): Date | null {
  if (firstReplyAt) return firstReplyAt;
  return !isOpenStatus(r.status) && r.resolvedAt ? r.resolvedAt : null;
}

export function slaState(r: SlaInput, firstReplyAt: Date | null, now: Date = new Date()): SlaState {
  if (!r.slaDueAt) return 'NONE';
  const answered = respondedAt(r, firstReplyAt);
  if (answered) return answered.getTime() <= r.slaDueAt.getTime() ? 'MET' : 'MISSED';
  const left = r.slaDueAt.getTime() - now.getTime();
  if (left < 0) return 'BREACHED';
  const window = r.slaDueAt.getTime() - r.createdAt.getTime();
  return left <= Math.max(2 * HOUR, window * 0.25) ? 'DUE_SOON' : 'ON_TRACK';
}

/** Short human text for the clock: "3h overdue", "due in 5h", "due in 2d". */
export function slaLabel(r: Pick<SlaInput, 'slaDueAt'>, state: SlaState, now: Date = new Date()): string {
  if (!r.slaDueAt) return 'No target';
  if (state === 'MET') return 'Answered in time';
  if (state === 'MISSED') return 'Answered late';
  const diff = r.slaDueAt.getTime() - now.getTime();
  const abs = Math.abs(diff);
  const text = abs < 2 * HOUR ? `${Math.max(1, Math.round(abs / 60_000))}m` : abs < 48 * HOUR ? `${Math.round(abs / HOUR)}h` : `${Math.round(abs / (24 * HOUR))}d`;
  return diff < 0 ? `${text} overdue` : `due in ${text}`;
}
