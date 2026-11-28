/**
 * Asia/Kolkata (IST, UTC+5:30, no DST) helpers. Every "today" / "this month" boundary in the
 * API comes from here, never from UTC dates.
 */

export const IST_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

type IstParts = { year: number; month: number; day: number; hour: number; minute: number };

/** Wall-clock parts of an instant in IST (month is 0-based). */
export function istParts(at: Date = new Date()): IstParts {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    day: ist.getUTCDate(),
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes(),
  };
}

/** Instant of IST midnight, `days` days before the IST day of `now`. */
export function startOfDay(days = 0, now: Date = new Date()): Date {
  const p = istParts(now);
  return new Date(Date.UTC(p.year, p.month, p.day - days) - IST_OFFSET_MS);
}

/** Instant of IST midnight today. */
export function startOfToday(now: Date = new Date()): Date {
  return startOfDay(0, now);
}

/** Instant of IST midnight on the 1st of the current IST month. */
export function startOfMonth(now: Date = new Date()): Date {
  const p = istParts(now);
  return new Date(Date.UTC(p.year, p.month, 1) - IST_OFFSET_MS);
}

/** Whole IST calendar days between `at` and `now` (0 = same IST day). */
export function daysAgo(at: Date, now: Date = new Date()): number {
  return Math.round((startOfToday(now).getTime() - startOfToday(at).getTime()) / DAY_MS);
}

/** Whole minutes since `at`. */
export function minutesAgo(at: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
}

/** "just now", "2 min ago", "3 hr ago", "yesterday", "5 days ago". */
export function formatAgo(at: Date, now: Date = new Date()): string {
  const mins = minutesAgo(at, now);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const days = daysAgo(at, now);
  if (days === 0) return `${Math.floor(mins / 60)} hr ago`;
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/** "YYYY-MM-DD" of the IST day. */
export function istDate(at: Date = new Date()): string {
  const p = istParts(at);
  return new Date(Date.UTC(p.year, p.month, p.day)).toISOString().slice(0, 10);
}
