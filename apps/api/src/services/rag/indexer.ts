/**
 * RAG document builder & incremental pgvector indexer (services/rag/indexer.ts).
 * Builds natural-language documents per merchant for:
 *  - daily_sales (last 120 IST days: total, UPI/cash, top items, vs same weekday)
 *  - customer (visits, avg bill, last visit + days since, udhaar balance, reminders)
 *  - item (stock, daily avg, trend, vendor, status)
 *  - vendor (items supplied, last orders)
 *  - khata_summary + proposals_history (last 30d) + upcoming festivals
 *
 * Upserts only when `content_hash` changes (or when a doc has no embedding yet while live).
 */
import { createHash } from "node:crypto";
import { getDb, type Sql } from "../../lib/db";
import { embeddingsEnabled, embedTexts, toPgVector } from "../../lib/embeddings";
import { env } from "../../lib/env";
import { istDate, startOfMonth } from "../../lib/time";
import { loadRestock } from "../restock";

export type RagDocType =
  | "daily_sales"
  | "customer"
  | "item"
  | "vendor"
  | "khata_summary"
  | "proposals_history"
  | "festivals";

export type RagDocInput = {
  docType: RagDocType;
  refId: string;
  title: string;
  content: string;
};

export type ReindexStats = {
  merchantId: string;
  docsTotal: number;
  changed: number;
  unchanged: number;
  deleted: number;
  embedded: number;
  ms: number;
};

const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_HI = ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"];

const hashDoc = (title: string, content: string): string =>
  createHash("sha256").update(`${title}\n${content}`).digest("hex");

const fmtMoney = (n: number): string =>
  `₹${Math.round(n).toLocaleString("en-IN")}`;

function weekdayNames(ymd: string): { en: string; hi: string } {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return { en: WEEKDAYS_EN[dow] ?? "", hi: WEEKDAYS_HI[dow] ?? "" };
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + delta)).toISOString().slice(0, 10);
}

// ---------- document builders ----------

async function buildDailySalesDocs(
  merchantId: string,
  opts: { onlyDate?: string } = {},
): Promise<RagDocInput[]> {
  const db = getDb();
  const today = istDate();
  const sinceDate = opts.onlyDate ? addDaysYmd(opts.onlyDate, -7) : addDaysYmd(today, -128);
  const cutoffDate = opts.onlyDate ?? addDaysYmd(today, -119);

  const [txnRows, itemRows] = await Promise.all([
    db<{ d: string; total: number; upi: number; cash: number; count: number }[]>`
      select to_char((paid_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d,
             coalesce(sum(amount), 0) as total,
             coalesce(sum(amount) filter (where source <> 'cash'), 0) as upi,
             coalesce(sum(amount) filter (where source = 'cash'), 0) as cash,
             count(*)::int as count
      from transactions
      where merchant_id = ${merchantId}
        and status = 'SUCCESS'
        and not undone
        and (paid_at at time zone 'Asia/Kolkata')::date >= ${sinceDate}::date
        and (paid_at at time zone 'Asia/Kolkata')::date <= ${today}::date
        ${opts.onlyDate ? db`and (paid_at at time zone 'Asia/Kolkata')::date in (${opts.onlyDate}::date, ${addDaysYmd(opts.onlyDate, -7)}::date)` : db``}
      group by 1`,
    db<{ d: string; name: string; unit: string; qty: number; rev: number }[]>`
      select to_char((x.sold_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d,
             i.name, i.unit,
             sum(x.qty) as qty,
             sum(x.qty * coalesce(x.unit_price, i.sell_price, 0)) as rev
      from item_sales x
      join items i on i.id = x.item_id and i.merchant_id = x.merchant_id
      where x.merchant_id = ${merchantId}
        and (x.sold_at at time zone 'Asia/Kolkata')::date >= ${cutoffDate}::date
        and (x.sold_at at time zone 'Asia/Kolkata')::date <= ${today}::date
        ${opts.onlyDate ? db`and (x.sold_at at time zone 'Asia/Kolkata')::date = ${opts.onlyDate}::date` : db``}
      group by 1, i.id, i.name, i.unit`,
  ]);

  const byDate = new Map(txnRows.map((r) => [r.d, {
    total: Number(r.total), upi: Number(r.upi), cash: Number(r.cash), count: Number(r.count),
  }]));
  if (!opts.onlyDate && !byDate.has(today)) {
    byDate.set(today, { total: 0, upi: 0, cash: 0, count: 0 });
  }
  if (opts.onlyDate && !byDate.has(opts.onlyDate)) {
    byDate.set(opts.onlyDate, { total: 0, upi: 0, cash: 0, count: 0 });
  }

  const itemsByDate = new Map<string, Array<{ name: string; unit: string; qty: number; rev: number }>>();
  for (const r of itemRows) {
    const arr = itemsByDate.get(r.d) ?? [];
    arr.push({ name: r.name, unit: r.unit, qty: Number(r.qty), rev: Number(r.rev) });
    itemsByDate.set(r.d, arr);
  }

  const docs: RagDocInput[] = [];
  for (const [d, s] of [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    if (d < cutoffDate || d > today) continue;
    const prev = byDate.get(addDaysYmd(d, -7));
    const pct = prev && prev.total > 0 ? Math.round(((s.total - prev.total) / prev.total) * 1000) / 10 : null;
    const wd = weekdayNames(d);
    const isToday = d === today;
    const topItems = (itemsByDate.get(d) ?? [])
      .sort((a, b) => b.rev - a.rev)
      .slice(0, 5)
      .map((it) => `${it.name} (${it.qty} ${it.unit}, ${fmtMoney(it.rev)})`)
      .join(", ");
    const vsText = pct === null
      ? "no baseline 7 days ago"
      : `${pct >= 0 ? "+" : ""}${pct}% vs previous ${wd.en} (${fmtMoney(prev!.total)})`;

    docs.push({
      docType: "daily_sales",
      refId: d,
      title: isToday ? `Today's sales ${d} (${wd.en} / आज)` : `Daily sales ${d} (${wd.en})`,
      content: `${isToday ? "Today (aaj) " : ""}Sales on ${d} (${wd.en}, ${wd.hi}): total ${fmtMoney(s.total)} (UPI ${fmtMoney(s.upi)}, Cash ${fmtMoney(s.cash)}), ${s.count} transactions. Comparison vs same weekday last week: ${vsText}. Top items sold: ${topItems || "none recorded"}.`,
    });
  }
  return docs;
}

async function buildCustomerDocs(merchantId: string, customerId?: string): Promise<RagDocInput[]> {
  const db = getDb();
  const [customers, stats90, lastAnyRows, balances, reminders] = await Promise.all([
    db<{ id: string; name: string; phone: string | null; language: string; opted_in: boolean; is_staff: boolean; last_contacted_at: Date | null }[]>`
      select id, name, phone, language, opted_in, is_staff, last_contacted_at
      from customers
      where merchant_id = ${merchantId}
        and not archived
        ${customerId ? db`and id = ${customerId}` : db``}
      order by name`,
    db<{ customer_id: string; visit_days: number; usual_gap: number | null; days_since: number | null; monthly_spend: number; avg_bill: number; last_visit: string | null }[]>`
      select customer_id, visit_days::int, usual_gap::float, days_since, monthly_spend::float, avg_bill::float,
             to_char(last_visit, 'YYYY-MM-DD') as last_visit
      from customer_visit_stats(${merchantId}, 90)`,
    db<{ customer_id: string; last_visit: string; days_since: number }[]>`
      select customer_id,
             to_char(max((paid_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM-DD') as last_visit,
             ((now() at time zone 'Asia/Kolkata')::date - max((paid_at at time zone 'Asia/Kolkata')::date))::int as days_since
      from transactions
      where merchant_id = ${merchantId} and status = 'SUCCESS' and not undone and customer_id is not null
        ${customerId ? db`and customer_id = ${customerId}` : db``}
      group by customer_id`,
    db<{ customer_id: string; balance: number; days_overdue: number | null }[]>`
      select customer_id, balance, days_overdue from khata_balances(${merchantId})`,
    db<{ customer_id: string; type: string; status: string; d: string }[]>`
      select distinct on (customer_id) customer_id, type, status,
             to_char((coalesce(executed_at, created_at) at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d
      from proposals
      where merchant_id = ${merchantId} and customer_id is not null
        ${customerId ? db`and customer_id = ${customerId}` : db``}
      order by customer_id, created_at desc`,
  ]);

  const sMap = new Map(stats90.map((s) => [s.customer_id, s]));
  const lastAny = new Map(lastAnyRows.map((r) => [r.customer_id, r]));
  const balMap = new Map(balances.map((b) => [b.customer_id, { balance: Number(b.balance), daysOverdue: b.days_overdue ?? 0 }]));
  const remMap = new Map(reminders.map((r) => [r.customer_id, r]));

  return customers.map((c) => {
    const s = sMap.get(c.id);
    const any = lastAny.get(c.id);
    const lastVisit = s?.last_visit ?? any?.last_visit ?? null;
    const daysSince = s?.days_since ?? any?.days_since ?? null;
    const due = balMap.get(c.id);
    const rem = remMap.get(c.id);
    const visitText = lastVisit && daysSince !== null
      ? `${daysSince} दिन पहले (${lastVisit})`
      : "no recorded visits";
    const dueText = due && due.balance > 0
      ? `${fmtMoney(due.balance)} (overdue ${due.daysOverdue} days)`
      : "₹0 (no dues)";
    const remText = rem
      ? `${rem.type} (${rem.status} on ${rem.d})`
      : c.last_contacted_at
        ? `contacted on ${istDate(c.last_contacted_at)}`
        : "none";

    return {
      docType: "customer",
      refId: c.id,
      title: `Customer: ${c.name}`,
      content: `Customer ${c.name}${c.is_staff ? " [staff]" : ""}${c.phone ? `, phone ${c.phone}` : ""}, language ${c.language}. Visits (last 90d): ${s?.visit_days ?? 0}, usual gap: ${s?.usual_gap ? `${Math.round(s.usual_gap)} days` : "unknown"}, average bill: ${s?.avg_bill ? fmtMoney(s.avg_bill) : "₹0"}, monthly spend: ${s?.monthly_spend ? fmtMoney(s.monthly_spend) : "₹0"}. Last visit: ${visitText}. Udhaar balance: ${dueText}. Latest reminder/action: ${remText}.`,
    };
  });
}

async function buildItemDocs(merchantId: string, filterItemIds?: Set<string>): Promise<RagDocInput[]> {
  const db = getDb();
  const today = istDate();
  const cutoff30 = addDaysYmd(today, -30);
  const cutoff28 = addDaysYmd(today, -28);
  const cutoff7 = addDaysYmd(today, -7);

  const [itemRows, salesRows, priceRows] = await Promise.all([
    db<{
      id: string; name: string; category: string; unit: string; pack_size: number;
      cost_price: number | null; avg_cost: number | null; last_cost: number | null;
      sell_price: number | null; mrp: number | null; current_qty: number | null;
      vendor_name: string | null; lead_days: number | null;
    }[]>`
      select i.id, i.name, i.category, i.unit, i.pack_size,
             i.cost_price, i.avg_cost, i.last_cost, i.sell_price, i.mrp,
             st.current_qty, s.name as vendor_name, s.lead_days
      from items i
      left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
      left join suppliers s on s.id = i.supplier_id and s.merchant_id = i.merchant_id and not s.archived
      where i.merchant_id = ${merchantId} and not i.archived
        ${filterItemIds ? db`and i.id in ${db([...filterItemIds])}` : db``}
      order by i.name`,
    db<{ item_id: string; qty30: number; recent7: number; prior21: number }[]>`
      select item_id,
             coalesce(sum(qty) filter (where (sold_at at time zone 'Asia/Kolkata')::date >= ${cutoff30}::date), 0) as qty30,
             coalesce(sum(qty) filter (where (sold_at at time zone 'Asia/Kolkata')::date >= ${cutoff7}::date), 0) as recent7,
             coalesce(sum(qty) filter (where (sold_at at time zone 'Asia/Kolkata')::date >= ${cutoff28}::date and (sold_at at time zone 'Asia/Kolkata')::date < ${cutoff7}::date), 0) as prior21
      from item_sales
      where merchant_id = ${merchantId}
        and (sold_at at time zone 'Asia/Kolkata')::date >= ${cutoff30}::date
        ${filterItemIds ? db`and item_id in ${db([...filterItemIds])}` : db``}
      group by item_id`,
    db<{ item_id: string; field: string; old_value: number | null; new_value: number; d: string }[]>`
      select item_id, field, old_value, new_value,
             to_char((created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d
      from price_history
      where merchant_id = ${merchantId}
        and created_at >= now() - interval '30 days'
        ${filterItemIds ? db`and item_id in ${db([...filterItemIds])}` : db``}
      order by created_at desc`,
  ]);
  if (itemRows.length === 0) return [];

  const priceByItem = new Map<string, string[]>();
  for (const pr of priceRows) {
    const arr = priceByItem.get(pr.item_id) ?? [];
    if (arr.length < 3) {
      const oldS = pr.old_value !== null ? fmtMoney(Number(pr.old_value)) : "unset";
      arr.push(`${pr.field} ${oldS}->${fmtMoney(Number(pr.new_value))} (${pr.d})`);
      priceByItem.set(pr.item_id, arr);
    }
  }

  const salesMap = new Map(salesRows.map((r) => [r.item_id, {
    qty30: Number(r.qty30),
    dailyAvg: Math.round((Number(r.qty30) / 30) * 100) / 100,
    r7: Number(r.recent7) / 7,
    p21: Number(r.prior21) / 21,
  }]));

  return itemRows.map((it) => {
    const s = salesMap.get(it.id);
    const stock = Number(it.current_qty ?? 0);
    const dailyAvg = s?.dailyAvg ?? 0;
    const leadDays = Number(it.lead_days ?? 2);
    const status = (s?.qty30 ?? 0) === 0 ? "dead" : stock < dailyAvg * (leadDays + 3) ? "low" : "ok";
    const trend = status === "dead"
      ? "dead stock (0 sales in 30+ days)"
      : !s || (s.r7 === 0 && s.p21 === 0)
        ? "no recent sales"
        : s.p21 <= 0 && s.r7 > 0
          ? "newly active / rising"
          : (s.r7 - s.p21) / s.p21 >= 0.15
            ? `rising (+${Math.round(((s.r7 - s.p21) / s.p21) * 100)}% last 7d vs prior 21d)`
            : (s.r7 - s.p21) / s.p21 <= -0.15
              ? `falling (${Math.round(((s.r7 - s.p21) / s.p21) * 100)}% last 7d vs prior 21d)`
              : "steady";

    const effCost = it.avg_cost !== null ? Number(it.avg_cost) : it.cost_price !== null ? Number(it.cost_price) : null;
    const lastCostVal = it.last_cost !== null ? Number(it.last_cost) : it.cost_price !== null ? Number(it.cost_price) : null;
    const sellVal = it.sell_price !== null ? Number(it.sell_price) : null;
    const marginStr = sellVal && sellVal > 0 && effCost !== null
      ? `${Math.round((((sellVal - effCost) / sellVal) * 100) * 10) / 10}%`
      : "unset";
    const shifts = priceByItem.get(it.id);
    const shiftStr = shifts?.length ? ` Recent price changes (30d): ${shifts.join("; ")}.` : "";

    return {
      docType: "item",
      refId: it.id,
      title: `Item: ${it.name} (${it.category})`,
      content: `Item ${it.name}, category ${it.category}. Current stock: ${stock} ${it.unit} (pack size ${Number(it.pack_size)}). Daily avg: ${dailyAvg} ${it.unit}/day, trend: ${trend}. Sell price: ${sellVal !== null ? fmtMoney(sellVal) : "unset"}${it.mrp !== null ? ` (MRP ${fmtMoney(Number(it.mrp))})` : ""}, avg cost: ${effCost !== null ? fmtMoney(effCost) : "unset"}, last cost: ${lastCostVal !== null ? fmtMoney(lastCostVal) : "unset"}, margin: ${marginStr}.${shiftStr} Vendor: ${it.vendor_name ?? "none"}. Status: ${status}.`,
    };
  });
}

async function buildVendorDocs(merchantId: string, vendorId?: string): Promise<RagDocInput[]> {
  const db = getDb();
  const [vendors, items, orders] = await Promise.all([
    db<{ id: string; name: string; phone: string | null; language: string; lead_days: number }[]>`
      select id, name, phone, language, lead_days from suppliers
      where merchant_id = ${merchantId} and not archived
        ${vendorId ? db`and id = ${vendorId}` : db``}
      order by name`,
    db<{ id: string; name: string; supplier_id: string; unit: string; current_qty: number | null }[]>`
      select i.id, i.name, i.supplier_id, i.unit, st.current_qty
      from items i
      left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
      where i.merchant_id = ${merchantId} and not i.archived and i.supplier_id is not null
      order by i.name`,
    db<{ supplier_id: string; status: string; d: string; payload: Record<string, unknown> }[]>`
      select supplier_id, status,
             to_char((created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d,
             payload
      from proposals
      where merchant_id = ${merchantId} and type = 'restock_order' and supplier_id is not null
        ${vendorId ? db`and supplier_id = ${vendorId}` : db``}
      order by created_at desc
      limit 100`,
  ]);

  const itemsByVendor = new Map<string, string[]>();
  for (const it of items) {
    const arr = itemsByVendor.get(it.supplier_id) ?? [];
    arr.push(`${it.name} (${Number(it.current_qty ?? 0)} ${it.unit})`);
    itemsByVendor.set(it.supplier_id, arr);
  }

  const ordersByVendor = new Map<string, string[]>();
  for (const o of orders) {
    const arr = ordersByVendor.get(o.supplier_id) ?? [];
    if (arr.length < 5) {
      const total = typeof o.payload?.total === "number" ? fmtMoney(o.payload.total)
        : typeof o.payload?.estimated_cost === "number" ? fmtMoney(o.payload.estimated_cost) : "";
      const itemCount = Array.isArray(o.payload?.items) ? `${o.payload.items.length} items` : "";
      arr.push(`${o.d} [${o.status}]${itemCount ? ` ${itemCount}` : ""}${total ? ` ${total}` : ""}`);
      ordersByVendor.set(o.supplier_id, arr);
    }
  }

  return vendors.map((v) => ({
    docType: "vendor",
    refId: v.id,
    title: `Vendor: ${v.name}`,
    content: `Vendor / Supplier ${v.name}${v.phone ? `, phone ${v.phone}` : ""}, language ${v.language}, delivery lead time ${v.lead_days} days. Supplied items: ${(itemsByVendor.get(v.id) ?? []).join(", ") || "none"}. Last orders: ${(ordersByVendor.get(v.id) ?? []).join("; ") || "no previous orders"}.`,
  }));
}

async function buildKhataSummaryDoc(merchantId: string): Promise<RagDocInput> {
  const db = getDb();
  const [balances, [recovered]] = await Promise.all([
    db<{ name: string; balance: number; days_overdue: number | null }[]>`
      select name, balance, days_overdue from khata_balances(${merchantId}) where balance > 0
      order by coalesce(days_overdue, 0) desc, balance desc`,
    db<{ total: number }[]>`
      select coalesce(sum(amount), 0) as total from khata_entries
      where merchant_id = ${merchantId} and type = 'payment' and not undone and created_at >= ${startOfMonth()}`,
  ]);
  const totalDue = balances.reduce((s, b) => s + Number(b.balance), 0);
  const old = balances.filter((b) => (b.days_overdue ?? 0) > 15);
  const oldTotal = old.reduce((s, c) => s + Number(c.balance), 0);
  const topDebtors = balances
    .slice(0, 12)
    .map((c) => `${c.name}: ${fmtMoney(Number(c.balance))} (${c.days_overdue ?? 0}d overdue${(c.days_overdue ?? 0) > 15 ? ", purana" : ""})`)
    .join("; ");

  return {
    docType: "khata_summary",
    refId: "overview",
    title: "Khata & Udhaar Summary",
    content: `Khata summary: Total udhaar due ${fmtMoney(totalDue)} across ${balances.length} customers. Old dues (>15 days): ${fmtMoney(oldTotal)} across ${old.length} customers. Recovered this month: ${fmtMoney(Number(recovered?.total ?? 0))}. Breakdown: ${topDebtors || "no open dues"}.`,
  };
}

async function buildProposalsHistoryDoc(merchantId: string): Promise<RagDocInput> {
  const rows = await getDb()<{ type: string; status: string; reason: string; d: string; cust: string | null; sup: string | null }[]>`
    select p.type, p.status, p.reason,
           to_char((p.created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d,
           c.name as cust, s.name as sup
    from proposals p
    left join customers c on c.id = p.customer_id and c.merchant_id = p.merchant_id
    left join suppliers s on s.id = p.supplier_id and s.merchant_id = p.merchant_id
    where p.merchant_id = ${merchantId}
      and p.type <> 'winback_offer'
      and p.created_at >= now() - interval '30 days'
    order by p.created_at desc
    limit 40`;

  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const countText = [...counts.entries()].map(([s, n]) => `${s}: ${n}`).join(", ") || "none";
  const recent = rows
    .slice(0, 12)
    .map((r) => `${r.d} ${r.type} [${r.status}] (${r.cust ?? r.sup ?? "shop"}): ${r.reason}`)
    .join("; ");

  return {
    docType: "proposals_history",
    refId: "last_30_days",
    title: "Proposals & AI Actions History (30d)",
    content: `Proposals in last 30 days (${rows.length} total — ${countText}). Recent: ${recent || "none"}.`,
  };
}

async function buildFestivalsDoc(merchantId: string): Promise<RagDocInput> {
  const db = getDb();
  const today = istDate();
  const horizon90 = addDaysYmd(today, 90);
  const [festivals, boosts, restock] = await Promise.all([
    db<{ name: string; d: string }[]>`
      select name, to_char(date, 'YYYY-MM-DD') as d
      from festivals
      where date >= ${today}::date and date <= ${horizon90}::date
      order by date`,
    db<{ festival: string; category: string; multiplier: number; days_before: number }[]>`
      select festival, category, multiplier, days_before from festival_boosts`,
    loadRestock(merchantId).catch(() => null),
  ]);

  const festLines = festivals.map((f) => {
    const catBoosts = boosts
      .filter((b) => b.festival === f.name)
      .map((b) => `${b.category} ×${Number(b.multiplier)} (${b.days_before}d window)`)
      .join(", ");
    return `${f.name} on ${f.d}${catBoosts ? ` [boosts: ${catBoosts}]` : ""}`;
  });
  const restockText = restock?.result.festival
    ? `Active restock plan: ${restock.result.festival.name} in ${restock.result.festival.daysLeft} days (order by ${restock.result.festival.orderBy}), ${restock.result.lines.filter((l) => l.kind === "festival").slice(0, 6).map((l) => `${l.name} ${l.suggestedQty} ${l.unit}`).join(", ")}.`
    : "";

  return {
    docType: "festivals",
    refId: "upcoming",
    title: "Upcoming Festivals & Seasonal Demand",
    content: `Upcoming festivals (next 90 days from ${today}): ${festLines.join("; ") || "none within 90 days"}. ${restockText}`.trim(),
  };
}

// ---------- upsert & reindex ----------

async function upsertChangedDocs(
  merchantId: string,
  docs: RagDocInput[],
  sql: Sql = getDb(),
  opts: { pruneMissing?: boolean; maxRateLimitWaitMs?: number } = {},
): Promise<ReindexStats> {
  const started = Date.now();
  const withHash = docs.map((d) => ({ ...d, contentHash: hashDoc(d.title, d.content) }));

  const existing = await sql<{ doc_type: string; ref_id: string; content_hash: string; has_emb: boolean }[]>`
    select doc_type, ref_id, content_hash, (embedding is not null) as has_emb
    from rag_documents
    where merchant_id = ${merchantId}`;
  const existingMap = new Map(existing.map((r) => [`${r.doc_type}|${r.ref_id}`, r]));

  const desiredKeys = new Set(withHash.map((d) => `${d.docType}|${d.refId}`));
  const toUpdate = withHash.filter((d) => {
    const prev = existingMap.get(`${d.docType}|${d.refId}`);
    if (!prev) return true;
    if (prev.content_hash !== d.contentHash) return true;
    if (!prev.has_emb && !env.MOCK_LLM && embeddingsEnabled()) return true;
    return false;
  });

  const embeddings = await embedTexts(
    toUpdate.map((d) => `${d.title}\n${d.content}`),
    { taskType: "RETRIEVAL_DOCUMENT", maxRateLimitWaitMs: opts.maxRateLimitWaitMs ?? 0 },
  );

  let embedded = 0;
  const UPSERT_CHUNK = 100;
  for (let start = 0; start < toUpdate.length; start += UPSERT_CHUNK) {
    const slice = toUpdate.slice(start, start + UPSERT_CHUNK);
    const docTypes: string[] = [];
    const refIds: string[] = [];
    const titles: string[] = [];
    const contents: string[] = [];
    const hashes: string[] = [];
    const vecs: Array<string | null> = [];
    for (let i = 0; i < slice.length; i++) {
      const d = slice[i]!;
      const vec = embeddings[start + i];
      if (vec) embedded++;
      docTypes.push(d.docType);
      refIds.push(d.refId);
      titles.push(d.title);
      contents.push(d.content);
      hashes.push(d.contentHash);
      vecs.push(vec ? toPgVector(vec) : null);
    }
    await sql`
      insert into rag_documents (merchant_id, doc_type, ref_id, title, content, content_hash, embedding, updated_at)
      select ${merchantId}::uuid, u.doc_type, u.ref_id, u.title, u.content, u.content_hash, u.emb::vector, now()
      from unnest(
        ${docTypes as never}::text[],
        ${refIds as never}::text[],
        ${titles as never}::text[],
        ${contents as never}::text[],
        ${hashes as never}::text[],
        ${vecs as never}::text[]
      ) as u(doc_type, ref_id, title, content, content_hash, emb)
      on conflict (merchant_id, doc_type, ref_id) do update set
        title = excluded.title,
        content = excluded.content,
        content_hash = excluded.content_hash,
        embedding = excluded.embedding,
        updated_at = now()`;
  }

  let deleted = 0;
  if (opts.pruneMissing) {
    const stale = existing.filter((prev) => !desiredKeys.has(`${prev.doc_type}|${prev.ref_id}`));
    if (stale.length) {
      const staleTypes = stale.map((s) => s.doc_type);
      const staleRefs = stale.map((s) => s.ref_id);
      await sql`
        delete from rag_documents r
        using unnest(${staleTypes as never}::text[], ${staleRefs as never}::text[]) as s(doc_type, ref_id)
        where r.merchant_id = ${merchantId}
          and r.doc_type = s.doc_type
          and r.ref_id = s.ref_id`;
      deleted = stale.length;
    }
  }

  return {
    merchantId,
    docsTotal: withHash.length,
    changed: toUpdate.length,
    unchanged: withHash.length - toUpdate.length,
    deleted,
    embedded,
    ms: Date.now() - started,
  };
}

/** Full incremental hash-diff reindex of all 7 document categories for one merchant. */
export async function reindexMerchant(
  merchantId: string,
  opts: { maxRateLimitWaitMs?: number } = {},
): Promise<ReindexStats> {
  const [daily, customers, items, vendors, khata, proposals, festivals] = await Promise.all([
    buildDailySalesDocs(merchantId),
    buildCustomerDocs(merchantId),
    buildItemDocs(merchantId),
    buildVendorDocs(merchantId),
    buildKhataSummaryDoc(merchantId),
    buildProposalsHistoryDoc(merchantId),
    buildFestivalsDoc(merchantId),
  ]);
  const allDocs: RagDocInput[] = [...daily, ...customers, ...items, ...vendors, khata, proposals, festivals];
  return upsertChangedDocs(merchantId, allDocs, getDb(), {
    pruneMissing: true,
    maxRateLimitWaitMs: opts.maxRateLimitWaitMs,
  });
}

/** Reindex every merchant in the database. */
export async function reindexAllMerchants(opts: { maxRateLimitWaitMs?: number } = {}): Promise<ReindexStats[]> {
  const rows = await getDb()<{ id: string }[]>`select id from merchants order by created_at`;
  const results: ReindexStats[] = [];
  for (const { id } of rows) results.push(await reindexMerchant(id, opts));
  return results;
}

// ---------- debounced incremental triggers ----------

type PendingHints = {
  dates: Set<string>;
  customerIds: Set<string>;
  itemIds: Set<string>;
  vendorIds: Set<string>;
  khata: boolean;
  proposals: boolean;
};

const DEBOUNCE_MS = 800;
const pendingByMerchant = new Map<string, PendingHints>();
const timersByMerchant = new Map<string, NodeJS.Timeout>();

function ensureHints(merchantId: string): PendingHints {
  let h = pendingByMerchant.get(merchantId);
  if (!h) {
    h = { dates: new Set(), customerIds: new Set(), itemIds: new Set(), vendorIds: new Set(), khata: false, proposals: false };
    pendingByMerchant.set(merchantId, h);
  }
  return h;
}

async function flushHints(merchantId: string, hints: PendingHints): Promise<void> {
  const tasks: Array<Promise<RagDocInput[]>> = [];
  for (const d of hints.dates) tasks.push(buildDailySalesDocs(merchantId, { onlyDate: d }));
  for (const cid of hints.customerIds) tasks.push(buildCustomerDocs(merchantId, cid));
  if (hints.itemIds.size) tasks.push(buildItemDocs(merchantId, hints.itemIds));
  for (const vid of hints.vendorIds) tasks.push(buildVendorDocs(merchantId, vid));
  if (hints.khata) tasks.push(buildKhataSummaryDoc(merchantId).then((x) => [x]));
  if (hints.proposals) tasks.push(buildProposalsHistoryDoc(merchantId).then((x) => [x]));

  const docs = (await Promise.all(tasks)).flat();
  if (docs.length) await upsertChangedDocs(merchantId, docs);
}

/**
 * Schedule a debounced incremental RAG reindex for affected documents after a cash sale,
 * payment, khata change, inventory mutation, or proposal action. Uses .unref() so CLI exits cleanly.
 */
export function scheduleRagReindex(
  merchantId: string,
  hints: {
    date?: string;
    customerId?: string | null;
    itemIds?: string[];
    vendorId?: string | null;
    khata?: boolean;
    proposals?: boolean;
  },
): void {
  const h = ensureHints(merchantId);
  if (hints.date) h.dates.add(hints.date);
  if (hints.customerId) h.customerIds.add(hints.customerId);
  for (const id of hints.itemIds ?? []) h.itemIds.add(id);
  if (hints.vendorId) h.vendorIds.add(hints.vendorId);
  if (hints.khata) h.khata = true;
  if (hints.proposals) h.proposals = true;

  const existingTimer = timersByMerchant.get(merchantId);
  if (existingTimer) clearTimeout(existingTimer);

  const timer = setTimeout(() => {
    timersByMerchant.delete(merchantId);
    const snapshot = pendingByMerchant.get(merchantId);
    pendingByMerchant.delete(merchantId);
    if (!snapshot) return;
    void flushHints(merchantId, snapshot).catch((err) => {
      console.warn(`[rag] debounced reindex failed for ${merchantId}: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, DEBOUNCE_MS);
  timer.unref?.();
  timersByMerchant.set(merchantId, timer);
}
