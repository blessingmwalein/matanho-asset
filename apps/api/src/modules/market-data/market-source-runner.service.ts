import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MarketSyncService } from './market-sync.service';

const CHECK_INTERVAL_MS = 60_000;
const OFF = ['false', '0', 'off', 'no'];
/** `MARKET_DATA_SYNC_RUNNER=false` (or the older `MARKET_DATA_AF_SYNC_RUNNER=false`) switches this process's scheduler off, for example a second API instance or a throwaway test build. */
const runnerEnabled = () => ![process.env.MARKET_DATA_SYNC_RUNNER, process.env.MARKET_DATA_AF_SYNC_RUNNER].some((v) => OFF.includes((v ?? 'true').trim().toLowerCase()));

/**
 * In-process scheduler of the market data sources. It checks once a minute and starts a run only when the stored schedule is due (default:
 * weekdays 16:30 Africa/Harare, on unless an administrator paused it). Several instances may run this: the lock row in the database lets
 * exactly one run at a time, and the stored "last scheduled run" stops a second instance from starting the same day's run again.
 */
@Injectable()
export class MarketSourceRunner implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('MarketSourceRunner');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly sync: MarketSyncService) {}

  onModuleInit(): void {
    if (!runnerEnabled()) {
      this.log.log('Market data scheduler disabled (MARKET_DATA_SYNC_RUNNER=false)');
      return;
    }
    this.timer = setInterval(() => void this.tick(), CHECK_INTERVAL_MS);
    this.timer.unref();
    this.log.log(`Market data scheduler started: due-check every ${CHECK_INTERVAL_MS / 1000}s`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (await this.sync.runScheduledIfDue()) this.log.log('Scheduled market data run executed');
    } catch (e) {
      this.log.error(`Scheduled market data tick failed: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }
}
