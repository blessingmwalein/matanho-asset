import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SchedulesService } from './schedules.service';

/** How often the runner looks for due schedules. */
export const SCHEDULER_INTERVAL_MS = 5 * 60_000;

/** `SCHEDULER_ENABLED=false` (or 0 / off / no) switches the in-process scheduler off. It is on by default. */
export const schedulerEnabled = () => !['false', '0', 'off', 'no'].includes((process.env.SCHEDULER_ENABLED ?? 'true').trim().toLowerCase());

/**
 * Dependency-free in-process scheduler: one `setInterval`, cleared on shutdown and `unref`'d so it never keeps a process
 * (for example the seed script) alive. There is NO run at boot: the first look is one interval after start, and it only
 * touches schedules whose `nextRunAt` has passed. A tick never throws, and overlapping ticks are skipped. Several API
 * instances may run it at once: `SchedulesService.processDue` claims each occurrence atomically, so a report is made once.
 */
@Injectable()
export class ScheduleRunner implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('ScheduleRunner');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private readonly schedules: SchedulesService) {}

  onModuleInit(): void {
    if (!schedulerEnabled()) {
      this.log.log('Report scheduler disabled (SCHEDULER_ENABLED=false)');
      return;
    }
    this.timer = setInterval(() => void this.tick(), SCHEDULER_INTERVAL_MS);
    this.timer.unref();
    this.log.log(`Report scheduler started: checking for due schedules every ${SCHEDULER_INTERVAL_MS / 60_000} minutes`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const ran = await this.schedules.processDue();
      if (ran) this.log.log(`Scheduled run complete: ${ran} report(s) generated as drafts`);
    } catch (e) {
      this.log.error(`Scheduler tick failed: ${(e as Error).message}`); // never rethrow out of a timer
    } finally {
      this.busy = false;
    }
  }
}
