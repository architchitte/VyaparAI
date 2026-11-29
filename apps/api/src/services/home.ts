import { getDb } from "../lib/db";
import type { MerchantContext } from "../lib/merchant";
import { istDate, istParts, startOfDay, startOfToday } from "../lib/time";
import { listPayments, type PaymentView } from "./transactions";

const WEEK_MS = 7 * 86_400_000;

export type HomeSummary = {
  merchant: { id: string; shopName: string; ownerName: string };
  todaySales: number;
  todayPaymentsCount: number;
  /** % change vs the same weekday last week, up to the same time of day. null if no baseline. */
  changeVsSameWeekdayLastWeek: number | null;
  sameWeekdayLastWeekSales: number;
  sparkline: {
    /** Sales per IST hour today, from 07:00 to the current hour. */
    today: Array<{ hour: number; amount: number }>;
    /** Sales per IST day for the last 7 days including today. */
    last7Days: Array<{ date: string; amount: number }>;
  };
  latestPayments: Array<Pick<PaymentView, "id" | "name" | "isWalkIn" | "amount" | "minutesAgo" | "ago">>;
  pendingSuggestions: number;
};

export async function getHomeSummary(merchant: MerchantContext): Promise<HomeSummary> {
  const db = getDb();
  const now = new Date();
  const todayStart = startOfToday(now);
  const weekStart = startOfDay(6, now);
  const lastWeekStart = new Date(todayStart.getTime() - WEEK_MS);
  const lastWeekNow = new Date(now.getTime() - WEEK_MS);

  const [[totals], hourly, daily, latest, [pending]] = await Promise.all([
    db<{ today: number; today_n: number; last_week: number }[]>`
      select
        coalesce(sum(amount) filter (where paid_at >= ${todayStart} and paid_at <= ${now}), 0) as today,
        count(*) filter (where paid_at >= ${todayStart} and paid_at <= ${now})::int as today_n,
        coalesce(sum(amount) filter (where paid_at >= ${lastWeekStart} and paid_at <= ${lastWeekNow}), 0) as last_week
      from transactions
      where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone and paid_at >= ${lastWeekStart}`,
    db<{ hour: number; amount: number }[]>`
      select extract(hour from paid_at at time zone 'Asia/Kolkata')::int as hour, sum(amount) as amount
      from transactions
      where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone and paid_at >= ${todayStart} and paid_at <= ${now}
      group by 1`,
    db<{ date: string; amount: number }[]>`
      select to_char((paid_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as date, sum(amount) as amount
      from transactions
      where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone and paid_at >= ${weekStart} and paid_at <= ${now}
      group by 1`,
    listPayments(merchant.id, { limit: 3 }),
    db<{ n: number }[]>`select count(*)::int as n from proposals where merchant_id = ${merchant.id} and status = 'pending'`,
  ]);

  const byHour = new Map(hourly.map((h) => [h.hour, Number(h.amount)]));
  const currentHour = istParts(now).hour;
  const today = [];
  for (let hour = Math.min(7, currentHour); hour <= currentHour; hour++) today.push({ hour, amount: byHour.get(hour) ?? 0 });

  const byDate = new Map(daily.map((d) => [d.date, Number(d.amount)]));
  const last7Days = [];
  for (let d = 6; d >= 0; d--) {
    const date = istDate(startOfDay(d, now));
    last7Days.push({ date, amount: byDate.get(date) ?? 0 });
  }

  const todaySales = Number(totals!.today);
  const lastWeek = Number(totals!.last_week);
  return {
    merchant: { id: merchant.id, shopName: merchant.shopName, ownerName: merchant.ownerName },
    todaySales,
    todayPaymentsCount: totals!.today_n,
    changeVsSameWeekdayLastWeek: lastWeek > 0 ? Math.round(((todaySales - lastWeek) / lastWeek) * 1000) / 10 : null,
    sameWeekdayLastWeekSales: lastWeek,
    sparkline: { today, last7Days },
    latestPayments: latest.transactions.map(({ id, name, isWalkIn, amount, minutesAgo, ago }) => ({
      id, name, isWalkIn, amount, minutesAgo, ago,
    })),
    pendingSuggestions: pending!.n,
  };
}

/** Today's sales vs the same weekday last week (same time of day), in one query (voice answers). */
export async function getSalesSnapshot(merchantId: string) {
  const now = new Date();
  const todayStart = startOfToday(now);
  const lastWeekStart = new Date(todayStart.getTime() - WEEK_MS);
  const lastWeekNow = new Date(now.getTime() - WEEK_MS);
  const [row] = await getDb()<{ today: number; today_n: number; last_week: number }[]>`
    select
      coalesce(sum(amount) filter (where paid_at >= ${todayStart} and paid_at <= ${now}), 0) as today,
      count(*) filter (where paid_at >= ${todayStart} and paid_at <= ${now})::int as today_n,
      coalesce(sum(amount) filter (where paid_at >= ${lastWeekStart} and paid_at <= ${lastWeekNow}), 0) as last_week
    from transactions
    where merchant_id = ${merchantId} and status = 'SUCCESS' and not undone and paid_at >= ${lastWeekStart}`;
  const todaySales = Number(row!.today);
  const lastWeek = Number(row!.last_week);
  return {
    todaySales,
    todayPaymentsCount: row!.today_n,
    changeVsSameWeekdayLastWeek: lastWeek > 0 ? Math.round(((todaySales - lastWeek) / lastWeek) * 1000) / 10 : null,
  };
}
