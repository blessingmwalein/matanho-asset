/**
 * Single home for INDICATIVE (sample) data used by the Investment OS pages.
 * Rules (see docs/UI_CLONE.md):
 *  - Real numbers come from Prisma. Anything produced here is sample data.
 *  - A response block that contains sample data MUST be wrapped with `indicative(...)` so the UI can show the
 *    "Indicative" tag. Never mix real and sample values inside one unflagged block.
 *  - Everything here is deterministic: the same inputs always give the same output (no Math.random).
 */

export type Indicative<T extends object> = T & { indicative: true };
export const indicative = <T extends object>(v: T): Indicative<T> => ({ ...v, indicative: true });

/** FNV-1a string hash → 32-bit seed. */
export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** mulberry32 PRNG. */
export function seeded(seed: number | string): () => number {
  let a = typeof seed === 'string' ? hashSeed(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic random walk: n points starting at `start` with per-step volatility `vol` and drift. */
export function walk(seed: number | string, n: number, start: number, vol = 0.01, drift = 0): number[] {
  const rnd = seeded(seed);
  const out: number[] = [];
  let v = start;
  for (let i = 0; i < n; i++) {
    v = v * (1 + drift + (rnd() - 0.5) * 2 * vol);
    out.push(v);
  }
  return out;
}

/*
 * Policy limits are NOT sample data any more: thresholds, actions, versions and states come from the limit book
 * (modules/limits: LimitEngine / LimitsService). The former POLICY_LIMITS constant and limitState() were removed.
 */
