/** One UTC day in milliseconds. */
export const UTC_DAY_MS = 86_400_000;

/** Start of the UTC calendar day containing `ms`. */
export function utcDayStart(ms: number): number {
  const date = new Date(ms);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * Start of the 30-day window used by the admin overview.
 *
 * Counts today plus the previous 29 UTC calendar days, so a request at any
 * time of day sees exactly 30 daily buckets rather than a partial rolling
 * window that changes length around midnight.
 */
export function last30DaysStart(now: number = Date.now()): number {
  return utcDayStart(now) - 29 * UTC_DAY_MS;
}
