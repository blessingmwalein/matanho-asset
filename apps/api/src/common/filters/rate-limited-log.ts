import type { Logger } from '@nestjs/common';

/**
 * Application-log lines that an anonymous caller can trigger at will (a 401 for a missing or invalid token, a login with an unknown
 * email) must not become a flood, and must not become audit rows either (audit defect D10). This lets one line per key through per
 * window and counts the rest; the next line that gets through reports how many were suppressed.
 */
export class RateLimitedLog {
  private readonly seen = new Map<string, { at: number; suppressed: number }>();

  constructor(
    private readonly log: Logger,
    private readonly windowMs = 60_000,
    private readonly maxKeys = 2_000,
  ) {}

  warn(key: string, message: string): void {
    const now = Date.now();
    const entry = this.seen.get(key);
    if (entry && now - entry.at < this.windowMs) {
      entry.suppressed += 1;
      return;
    }
    const suppressed = entry?.suppressed ?? 0;
    this.log.warn(suppressed > 0 ? `${message} (+${suppressed} similar in the last ${Math.round(this.windowMs / 1000)}s)` : message);
    this.seen.set(key, { at: now, suppressed: 0 });
    if (this.seen.size > this.maxKeys) {
      // drop expired keys; if the map is still too big (an attack with many distinct keys), start over
      for (const [k, v] of this.seen) if (now - v.at >= this.windowMs) this.seen.delete(k);
      if (this.seen.size > this.maxKeys) this.seen.clear();
    }
  }
}
