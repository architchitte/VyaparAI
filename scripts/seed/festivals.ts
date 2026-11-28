import type { IstClock } from "./time";

export type FestivalRow = { name: string; date: string };
export type BoostRow = { festival: string; category: string; multiplier: number; days_before: number };

/** Answers "is day X inside a festival window?" using the festivals / festival_boosts tables. */
export class FestivalCalendar {
  private readonly festivalDays: Array<{ name: string; daysAgo: number }>;

  constructor(
    festivals: FestivalRow[],
    private readonly boosts: BoostRow[],
    clock: IstClock,
  ) {
    this.festivalDays = festivals.map((f) => ({ name: f.name, daysAgo: clock.daysAgoOf(f.date) }));
  }

  /** True when the day is within the `days` days before any festival. */
  isPreFestival(daysAgo: number, days = 7): boolean {
    return this.festivalDays.some((f) => daysAgo > f.daysAgo && daysAgo <= f.daysAgo + days);
  }

  /** Largest festival_boosts multiplier active for a category on that day (1 if none). */
  boost(category: string, daysAgo: number): number {
    let best = 1;
    for (const b of this.boosts) {
      if (b.category !== category) continue;
      for (const f of this.festivalDays) {
        if (f.name !== b.festival) continue;
        if (daysAgo > f.daysAgo && daysAgo <= f.daysAgo + b.days_before) {
          best = Math.max(best, b.multiplier);
        }
      }
    }
    return best;
  }
}
