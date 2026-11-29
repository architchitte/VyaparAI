import { getDb } from "../lib/db";
import type { MerchantContext } from "../lib/merchant";
import { startOfToday } from "../lib/time";
import { getInventory } from "./inventory";
import { getKhataOverview } from "./khata";

const WEEK_MS = 7 * 86_400_000;

export async function getDashboardToday(merchant: MerchantContext) {
  const db = getDb();
  const now = new Date();
  const todayStart = startOfToday(now);
  const lastWeekStart = new Date(todayStart.getTime() - WEEK_MS);
  const lastWeekNow = new Date(now.getTime() - WEEK_MS);

  const [[salesRow], inv, [vendorRow], khata] = await Promise.all([
    db<{ total: number; upi: number; cash: number; count: number; last_week: number }[]>`
      select
        coalesce(sum(amount) filter (where paid_at >= ${todayStart} and paid_at <= ${now}), 0) as total,
        coalesce(sum(amount) filter (where paid_at >= ${todayStart} and paid_at <= ${now} and source <> 'cash'), 0) as upi,
        coalesce(sum(amount) filter (where paid_at >= ${todayStart} and paid_at <= ${now} and source = 'cash'), 0) as cash,
        count(*) filter (where paid_at >= ${todayStart} and paid_at <= ${now})::int as count,
        coalesce(sum(amount) filter (where paid_at >= ${lastWeekStart} and paid_at <= ${lastWeekNow}), 0) as last_week
      from transactions
      where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone and paid_at >= ${lastWeekStart}`,
    getInventory(merchant.id),
    db<{ n: number }[]>`select count(*)::int as n from suppliers where merchant_id = ${merchant.id} and not archived`,
    getKhataOverview(merchant.id, { sort: "oldest" }),
  ]);

  const total = Number(salesRow!.total);
  const lastWeek = Number(salesRow!.last_week);
  const changePct = lastWeek > 0 ? Math.round(((total - lastWeek) / lastWeek) * 1000) / 10 : null;

  const lowList = inv.items.filter((i) => i.status === "low");
  const deadCount = inv.items.filter((i) => i.status === "dead").length;

  return {
    sales: {
      total,
      upi: Number(salesRow!.upi),
      cash: Number(salesRow!.cash),
      count: salesRow!.count,
      changePct,
    },
    inventory: {
      items: inv.items.length,
      low: lowList.length,
      dead: deadCount,
      lowItems: lowList.map((i) => ({ id: i.id, name: i.name, stock: i.stock, unit: i.unit })),
    },
    vendors: { count: vendorRow!.n },
    khata: {
      totalDue: khata.totalDue,
      overdueCount: khata.customers.filter((c) => c.isOld).length,
    },
  };
}
