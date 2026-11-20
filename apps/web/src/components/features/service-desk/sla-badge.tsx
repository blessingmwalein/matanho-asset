import { StatusChip, type ChipTone } from '@/components/os/os-ui';
import type { RequestSummary, SlaState } from './types';

const TONE: Record<SlaState, ChipTone> = { MET: 'green', MISSED: 'amber', BREACHED: 'red', DUE_SOON: 'amber', ON_TRACK: 'blue', NONE: 'grey' };

/** Response-time clock of a request: how long until (or since) the answer was due. Computed from stored timestamps. */
export function SlaBadge({ request }: { request: Pick<RequestSummary, 'sla' | 'slaLabel' | 'status'> }) {
  const text = request.sla === 'BREACHED' ? `SLA breached · ${request.slaLabel}` : request.sla === 'DUE_SOON' ? `Due soon · ${request.slaLabel}` : request.sla === 'ON_TRACK' ? `On track · ${request.slaLabel}` : request.slaLabel;
  return <StatusChip tone={TONE[request.sla]}>{text}</StatusChip>;
}

export const STATUS_TONE: Record<RequestSummary['status'], ChipTone> = { OPEN: 'blue', IN_PROGRESS: 'violet', WAITING_CLIENT: 'amber', RESOLVED: 'green', CLOSED: 'grey' };
export const PRIORITY_TONE: Record<RequestSummary['priority'], ChipTone> = { LOW: 'grey', NORMAL: 'blue', HIGH: 'amber', URGENT: 'red' };
