import { PORTFOLIO_STATUS_LABELS, type PortfolioStatus } from '@nexus/shared';
import { StatusChip } from '@/components/os/os-ui';
import { SimpleStatus } from '@/components/nx/status';

/** Portfolio status: a SETUP portfolio shows an amber "In setup" tag (not tradable); the other statuses keep their dot + label. */
export function PortfolioStatusTag({ status }: { status: PortfolioStatus }) {
  if (status === 'SETUP') {
    return (
      <span title={PORTFOLIO_STATUS_LABELS.SETUP}>
        <StatusChip tone="amber" className="h-[24px] px-[10px] text-[12px]">
          In setup
        </StatusChip>
      </span>
    );
  }
  return <SimpleStatus value={status} />;
}
