/**
 * Evening briefing FACTS. Every number comes from the services the other screens use (home summary,
 * khata, proposals, restock engine), so the briefing can never disagree with them. No LLM here.
 */
import { getDb } from "../../lib/db";
import type { MerchantContext } from "../../lib/merchant";
import { istDate, startOfDay, startOfToday } from "../../lib/time";
import { getHomeSummary } from "../home";
import { getKhataOverview } from "../khata";
import { costChangePct, marginPct } from "../pricing";
import { listProposals } from "../proposals";
import { loadRestock, shortItemName } from "../restock";
import { diffDays } from "../restock/engine";
import type { BriefingFacts, TomorrowAction } from "./types";

/** A restock line whose order-by date is this close (days) becomes tomorrow's action. */
export const RESTOCK_ACTION_DAYS = 3;

const UNIT_HI: Record<string, string> = { kg: "किलो", pouch: "पाउच", roll: "रोल", packet: "पैकेट", pack: "पैकेट", tray: "ट्रे", litre: "लीटर", l: "लीटर", pcs: "पीस", piece: "पीस", bottle: "बोतल" };
const unitHi = (unit: string) => UNIT_HI[unit.toLowerCase()] ?? unit;

/** "₹2,100" (Indian grouping). */
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
/** "2,100 रुपये" for speech. */
export const rupeesSpoken = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })} रुपये`;

type TopItemRow = { name: string; category: string; revenue: number; qty: number; unit: string };

/** Item with the highest revenue since `from` (qty × sale price; item price when the row has none). */
async function topItemSince(merchantId: string, from: Date): Promise<TopItemRow | undefined> {
  const [row] = await getDb()<TopItemRow[]>`
    select i.name, i.category, i.unit,
           sum(x.qty * coalesce(x.unit_price, i.sell_price, 0)) as revenue, sum(x.qty) as qty
    from item_sales x join items i on i.id = x.item_id and i.merchant_id = x.merchant_id
    where x.merchant_id = ${merchantId} and x.sold_at >= ${from} and x.sold_at <= now()
    group by i.id, i.name, i.category, i.unit
    order by revenue desc
    limit 1`;
  return row && Number(row.revenue) > 0 ? { ...row, revenue: Number(row.revenue), qty: Number(row.qty) } : undefined;
}

/** Tomorrow's one action, in priority order: restock due ≤ 3 days → top pending proposal → oldest overdue customer. */
function pickAction(input: {
  restockDue: { name: string; category: string; qty: number; unit: string; orderBy: string } | undefined;
  topProposal: { title: string; typeLabel: string } | undefined;
  oldest: { name: string; balance: number } | undefined;
}): TomorrowAction {
  const { restockDue: r, topProposal: p, oldest: o } = input;
  if (r) {
    const short = shortItemName(r.category, r.name);
    const hi = `${short.speech} ${r.qty} ${unitHi(r.unit)} का ऑर्डर दें`;
    return { textHi: hi, textEn: `Order ${r.name} ${r.qty} ${r.unit}`, speech: hi, navigateTo: "restock" };
  }
  if (p) {
    return { textHi: p.title, textEn: `Review suggestion: ${p.typeLabel}`, speech: p.title.replace(/₹(\d[\d,]*)/g, "$1 रुपये"), navigateTo: "suggestions" };
  }
  if (o) {
    return {
      textHi: `${o.name} को याद दिलाएँ (${rupees(o.balance)})`,
      textEn: `Remind ${o.name} (${rupees(o.balance)})`,
      speech: `${o.name} को ${rupeesSpoken(o.balance)} की याद दिलाएँ`,
      navigateTo: "khata",
    };
  }
  const hi = "सब ठीक है, कल भी ऐसे ही दुकान चलाएँ";
  return { textHi: hi, textEn: "All good, nothing urgent for tomorrow", speech: hi, navigateTo: "home" };
}

export async function computeFacts(merchant: MerchantContext, now: Date = new Date()): Promise<BriefingFacts> {
  const [summary, khata, pending, restock, topToday, recentCostRows] = await Promise.all([
    getHomeSummary(merchant),
    getKhataOverview(merchant.id, { sort: "oldest" }),
    listProposals(merchant.id, { status: "pending", limit: 1 }),
    loadRestock(merchant.id, now),
    topItemSince(merchant.id, startOfToday(now)),
    getDb()<{
      item_id: string;
      name: string;
      old_value: number;
      new_value: number;
      sell_price: number | null;
      avg_cost: number | null;
    }[]>`
      select distinct on (ph.item_id) ph.item_id, i.name, ph.old_value, ph.new_value, i.sell_price,
             coalesce(i.avg_cost, i.last_cost, i.cost_price) as avg_cost
      from price_history ph
      join items i on i.id = ph.item_id and i.merchant_id = ph.merchant_id
      where ph.merchant_id = ${merchant.id}
        and ph.field = 'cost'
        and ph.old_value is not null
        and ph.old_value > 0
        and ph.old_value <> ph.new_value
        and ph.created_at >= now() - interval '7 days'
        and not i.archived
      order by ph.item_id, ph.created_at desc`,
  ]);
  const top = topToday ?? (await topItemSince(merchant.id, startOfDay(6, now)));
  const priceChanges = recentCostRows
    .map((r) => {
      const oldC = Number(r.old_value);
      const newC = Number(r.new_value);
      const sell = r.sell_price !== null ? Number(r.sell_price) : null;
      const eff = r.avg_cost !== null ? Number(r.avg_cost) : newC;
      return {
        itemName: r.name,
        oldCost: oldC,
        newCost: newC,
        changePct: costChangePct(oldC, newC),
        marginAfterPct: sell && sell > 0 ? marginPct(sell, eff) : null,
      };
    })
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 3);

  // Purana udhaar = the same isOld rule as the khata screen (daysOverdue > 15); never the total due.
  const old = khata.customers.filter((c) => c.isOld);
  const oldest = old[0]; // khata "oldest" sort: most overdue first

  // Restock lines come sorted (festival first, biggest line first): the first one due soon wins.
  const due = restock.result.lines.find((l) => diffDays(restock.today, l.orderBy) <= RESTOCK_ACTION_DAYS);
  const proposal = pending[0];

  const tomorrowAction = pickAction({
    restockDue: due ? { name: due.name, category: due.category, qty: due.suggestedQty, unit: due.unit, orderBy: due.orderBy } : undefined,
    topProposal: proposal ? { title: proposal.title, typeLabel: proposal.typeLabel } : undefined,
    oldest: oldest ? { name: oldest.name, balance: oldest.balance } : undefined,
  });

  return {
    date: istDate(now),
    todaySales: summary.todaySales,
    changePct: summary.changeVsSameWeekdayLastWeek,
    paymentsCount: summary.todayPaymentsCount,
    pendingSuggestions: summary.pendingSuggestions,
    topItem: top
      ? { name: top.name, short: shortItemName(top.category, top.name), revenue: Math.round(top.revenue), period: topToday ? "today" : "last7Days" }
      : null,
    udhaarToCollect: old.reduce((s, c) => s + c.balance, 0),
    udhaarCustomers: old.length,
    udhaarNames: old.map((c) => c.name),
    restockItems: restock.result.lines.map((l) => l.name),
    ...(priceChanges.length ? { priceChanges } : {}),
    tomorrowAction,
  };
}
