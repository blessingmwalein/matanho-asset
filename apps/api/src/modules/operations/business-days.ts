/** Date arithmetic for settlement dates. Pure functions on UTC-midnight dates (the @db.Date convention used across the API). */
const DAY = 86_400_000;

/** `date` plus `n` business days (Saturday and Sunday are skipped; public holidays are not modelled). n = 0 returns the same day. */
export function addBusinessDays(date: Date, n: number): Date {
  let d = new Date(date.getTime());
  let left = Math.max(0, Math.floor(n));
  while (left > 0) {
    d = new Date(d.getTime() + DAY);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) left -= 1;
  }
  return d;
}

/** Business days (Mon-Fri) from `from` up to and including `to` (negative when `to` is earlier). */
export function businessDaysBetween(from: Date, to: Date): number {
  if (to.getTime() === from.getTime()) return 0;
  const sign = to > from ? 1 : -1;
  let a = sign === 1 ? from : to;
  const b = sign === 1 ? to : from;
  let count = 0;
  while (a < b) {
    a = new Date(a.getTime() + DAY);
    const dow = a.getUTCDay();
    if (dow !== 0 && dow !== 6) count += 1;
  }
  return count * sign;
}
