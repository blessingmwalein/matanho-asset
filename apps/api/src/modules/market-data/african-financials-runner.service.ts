import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MarketDataService } from './market-data.service';

const CHECK_INTERVAL_MS = 60_000;
const runnerEnabled = () => !['false', '0', 'off', 'no'].includes((process.env.MARKET_DATA_AF_SYNC_RUNNER ?? 'true').trim().toLowerCase());

/**
 * In-process schedule runner for the AfricanFinancials source sync.
 * It checks once a minute and executes only when the persisted schedule is due.
 */
@Injectable()
export class AfricanFinancialsRunner implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AfricanFinancialsRunner');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly marketData: MarketDataService) {}

  onModuleInit(): void {
    if (!runnerEnabled()) {
      this.log.log('AfricanFinancials runner disabled (MARKET_DATA_AF_SYNC_RUNNER=false)');
      return;
    }
    this.timer = setInterval(() => void this.tick(), CHECK_INTERVAL_MS);
    this.timer.unref();
    this.log.log(`AfricanFinancials runner started: due-check every ${CHECK_INTERVAL_MS / 1000}s`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const ran = await this.marketData.runScheduledAfricanFinancialsIfDue();
      if (ran) this.log.log('AfricanFinancials scheduled sync executed');
    } catch (e) {
      this.log.error(`AfricanFinancials scheduled tick failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }
}
