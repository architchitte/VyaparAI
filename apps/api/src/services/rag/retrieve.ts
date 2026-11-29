/**
 * pgvector retrieval over rag_documents filtered strictly by merchant_id,
 * plus a fresh SQL "exact facts" snapshot for zero-hallucination numeric grounding.
 */
import { getDb } from "../../lib/db";
import { toLatinKey } from "../names";
import { embedQuery, toPgVector } from "../../lib/embeddings";
import type { MerchantContext } from "../../lib/merchant";
import { istDate, startOfToday } from "../../lib/time";
import { getDashboardToday } from "../dashboard";
import { getKhataOverview } from "../khata";
import { listProposals } from "../proposals";
import { getRestock } from "../restock";
import type { RagDocType } from "./indexer";

export type RetrievedDoc = {
  id: string;
  docType: RagDocType | string;
  refId: string;
  title: string;
  content: string;
  similarity: number;
};

export type ExactFactsSnapshot = {
  today: string;
  sales: { total: number; upi: number; cash: number; count: number; changePct: number | null };
  topItemsToday: Array<{ name: string; qty: number; unit: string; revenue: number }>;
  topItemsWeek: Array<{ name: string; qty: number; unit: string; revenue: number }>;
  khata: {
    totalDue: number;
    customersWithDues: number;
    overdueCount: number;
    oldDueTotal: number;
    recoveredThisMonth: number;
    topDues: Array<{ name: string; balance: number; daysOverdue: number; isOld: boolean }>;
  };
  inventory: {
    items: number;
    low: number;
    dead: number;
    lowItems: Array<{ id: string; name: string; stock: number; unit: string }>;
  };
  vendorsCount: number;
  restock: {
    festival: { name: string; daysLeft: number; orderBy: string } | null;
    total: number;
    topItems: Array<{ name: string; qty: number; unit: string }>;
  };
  pendingProposals: Array<{ title: string; typeLabel: string; category: string }>;
  factsText: string;
};

const fmtIn = (n: number): string => Math.round(n).toLocaleString("en-IN");
const fmtRupee = (n: number): string => `₹${fmtIn(n)}`;

const STOP_TOKENS = new Set([
  "aaj", "kal", "kya", "hai", "hain", "tha", "the", "thi", "ka", "ki", "ke", "ko", "se", "me", "mein",
  "kab", "kaisi", "kaisa", "kaise", "kitna", "kitne", "kitni", "kaun", "batao", "bataiye", "rahi", "raha",
  "the", "is", "are", "was", "were", "what", "when", "how", "many", "much", "about", "for", "and", "or",
  "did", "does", "today", "shop", "dukaan", "meri", "mera", "aaye", "aaya", "gaya",
]);

function queryTokens(question: string): string[] {
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !STOP_TOKENS.has(w));
  // Documents are mostly Latin ("Suresh Patil"); a Devanagari question also searches its
  // transliteration ("सुरेश" → "suresh"), since there are no embeddings to bridge scripts.
  const latin = /[\u0900-\u097f]/.test(question) ? words(toLatinKey(question)) : [];
  return [...new Set([...words(question), ...latin])].slice(0, 8);
}

/**
 * Retrieve top-K docs. With an embedding provider: pgvector match_rag_documents(merchant_id, ...).
 * Without one (current setup, see lib/embeddings.ts) or when pgvector returns nothing: the
 * merchant-scoped keyword search below.
 */
export async function retrieveRagDocs(merchantId: string, query: string, k = 8): Promise<RetrievedDoc[]> {
  const db = getDb();
  const vec = await embedQuery(query);

  let rows: Array<{ id: string; doc_type: string; ref_id: string; title: string; content: string; similarity: number }> = [];
  if (vec) {
    rows = await db<typeof rows>`
      select id, doc_type, ref_id, title, content, similarity
      from match_rag_documents(${merchantId}::uuid, ${toPgVector(vec)}::vector, ${k})`;
  }

  // Fallback when MOCK_LLM=true skips embeddings or unembedded rows exist
  if (rows.length === 0) {
    const tokens = queryTokens(query);
    if (tokens.length > 0) {
      const patterns = tokens.map((t) => `%${t}%`);
      rows = await db<typeof rows>`
        select id, doc_type, ref_id, title, content,
               least(0.95, 0.25 + 0.1 * score)::double precision as similarity
        from (
          select r.*,
                 (select coalesce(sum(
                    case when r.title ilike p then 3 else 0 end +
                    case when r.content ilike p then 1 else 0 end
                  ), 0)
                  from unnest(${patterns as never}::text[]) p) as score
          from rag_documents r
          where r.merchant_id = ${merchantId}
            and (r.title ilike any(${patterns as never}::text[]) or r.content ilike any(${patterns as never}::text[]))
        ) ranked
        order by score desc,
          case doc_type
            when 'customer' then 1
            when 'daily_sales' then 2
            when 'khata_summary' then 3
            when 'item' then 4
            else 5
          end,
          updated_at desc
        limit ${k}`;
    }
    if (rows.length < Math.min(k, 4)) {
      const extra = await db<typeof rows>`
        select id, doc_type, ref_id, title, content, 0.25::double precision as similarity
        from rag_documents
        where merchant_id = ${merchantId}
          and doc_type in ('daily_sales', 'khata_summary', 'festivals', 'proposals_history')
        order by updated_at desc
        limit ${k}`;
      const seen = new Set(rows.map((r) => r.id));
      for (const r of extra) {
        if (!seen.has(r.id) && rows.length < k) {
          seen.add(r.id);
          rows.push(r);
        }
      }
    }
  }

  return rows.map((r) => ({
    id: r.id,
    docType: r.doc_type,
    refId: r.ref_id,
    title: r.title,
    content: r.content,
    similarity: Number(r.similarity ?? 0),
  }));
}

/**
 * Always compute a fresh "exact facts" block straight from SQL so LLM/fallback responses use
 * exact rupees, counts, top items, dues, and low stock figures.
 */
export async function buildExactFactsSnapshot(merchant: MerchantContext): Promise<ExactFactsSnapshot> {
  const db = getDb();
  const now = new Date();
  const today = istDate(now);
  const todayStart = startOfToday(now);
  const weekStart = new Date(todayStart.getTime() - 6 * 86_400_000);

  const [dashboard, khata, pending, restock, topTodayRows, topWeekRows] = await Promise.all([
    getDashboardToday(merchant),
    getKhataOverview(merchant.id, { sort: "oldest" }),
    listProposals(merchant.id, { status: "pending", limit: 8 }),
    getRestock(merchant.id).catch(() => ({ festival: null, suppliers: [], total: 0 })),
    db<{ name: string; unit: string; qty: number; revenue: number }[]>`
      select i.name, i.unit, sum(x.qty) as qty, sum(x.qty * coalesce(x.unit_price, i.sell_price, 0)) as revenue
      from item_sales x
      join items i on i.id = x.item_id and i.merchant_id = x.merchant_id
      where x.merchant_id = ${merchant.id} and x.sold_at >= ${todayStart} and x.sold_at <= now()
      group by i.id, i.name, i.unit
      order by revenue desc
      limit 5`,
    db<{ name: string; unit: string; qty: number; revenue: number }[]>`
      select i.name, i.unit, sum(x.qty) as qty, sum(x.qty * coalesce(x.unit_price, i.sell_price, 0)) as revenue
      from item_sales x
      join items i on i.id = x.item_id and i.merchant_id = x.merchant_id
      where x.merchant_id = ${merchant.id} and x.sold_at >= ${weekStart} and x.sold_at <= now()
      group by i.id, i.name, i.unit
      order by revenue desc
      limit 5`,
  ]);

  const topItemsToday = topTodayRows.map((r) => ({
    name: r.name, unit: r.unit, qty: Number(r.qty), revenue: Math.round(Number(r.revenue)),
  }));
  const topItemsWeek = topWeekRows.map((r) => ({
    name: r.name, unit: r.unit, qty: Number(r.qty), revenue: Math.round(Number(r.revenue)),
  }));
  const oldDues = khata.customers.filter((c) => c.isOld);
  const oldDueTotal = oldDues.reduce((s, c) => s + c.balance, 0);
  const topRestockItems = restock.suppliers.flatMap((s) => s.items).slice(0, 5).map((i) => ({
    name: i.name, qty: i.suggestedQty, unit: i.unit,
  }));

  const changeText = dashboard.sales.changePct === null
    ? "no last-week baseline"
    : `${dashboard.sales.changePct >= 0 ? "+" : ""}${dashboard.sales.changePct}% vs same weekday last week`;
  const topItemsText = (topItemsToday.length ? topItemsToday : topItemsWeek)
    .map((i) => `${i.name} (${i.qty} ${i.unit}, ${fmtRupee(i.revenue)})`)
    .join(", ");

  const lines = [
    `Shop: ${merchant.shopName} (owner: ${merchant.ownerName}), Date: ${today}`,
    `Today's sales: total ${fmtRupee(dashboard.sales.total)} (${Math.round(dashboard.sales.total)}), UPI ${fmtRupee(dashboard.sales.upi)}, Cash ${fmtRupee(dashboard.sales.cash)}, Transactions ${dashboard.sales.count}, Change ${changeText}.`,
    `${topItemsToday.length ? "Top items sold today" : "Top items sold (last 7 days)"}: ${topItemsText || "none recorded"}.`,
    `Khata dues: total due ${fmtRupee(khata.totalDue)} across ${khata.customersWithDues} customers; Old dues (>15d) ${fmtRupee(oldDueTotal)} across ${oldDues.length} customers; Recovered this month ${fmtRupee(khata.recoveredThisMonth)}. Top overdue: ${khata.customers.slice(0, 5).map((c) => `${c.name} ${fmtRupee(c.balance)} (${c.daysOverdue}d)`).join(", ") || "none"}.`,
    `Inventory: ${dashboard.inventory.items} items, ${dashboard.inventory.low} low stock (${dashboard.inventory.lowItems.slice(0, 5).map((i) => `${i.name} ${i.stock} ${i.unit}`).join(", ") || "none"}), ${dashboard.inventory.dead} dead stock. Active vendors: ${dashboard.vendors.count}.`,
    restock.suppliers.length
      ? `Restock needed: ${restock.festival ? `${restock.festival.name} in ${restock.festival.daysLeft}d (order by ${restock.festival.orderBy}), ` : ""}total ${fmtRupee(restock.total)}, items: ${topRestockItems.map((i) => `${i.name} ${i.qty} ${i.unit}`).join(", ")}.`
      : "Restock needed: none urgent.",
    `Pending suggestions (${pending.length}): ${pending.slice(0, 5).map((p) => `${p.title} [${p.category}]`).join(", ") || "none"}.`,
  ];

  return {
    today,
    sales: dashboard.sales,
    topItemsToday,
    topItemsWeek,
    khata: {
      totalDue: khata.totalDue,
      customersWithDues: khata.customersWithDues,
      overdueCount: oldDues.length,
      oldDueTotal,
      recoveredThisMonth: khata.recoveredThisMonth,
      topDues: khata.customers.slice(0, 8).map((c) => ({
        name: c.name, balance: c.balance, daysOverdue: c.daysOverdue, isOld: c.isOld,
      })),
    },
    inventory: dashboard.inventory,
    vendorsCount: dashboard.vendors.count,
    restock: {
      festival: restock.festival,
      total: restock.total,
      topItems: topRestockItems,
    },
    pendingProposals: pending.map((p) => ({ title: p.title, typeLabel: p.typeLabel, category: p.category })),
    factsText: lines.join("\n"),
  };
}
