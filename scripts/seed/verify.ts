import type { Sql } from "../../apps/api/src/lib/db";
import { EXPECTED } from "./config";

type Check = { name: string; ok: boolean; detail: string };

const IST_TODAY = "(now() at time zone 'Asia/Kolkata')::date";

const TABLES = [
  "suppliers", "items", "stock", "customers", "transactions", "item_sales",
  "khata_entries", "proposals", "messages", "audit_log", "payment_links",
] as const;

/** Runs the post-seed checks, prints them, and returns false if any failed. */
export async function verify(sql: Sql, merchantId: string): Promise<boolean> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const [today] = await sql<{ total: string; n: string }[]>`
    select coalesce(sum(amount), 0) as total, count(*) as n from transactions
    where merchant_id = ${merchantId} and status = 'SUCCESS'
      and (paid_at at time zone 'Asia/Kolkata')::date = ${sql.unsafe(IST_TODAY)}`;
  add("today's sales = ₹8,450", Number(today!.total) === EXPECTED.todaySales, `₹${Number(today!.total)} from ${today!.n} payments`);

  const [week] = await sql<{ total: string }[]>`
    select coalesce(sum(amount), 0) as total from transactions
    where merchant_id = ${merchantId} and status = 'SUCCESS'
      and paid_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') - interval '7 days'
      and paid_at <= now() - interval '7 days'`;
  const lastWeek = Number(week!.total);
  const pct = Math.round(((EXPECTED.todaySales - lastWeek) / lastWeek) * 100);
  add("vs same weekday last week ≈ +12%", Math.abs(pct - EXPECTED.changeVsLastWeekPct) <= 1, `last week so far ₹${lastWeek} → ${pct >= 0 ? "+" : ""}${pct}%`);

  const recent = await sql<{ payer_name: string | null; amount: string; mins: string }[]>`
    select payer_name, amount, round(extract(epoch from now() - paid_at) / 60) as mins
    from transactions where merchant_id = ${merchantId} order by paid_at desc limit 4`;
  const recentText = recent.map((r) => `${r.payer_name ?? "walk-in"} ₹${Number(r.amount)} (${r.mins}m)`).join(", ");
  const expectedRecent = ["Priya Nair", "Amit Verma", "Neha Kulkarni", "Vikram Singh"];
  add("4 most recent payments", recent.map((r) => r.payer_name).join() === expectedRecent.join(), recentText);

  const [bal] = await sql<{ total: string }[]>`
    select coalesce(sum(balance), 0) as total from customer_balances where merchant_id = ${merchantId}`;
  add("sum(customer_balances) = ₹14,050", Number(bal!.total) === EXPECTED.totalBalance, `₹${Number(bal!.total)}`);

  const named = await sql<{ name: string; balance: string; oldest_days: number }[]>`
    select b.name, b.balance,
      (${sql.unsafe(IST_TODAY)} - (select min(k.created_at at time zone 'Asia/Kolkata')::date from khata_entries k
        where k.customer_id = b.customer_id and k.type = 'credit' and k.created_at >
          coalesce((select max(p.created_at) from khata_entries p where p.customer_id = b.customer_id and p.type = 'payment'), '-infinity'))) as oldest_days
    from customer_balances b where b.merchant_id = ${merchantId} and b.balance > 0 order by b.balance desc`;
  add("open balances", named.length === 10, named.map((n) => `${n.name} ₹${Number(n.balance)} (${n.oldest_days}d)`).join(", "));

  const [recovered] = await sql<{ total: string }[]>`
    select coalesce(sum(amount), 0) as total from khata_entries
    where merchant_id = ${merchantId} and type = 'payment' and not undone
      and created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;
  add("khata payments this month = ₹6,800", Number(recovered!.total) === EXPECTED.recoveredThisMonth, `₹${Number(recovered!.total)}`);

  const recentDues = await sql<{ name: string }[]>`
    select name from customer_balances where merchant_id = ${merchantId} and balance > 0
      and name in ('Priya Nair', 'Amit Verma', 'Neha Kulkarni', 'Vikram Singh')`;
  add("recent payers have no udhaar", recentDues.length === 0, recentDues.map((r) => r.name).join(", ") || "none");

  const lapsed = await sql<{ name: string; usual_gap: string; days_since: number; monthly_spend: string }[]>`
    select name, usual_gap, days_since, monthly_spend from lapsed_regulars(${merchantId})`;
  add(
    "lapsed_regulars ≥ 5 incl. Mehta ji",
    lapsed.length >= 5 && lapsed.some((l) => l.name === "Mehta ji"),
    lapsed.map((l) => `${l.name} (gap ${l.usual_gap}d, ${l.days_since}d ago, ₹${l.monthly_spend}/mo)`).join(", "),
  );

  const found = await sql<{ payer_name: string | null }[]>`
    select payer_name from find_recent_payment(${merchantId}, 340)`;
  add("find_recent_payment(340) → Priya Nair", found[0]?.payer_name === "Priya Nair", found.map((f) => f.payer_name).join(", ") || "no rows");

  const dead = await sql<{ name: string; qty: string }[]>`
    select i.name, coalesce(sum(s.qty), 0) as qty from items i
    left join item_sales s on s.item_id = i.id and s.sold_at > now() - interval '30 days'
    where i.merchant_id = ${merchantId} and i.name in ('Oats (500g)', 'Olive Oil (1L)') group by i.name`;
  add("Oats & Olive Oil: 0 sales in 30 days", dead.length === 2 && dead.every((d) => Number(d.qty) === 0), dead.map((d) => `${d.name}=${Number(d.qty)}`).join(", "));

  const [props] = await sql<{ total: string; approved: string; rejected: string; won: string; pending: string }[]>`
    select count(*) as total,
      count(*) filter (where status in ('sent', 'done', 'won_back')) as approved,
      count(*) filter (where status = 'rejected') as rejected,
      count(*) filter (where status = 'won_back') as won,
      count(*) filter (where status = 'pending') as pending
    from proposals where merchant_id = ${merchantId}`;
  add(
    "proposals: 20 = 18 approved (4 won back) + 2 rejected, 0 pending",
    Number(props!.total) === 20 && Number(props!.approved) === 18 && Number(props!.rejected) === 2 && Number(props!.won) === 4 && Number(props!.pending) === 0,
    `total ${props!.total}, approved ${props!.approved}, won_back ${props!.won}, rejected ${props!.rejected}, pending ${props!.pending}`,
  );

  console.log("\nVerification");
  for (const c of checks) console.log(`  ${c.ok ? "✅" : "❌"} ${c.name}\n     ${c.detail}`);

  console.log("\nRow counts (demo merchant)");
  for (const table of TABLES) {
    const [row] = await sql<{ n: string }[]>`select count(*) as n from ${sql(table)} where merchant_id = ${merchantId}`;
    console.log(`  ${table.padEnd(14)} ${row!.n}`);
  }

  return checks.every((c) => c.ok);
}
