/**
 * Asia/Kolkata (IST, UTC+5:30, no DST) date helpers.
 * Days are addressed as "daysAgo": 0 = today in IST, 1 = yesterday, ...
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export class IstClock {
  readonly now: Date;
  private readonly y: number;
  private readonly m: number;
  private readonly d: number;

  constructor(now: Date = new Date()) {
    this.now = now;
    const ist = new Date(now.getTime() + IST_OFFSET_MS);
    this.y = ist.getUTCFullYear();
    this.m = ist.getUTCMonth();
    this.d = ist.getUTCDate();
  }

  /** Instant for an IST wall-clock time on the given day. */
  at(daysAgo: number, hour: number, minute = 0, second = 0): Date {
    return new Date(Date.UTC(this.y, this.m, this.d - daysAgo, hour, minute, second) - IST_OFFSET_MS);
  }

  /** Instant `minutes` before now. */
  minutesAgo(minutes: number): Date {
    return new Date(this.now.getTime() - minutes * 60 * 1000);
  }

  /** 0 = Sunday ... 6 = Saturday, for the IST day. */
  weekday(daysAgo: number): number {
    return new Date(Date.UTC(this.y, this.m, this.d - daysAgo)).getUTCDay();
  }

  /** Day of month (1..31) for the IST day. */
  dayOfMonth(daysAgo: number): number {
    return new Date(Date.UTC(this.y, this.m, this.d - daysAgo)).getUTCDate();
  }

  /** "YYYY-MM-DD" for the IST day. */
  ymd(daysAgo: number): string {
    return new Date(Date.UTC(this.y, this.m, this.d - daysAgo)).toISOString().slice(0, 10);
  }

  /** daysAgo for a "YYYY-MM-DD" date (negative = in the future). */
  daysAgoOf(ymd: string): number {
    const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
    return Math.round((Date.UTC(this.y, this.m, this.d) - Date.UTC(y, m - 1, d)) / DAY_MS);
  }

  /** daysAgo of the 1st of the current IST month. */
  get monthStartDaysAgo(): number {
    return this.d - 1;
  }

  /** Minutes since IST midnight, right now. */
  get minutesIntoToday(): number {
    return Math.floor((this.now.getTime() - this.at(0, 0).getTime()) / 60000);
  }
}
