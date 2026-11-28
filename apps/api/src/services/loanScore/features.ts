/**
 * Loan readiness FEATURES, pure (no DB): computed only from the shop's own SUCCESS payments per IST
 * day and its overdue udhaar. No name, gender, religion, caste, location or other personal attribute.
 */

export type DailyIncome = Map<string, number>; // "YYYY-MM-DD" (IST) → ₹ of SUCCESS payments

export type LoanFeatures = {
  /** Last 12 calendar months, oldest first; the current month is month-to-date. */
  monthlyIncome: Array<{ month: string; amount: number }>;
  /** Mean of the last 6 FULL months (current month excluded). */
  avgMonthlyIncome: number;
  /** 1 − coefficient of variation of the last 26 weekly totals, clamped 0–1. */
  steadiness: number;
  /** Last 3 full months vs the 3 before, in %. */
  growthPct: number;
  /** Share (0–1) of the last 90 days with ≥ 1 payment. */
  activeDays: number;
  activeDayCount: number;
  /** Sum of balances with daysOverdue > 15. */
  overdueUdhaar: number;
  /** overdueUdhaar ÷ avgMonthlyIncome. */
  udhaarRisk: number;
};

export const WINDOW = { months: 12, avgMonths: 6, weeks: 26, growthMonths: 3, activeDays: 90 } as const;

const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY_MS).toISOString().slice(0, 10);
/** "YYYY-MM" of the month `offset` months before the month of `today`. */
const monthOf = (today: string, offset: number) =>
  new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - offset, 1)).toISOString().slice(0, 7);

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** udhaarRisk from overdue ÷ income (no income + some overdue = maximum risk 1). */
export function udhaarRiskOf(overdue: number, avgMonthlyIncome: number): number {
  if (overdue <= 0) return 0;
  return avgMonthlyIncome > 0 ? round(overdue / avgMonthlyIncome, 4) : 1;
}

export function computeFeatures(input: { today: string; daily: DailyIncome; overdueUdhaar: number }): LoanFeatures {
  const { today, daily } = input;
  const byMonth = new Map<string, number>();
  for (const [date, amount] of daily) {
    if (date > today) continue;
    byMonth.set(date.slice(0, 7), (byMonth.get(date.slice(0, 7)) ?? 0) + amount);
  }
  const monthSum = (offset: number) => byMonth.get(monthOf(today, offset)) ?? 0;

  const monthlyIncome = Array.from({ length: WINDOW.months }, (_, i) => {
    const offset = WINDOW.months - 1 - i;
    return { month: monthOf(today, offset), amount: round(monthSum(offset)) };
  });

  const full = (from: number, count: number) => Array.from({ length: count }, (_, i) => monthSum(from + i));
  const avgMonthlyIncome = round(full(1, WINDOW.avgMonths).reduce((a, b) => a + b, 0) / WINDOW.avgMonths);

  // 26 full weeks ending yesterday (today is still running)
  const weeks: number[] = [];
  for (let w = 0; w < WINDOW.weeks; w++) {
    let sum = 0;
    for (let d = 0; d < 7; d++) sum += daily.get(addDays(today, -1 - w * 7 - d)) ?? 0;
    weeks.push(sum);
  }
  const mean = weeks.reduce((a, b) => a + b, 0) / weeks.length;
  const sd = Math.sqrt(weeks.reduce((a, b) => a + (b - mean) ** 2, 0) / weeks.length);
  const steadiness = mean > 0 ? round(clamp01(1 - sd / mean), 3) : 0;

  const last3 = full(1, WINDOW.growthMonths).reduce((a, b) => a + b, 0);
  const prev3 = full(1 + WINDOW.growthMonths, WINDOW.growthMonths).reduce((a, b) => a + b, 0);
  const growthPct = prev3 > 0 ? round(((last3 - prev3) / prev3) * 100, 1) : last3 > 0 ? 100 : 0;

  let activeDayCount = 0;
  for (let d = 0; d < WINDOW.activeDays; d++) if ((daily.get(addDays(today, -d)) ?? 0) > 0) activeDayCount++;

  const overdueUdhaar = round(Math.max(0, input.overdueUdhaar));
  return {
    monthlyIncome,
    avgMonthlyIncome,
    steadiness,
    growthPct,
    activeDays: round(activeDayCount / WINDOW.activeDays, 3),
    activeDayCount,
    overdueUdhaar,
    udhaarRisk: udhaarRiskOf(overdueUdhaar, avgMonthlyIncome),
  };
}
