/**
 * Demo data for ONE shop ("Sharma Kirana Store"), anchored to the current time in IST.
 *   npm run seed              create the demo shop (fails if it already exists)
 *   npm run seed -- --reset   delete only the demo shop's rows and re-create them (demo morning)
 * Same random seed every run, so the data only shifts with the date.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createSql, type Queryable, type Sql } from "../apps/api/src/lib/db";
import { env } from "../apps/api/src/lib/env";
import { CUSTOMERS, HISTORY_DAYS, ITEMS, MERCHANT, RANDOM_SEED, SUPPLIERS, type SupplierKey } from "./seed/config";
import type { SeedContext, SeededCustomer, SeededItem } from "./seed/context";
import { FestivalCalendar, type BoostRow, type FestivalRow } from "./seed/festivals";
import { generateItemSales } from "./seed/itemSales";
import { generateKhata } from "./seed/khata";
import { generateProposals } from "./seed/proposals";
import { Random } from "./seed/random";
import { IstClock } from "./seed/time";
import { generateTransactions } from "./seed/transactions";
import { verify } from "./seed/verify";

const BATCH_SIZE = 500;
const ENV_FILE = path.join(__dirname, "..", "apps", "api", ".env");

/** Child tables first, so foreign keys never block a delete. */
const DELETE_ORDER = [
  "agent_drafts", "agent_sessions", "price_history", "stock_purchases", "rag_documents", "messages", "payment_links", "item_sales", "khata_entries", "audit_log", "briefings",
  "loan_scores", "proposals", "stock", "transactions", "items", "customers", "suppliers",
] as const;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function insertBatches<T extends Record<string, unknown>>(sql: Queryable, table: string, rows: T[]): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    await sql`insert into ${sql(table)} ${sql(chunk as Record<string, unknown>[])}`;
  }
  console.log(`  ${table.padEnd(14)} ${rows.length}`);
}

/**
 * DEMO_PHONES: 1st number → Sunita Devi, 2nd → Mehta ji, 3rd → supplier Gupta Traders (restock order
 * WhatsApp), 4th onward → the next opted-in scenario customers (Deepak Tiwari, Mohanlal Yadav, ...).
 */
const DEMO_PHONE_ORDER = ["Sunita Devi", "Mehta ji"];
const SUPPLIER_PHONE_INDEX = 2;
const PHONE_SUPPLIER: SupplierKey = "gupta";

function demoPhones(): string[] {
  return (env.DEMO_PHONES ?? "")
    .split(",")
    .map((p) => p.replace(/\D/g, ""))
    .filter((p) => p.length >= 10);
}

/** Real numbers for customers: DEMO_PHONES without the supplier's (3rd) one. */
const customerDemoPhones = () => demoPhones().filter((_, i) => i !== SUPPLIER_PHONE_INDEX);
const supplierDemoPhone = (key: SupplierKey) => (key === PHONE_SUPPLIER ? demoPhones()[SUPPLIER_PHONE_INDEX] : undefined);

const phoneRank = (name: string) => {
  const r = DEMO_PHONE_ORDER.indexOf(name);
  return r === -1 ? DEMO_PHONE_ORDER.length : r;
};

/**
 * Opted-in customers get DEMO_PHONES first (DEMO_PHONE_ORDER, then scenario order), then fake
 * +9190000000NN numbers. DEMO_PHONES is also the WhatsApp allowlist (apps/api/src/lib/whatsapp.ts).
 */
function assignPhones(): Array<string | null> {
  const real = customerDemoPhones();
  const phones = CUSTOMERS.map((c, i) => (c.optedIn ? `9190000000${String(i + 1).padStart(2, "0")}` : null));
  CUSTOMERS.map((c, i) => ({ c, i }))
    .filter(({ c }) => c.optedIn)
    .sort((a, b) => phoneRank(a.c.name) - phoneRank(b.c.name) || a.i - b.i)
    .forEach(({ i }, n) => {
      if (real[n]) phones[i] = real[n];
    });
  return phones;
}

function saveMerchantIdToEnv(id: string): void {
  const line = `DEMO_MERCHANT_ID=${id}`;
  const text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
  // Keep the file's own line endings (Windows editors write CRLF); [^\r\n]* never eats the \r.
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const existing = /^DEMO_MERCHANT_ID=[^\r\n]*/m;
  const updated = existing.test(text)
    ? text.replace(existing, line)
    : `${text.replace(/\s*$/, "")}${eol}${eol}# Demo shop created by npm run seed${eol}${line}${eol}`;
  fs.writeFileSync(ENV_FILE, updated);
}

async function loadFestivals(sql: Sql): Promise<{ festivals: FestivalRow[]; boosts: BoostRow[] }> {
  const festivals = await sql<FestivalRow[]>`select name, to_char(date, 'YYYY-MM-DD') as date from festivals`;
  const rawBoosts = await sql<{ festival: string; category: string; multiplier: string; days_before: number }[]>`
    select festival, category, multiplier, days_before from festival_boosts`;
  if (festivals.length < 6) throw new Error("Festivals missing. Run `npm run migrate` first.");
  return { festivals, boosts: rawBoosts.map((b) => ({ ...b, multiplier: Number(b.multiplier) })) };
}

async function seed(sql: Sql, reset: boolean): Promise<string> {
  const clock = new IstClock();
  const rng = new Random(RANDOM_SEED);
  const { festivals, boosts } = await loadFestivals(sql);

  return sql.begin(async (tx) => {
    await tx`set local statement_timeout = '180s'`;
    const existingById = env.DEMO_MERCHANT_ID
      ? await tx<{ id: string }[]>`select id from merchants where id = ${env.DEMO_MERCHANT_ID}`
      : [];
    const existingByName = await tx<{ id: string }[]>`select id from merchants where shop_name = ${MERCHANT.shop_name}`;
    const existing = existingById.length ? existingById : existingByName;
    if (existing.length > 1) throw new Error(`More than one "${MERCHANT.shop_name}" merchant exists; fix manually.`);

    let merchantId: string;
    if (existing[0]) {
      if (!reset) throw new Error(`Demo merchant already exists (${existing[0].id}). Use: npm run seed -- --reset`);
      merchantId = existing[0].id;
      console.log(`Resetting demo merchant ${merchantId} ...`);
      for (const table of DELETE_ORDER) await tx`delete from ${tx(table)} where merchant_id = ${merchantId}`;
      await tx`update merchants set ${tx({ ...MERCHANT, paytm_mid: env.PAYTM_MID ?? null })} where id = ${merchantId}`;
    } else {
      const [row] = await tx<{ id: string }[]>`
        insert into merchants ${tx({ ...MERCHANT, paytm_mid: env.PAYTM_MID ?? null, created_at: clock.at(HISTORY_DAYS, 10) })}
        returning id`;
      merchantId = row!.id;
      console.log(`Created demo merchant ${merchantId}`);
    }

    const ctx: SeedContext = {
      rng,
      clock,
      festivals: new FestivalCalendar(festivals, boosts, clock),
      merchantId,
      walkInHashes: Array.from({ length: 300 }, (_, i) => sha256(`walkin${i}@paytm`)),
    };

    console.log("Inserting:");
    const createdAt = clock.at(HISTORY_DAYS, 10);

    // Suppliers
    const suppliers = {} as Record<SupplierKey, { id: string; name: string; phone: string }>;
    const supplierRows = (Object.keys(SUPPLIERS) as SupplierKey[]).map((key) => {
      const s = SUPPLIERS[key];
      suppliers[key] = { id: randomUUID(), name: s.name, phone: supplierDemoPhone(key) ?? s.phone };
      return { id: suppliers[key].id, merchant_id: merchantId, name: s.name, phone: suppliers[key].phone, language: "hi", lead_days: s.lead_days, created_at: createdAt };
    });
    await insertBatches(tx, "suppliers", supplierRows);

    // Items + stock
    const items: SeededItem[] = ITEMS.map((i) => ({ ...i, id: randomUUID(), supplierId: i.supplier ? suppliers[i.supplier].id : null }));
    await insertBatches(tx, "items", items.map((i, n) => ({
      id: i.id, merchant_id: merchantId, supplier_id: i.supplierId, name: i.name, category: i.category,
      unit: i.unit, pack_size: ITEMS[n]!.pack_size, cost_price: i.cost, avg_cost: i.cost, last_cost: i.cost,
      sell_price: i.sell, aliases: ITEMS[n]!.aliases ?? [], created_at: createdAt,
    })));
    await insertBatches(tx, "stock", items.map((i, n) => ({
      item_id: i.id, merchant_id: merchantId, current_qty: ITEMS[n]!.stock, on_order_qty: 0, updated_at: clock.now,
    })));

    // Customers
    const phones = assignPhones();
    const customers: SeededCustomer[] = CUSTOMERS.map((c, i) => ({
      ...c, id: randomUUID(), payer_id_hash: sha256(c.upi), phone: phones[i] ?? null,
    }));
    await insertBatches(tx, "customers", customers.map((c) => ({
      id: c.id, merchant_id: merchantId, payer_id_hash: c.payer_id_hash, name: c.name, phone: c.phone,
      language: "hi", opted_in: c.optedIn, is_staff: false, last_contacted_at: null,
      created_at: clock.at(c.lapsed?.startDaysAgo ?? HISTORY_DAYS - 1, 9),
    })));

    // Sales history
    await insertBatches(tx, "transactions", generateTransactions(ctx, customers));
    await insertBatches(tx, "item_sales", generateItemSales(ctx, items));

    // Khata
    const khata = generateKhata(ctx, customers);
    await insertBatches(tx, "khata_entries", khata.rows);

    // AI action history
    const balances = new Map<string, number>();
    for (const c of customers) if (c.dues) balances.set(c.id, c.dues.reduce((s, [, a]) => s + a, 0));
    const settledDays = new Map(customers.filter((c) => khata.settledPaymentAt.has(c.id)).map((c) => [c.name, khata.settledPaymentAt.get(c.id)!.daysAgo]));
    const history = generateProposals(ctx, customers, items, suppliers, balances, settledDays);
    await insertBatches(tx, "proposals", history.proposals);
    await insertBatches(tx, "messages", history.messages);
    await insertBatches(tx, "audit_log", history.audit);
    for (const [customerId, at] of history.contacted) {
      await tx`update customers set last_contacted_at = ${at} where id = ${customerId}`;
    }

    return merchantId;
  });
}

async function main(): Promise<void> {
  const reset = process.argv.includes("--reset");
  const sql = createSql({ max: 1 });
  try {
    const started = Date.now();
    const merchantId = await seed(sql, reset);
    console.log(`Seeded in ${((Date.now() - started) / 1000).toFixed(1)}s`);

    saveMerchantIdToEnv(merchantId);
    const ok = await verify(sql, merchantId);

    console.log(`\nDEMO_MERCHANT_ID=${merchantId}  (saved to apps/api/.env)`);
    if (!ok) {
      console.error("\n❌ Verification FAILED — see the checks above.");
      process.exitCode = 1;
    } else {
      console.log("✅ All checks passed.");
    }
  } finally {
    await sql.end();
  }
}

main().catch((err: unknown) => {
  console.error("\nSeed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
