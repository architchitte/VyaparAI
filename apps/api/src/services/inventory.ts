import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { badRequest, conflict, notFound } from "../lib/errors";
import { emitToMerchant } from "../lib/realtime";
import { istDate } from "../lib/time";
import { scheduleRagReindex } from "./rag/indexer";

export type InventoryStatus = "ok" | "low" | "dead";

export type InventoryItemView = {
  id: string;
  name: string;
  category: string;
  unit: string;
  packSize: number;
  costPrice: number | null;
  sellPrice: number | null;
  vendorId: string | null;
  vendorName: string | null;
  stock: number;
  status: InventoryStatus;
  dailyAvg: number;
  aliases?: string[];
};

type InventoryRow = {
  id: string;
  name: string;
  category: string;
  unit: string;
  pack_size: number;
  cost_price: number | null;
  sell_price: number | null;
  supplier_id: string | null;
  vendor_name: string | null;
  vendor_lead_days: number | null;
  current_qty: number | null;
  sales_30d: number;
  aliases?: string[] | null;
};

const DEFAULT_LEAD_DAYS = 2;
export const CASH_SALE_UNDO_WINDOW_MINUTES = 10;

const round = (n: number, decimals = 2) => {
  const f = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * f) / f;
};

function toItemView(r: InventoryRow): InventoryItemView {
  const sales30d = Number(r.sales_30d ?? 0);
  const stock = Number(r.current_qty ?? 0);
  const perDay = sales30d / 30;
  const leadDays = r.vendor_lead_days ?? DEFAULT_LEAD_DAYS;
  const status: InventoryStatus = sales30d === 0 ? "dead" : stock < perDay * (leadDays + 3) ? "low" : "ok";
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    unit: r.unit,
    packSize: Number(r.pack_size),
    costPrice: r.cost_price === null ? null : Number(r.cost_price),
    sellPrice: r.sell_price === null ? null : Number(r.sell_price),
    vendorId: r.supplier_id,
    vendorName: r.vendor_name,
    stock,
    status,
    dailyAvg: round(perDay, 2),
    ...(Array.isArray(r.aliases) && r.aliases.length ? { aliases: r.aliases } : {}),
  };
}

async function fetchItems(db: Queryable, merchantId: string, itemId?: string): Promise<InventoryRow[]> {
  return db<InventoryRow[]>`
    select i.id, i.name, i.category, i.unit, i.pack_size, i.cost_price, i.sell_price, i.aliases,
           case when s.id is not null and not s.archived then s.id else null end as supplier_id,
           case when s.id is not null and not s.archived then s.name else null end as vendor_name,
           case when s.id is not null and not s.archived then s.lead_days else null end as vendor_lead_days,
           coalesce(st.current_qty, 0) as current_qty,
           coalesce(sales.qty, 0) as sales_30d
    from items i
    left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
    left join suppliers s on s.id = i.supplier_id and s.merchant_id = i.merchant_id
    left join lateral (
      select sum(x.qty) as qty from item_sales x
      where x.merchant_id = i.merchant_id and x.item_id = i.id and x.sold_at > now() - interval '30 days'
    ) sales on true
    where i.merchant_id = ${merchantId} and not i.archived
      ${itemId ? db`and i.id = ${itemId}` : db``}
    order by i.name`;
}

async function loadItem(db: Queryable, merchantId: string, itemId: string): Promise<InventoryItemView> {
  const [row] = await fetchItems(db, merchantId, itemId);
  if (!row) throw notFound("Item");
  return toItemView(row);
}

async function assertVendorActive(db: Queryable, merchantId: string, vendorId: string): Promise<void> {
  const [v] = await db<{ id: string }[]>`
    select id from suppliers where merchant_id = ${merchantId} and id = ${vendorId} and not archived`;
  if (!v) throw badRequest("VENDOR_NOT_FOUND", "Selected vendor does not exist or is archived");
}

export async function getInventory(
  merchantId: string,
  opts: { search?: string; filter?: "all" | "low" | "dead"; category?: string } = {},
): Promise<{ items: InventoryItemView[]; categories: string[] }> {
  const all = (await fetchItems(getDb(), merchantId)).map(toItemView);
  const categories = [...new Set(all.map((i) => i.category))].sort((a, b) => a.localeCompare(b));
  const q = opts.search?.trim().toLowerCase();
  const cat = opts.category?.trim();
  const filter = opts.filter ?? "all";

  const items = all.filter((item) => {
    if (filter === "low" && item.status !== "low") return false;
    if (filter === "dead" && item.status !== "dead") return false;
    if (cat && item.category !== cat) return false;
    if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) return false;
    return true;
  });

  return { items, categories };
}

export async function createInventoryItem(
  merchantId: string,
  input: {
    name: string;
    category: string;
    unit: string;
    packSize: number;
    costPrice?: number | null;
    sellPrice?: number | null;
    vendorId?: string | null;
    stock: number;
  },
): Promise<InventoryItemView> {
  const item = await getDb().begin(async (tx) => {
    if (input.vendorId) await assertVendorActive(tx, merchantId, input.vendorId);

    const [dup] = await tx<{ id: string; archived: boolean }[]>`
      select id, archived from items where merchant_id = ${merchantId} and name = ${input.name} for update`;
    if (dup && !dup.archived) throw conflict("DUPLICATE_ITEM", `Item "${input.name}" already exists`);

    let id: string;
    if (dup && dup.archived) {
      await tx`
        update items
        set archived = false, category = ${input.category}, unit = ${input.unit}, pack_size = ${input.packSize},
            cost_price = ${input.costPrice ?? null}, sell_price = ${input.sellPrice ?? null}, supplier_id = ${input.vendorId ?? null}
        where merchant_id = ${merchantId} and id = ${dup.id}`;
      await tx`
        insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
        values (${dup.id}, ${merchantId}, ${input.stock}, 0, now())
        on conflict (item_id) do update set current_qty = excluded.current_qty, updated_at = now()`;
      id = dup.id;
    } else {
      const [inserted] = await tx<{ id: string }[]>`
        insert into items (merchant_id, supplier_id, name, category, unit, pack_size, cost_price, sell_price)
        values (${merchantId}, ${input.vendorId ?? null}, ${input.name}, ${input.category}, ${input.unit},
                ${input.packSize}, ${input.costPrice ?? null}, ${input.sellPrice ?? null})
        returning id`;
      id = inserted!.id;
      await tx`
        insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
        values (${id}, ${merchantId}, ${input.stock}, 0, now())`;
    }

    await logAudit(merchantId, "merchant", "inventory_item_created", "item", id, { name: input.name, stock: input.stock }, tx);
    return loadItem(tx, merchantId, id);
  });

  emitToMerchant(merchantId, "inventory:updated", { action: "item_created", itemIds: [item.id] });
  return item;
}

export async function updateInventoryItem(
  merchantId: string,
  itemId: string,
  patch: {
    name?: string;
    category?: string;
    unit?: string;
    packSize?: number;
    costPrice?: number | null;
    sellPrice?: number | null;
    vendorId?: string | null;
  },
): Promise<InventoryItemView> {
  const item = await getDb().begin(async (tx) => {
    const [existing] = await tx<{
      id: string; name: string; category: string; unit: string; pack_size: number;
      cost_price: number | null; sell_price: number | null; supplier_id: string | null;
    }[]>`
      select id, name, category, unit, pack_size, cost_price, sell_price, supplier_id
      from items where merchant_id = ${merchantId} and id = ${itemId} and not archived for update`;
    if (!existing) throw notFound("Item");

    if (patch.vendorId) await assertVendorActive(tx, merchantId, patch.vendorId);
    if (patch.name && patch.name !== existing.name) {
      const [clash] = await tx`
        select 1 from items where merchant_id = ${merchantId} and name = ${patch.name} and id <> ${itemId}`;
      if (clash) throw conflict("DUPLICATE_ITEM", `Item "${patch.name}" already exists`);
    }

    await tx`
      update items
      set name = ${patch.name ?? existing.name},
          category = ${patch.category ?? existing.category},
          unit = ${patch.unit ?? existing.unit},
          pack_size = ${patch.packSize ?? existing.pack_size},
          cost_price = ${patch.costPrice !== undefined ? patch.costPrice : existing.cost_price},
          sell_price = ${patch.sellPrice !== undefined ? patch.sellPrice : existing.sell_price},
          supplier_id = ${patch.vendorId !== undefined ? patch.vendorId : existing.supplier_id}
      where merchant_id = ${merchantId} and id = ${itemId}`;
    await logAudit(merchantId, "merchant", "inventory_item_updated", "item", itemId, patch as Record<string, unknown>, tx);
    return loadItem(tx, merchantId, itemId);
  });

  emitToMerchant(merchantId, "inventory:updated", { action: "item_updated", itemIds: [item.id] });
  return item;
}

export async function deleteInventoryItem(merchantId: string, itemId: string): Promise<{ deleted: true }> {
  await getDb().begin(async (tx) => {
    const [row] = await tx<{ id: string; name: string }[]>`
      update items set archived = true
      where merchant_id = ${merchantId} and id = ${itemId} and not archived
      returning id, name`;
    if (!row) throw notFound("Item");
    await logAudit(merchantId, "merchant", "inventory_item_archived", "item", itemId, { name: row.name }, tx);
  });
  emitToMerchant(merchantId, "inventory:updated", { action: "item_deleted", itemIds: [itemId] });
  return { deleted: true };
}

export async function adjustInventory(
  merchantId: string,
  input: { itemId: string; delta: number; reason: "restock" | "correction" },
): Promise<InventoryItemView> {
  const item = await getDb().begin(async (tx) => {
    const [row] = await tx<{ id: string; name: string; current_qty: number | null }[]>`
      select i.id, i.name, st.current_qty
      from items i
      left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
      where i.merchant_id = ${merchantId} and i.id = ${input.itemId} and not i.archived
      for update of i`;
    if (!row) throw notFound("Item");

    const current = Number(row.current_qty ?? 0);
    const next = round(current + input.delta, 2);
    if (next < 0) throw badRequest("INSUFFICIENT_STOCK", `${row.name} only has ${current} in stock`);

    await tx`
      insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
      values (${input.itemId}, ${merchantId}, ${next}, 0, now())
      on conflict (item_id) do update set current_qty = excluded.current_qty, updated_at = now()`;
    await logAudit(merchantId, "merchant", "inventory_adjusted", "item", input.itemId, {
      name: row.name, delta: input.delta, reason: input.reason, before: current, after: next,
    }, tx);
    return loadItem(tx, merchantId, input.itemId);
  });

  emitToMerchant(merchantId, "inventory:updated", { action: "adjusted", itemIds: [input.itemId] });
  scheduleRagReindex(merchantId, { itemIds: [input.itemId] });
  return item;
}

export async function recordCashSale(merchantId: string, lines: Array<{ itemId: string; qty: number }>) {
  // Combine duplicate itemIds cleanly
  const qtyById = new Map<string, number>();
  for (const l of lines) qtyById.set(l.itemId, round((qtyById.get(l.itemId) ?? 0) + l.qty, 2));
  const ids = [...qtyById.keys()];

  const result = await getDb().begin(async (tx) => {
    const rows = await tx<{ id: string; name: string; unit: string; sell_price: number | null; current_qty: number | null }[]>`
      select i.id, i.name, i.unit, i.sell_price, st.current_qty
      from items i
      left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
      where i.merchant_id = ${merchantId} and i.id in ${tx(ids)} and not i.archived
      for update of i`;
    const byId = new Map(rows.map((r) => [r.id, r]));

    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw notFound("Item");

    const pricedLines = ids.map((id) => {
      const r = byId.get(id)!;
      const qty = qtyById.get(id)!;
      const price = r.sell_price === null ? null : Number(r.sell_price);
      if (!price || price <= 0) throw badRequest("NO_SELL_PRICE", `${r.name} has no selling price configured`);
      const current = Number(r.current_qty ?? 0);
      if (current < qty) throw badRequest("INSUFFICIENT_STOCK", `${r.name} has only ${current} ${r.unit} in stock`);
      const lineTotal = round(price * qty, 2);
      const newStock = round(current - qty, 2);
      return { itemId: r.id, name: r.name, unit: r.unit, qty, unitPrice: price, lineTotal, newStock };
    });

    const amount = round(pricedLines.reduce((s, l) => s + l.lineTotal, 0), 2);
    const [txn] = await tx<{ id: string; paid_at: Date }[]>`
      insert into transactions (merchant_id, amount, status, source, payment_mode, raw)
      values (${merchantId}, ${amount}, 'SUCCESS', 'cash', 'CASH', ${tx.json({ kind: "cash_sale", items: pricedLines } as never)})
      returning id, paid_at`;

    for (const l of pricedLines) {
      await tx`
        insert into item_sales (merchant_id, item_id, qty, unit_price, transaction_id, sold_at)
        values (${merchantId}, ${l.itemId}, ${l.qty}, ${l.unitPrice}, ${txn!.id}, ${txn!.paid_at})`;
      await tx`
        insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
        values (${l.itemId}, ${merchantId}, ${l.newStock}, 0, now())
        on conflict (item_id) do update set current_qty = excluded.current_qty, updated_at = now()`;
    }

    await logAudit(merchantId, "merchant", "cash_sale_created", "transaction", txn!.id, {
      amount,
      items: pricedLines.map(({ itemId, name, qty, lineTotal }) => ({ itemId, name, qty, lineTotal })),
    }, tx);

    return {
      saleId: txn!.id,
      paidAt: txn!.paid_at.toISOString(),
      amount,
      items: pricedLines.map(({ itemId, name, qty, unit, lineTotal, newStock }) => ({
        itemId, name, qty, unit, lineTotal, newStock,
      })),
    };
  });

  emitToMerchant(merchantId, "inventory:updated", {
    action: "cash_sale",
    saleId: result.saleId,
    itemIds: result.items.map((i) => i.itemId),
  });
  emitToMerchant(merchantId, "payment:new", {
    transaction: {
      id: result.saleId,
      customerId: null,
      name: "Cash Sale",
      payerName: "Cash Sale",
      isWalkIn: true,
      amount: result.amount,
      paidAt: result.paidAt,
      minutesAgo: 0,
      ago: "just now",
      paymentMode: "CASH",
      source: "cash",
      status: "SUCCESS",
      paytmOrderId: null,
    },
    displayName: "Cash Sale",
    minutesAgo: 0,
    verified: false,
    purpose: "cash",
  });
  scheduleRagReindex(merchantId, {
    date: istDate(new Date(result.paidAt)),
    itemIds: result.items.map((i) => i.itemId),
  });
  return { saleId: result.saleId, amount: result.amount, items: result.items };
}

export async function undoCashSale(merchantId: string, saleId: string): Promise<{ undone: true }> {
  const itemIds = await getDb().begin(async (tx) => {
    const [sale] = await tx<{ id: string; undone: boolean; amount: number; age_minutes: number }[]>`
      select id, undone, amount, extract(epoch from now() - created_at) / 60 as age_minutes
      from transactions
      where merchant_id = ${merchantId} and id = ${saleId} and source = 'cash'
      for update`;
    if (!sale) throw notFound("Cash sale");
    if (sale.undone) throw conflict("ALREADY_UNDONE", "This cash sale was already undone");
    if (Number(sale.age_minutes) > CASH_SALE_UNDO_WINDOW_MINUTES) {
      throw conflict("UNDO_WINDOW_EXPIRED", `Cash sales can only be undone within ${CASH_SALE_UNDO_WINDOW_MINUTES} minutes`);
    }

    const salesRows = await tx<{ item_id: string; qty: number }[]>`
      select item_id, qty from item_sales where merchant_id = ${merchantId} and transaction_id = ${saleId}`;
    for (const s of salesRows) {
      await tx`
        update stock set current_qty = current_qty + ${Number(s.qty)}, updated_at = now()
        where merchant_id = ${merchantId} and item_id = ${s.item_id}`;
    }
    await tx`delete from item_sales where merchant_id = ${merchantId} and transaction_id = ${saleId}`;
    await tx`update transactions set undone = true where merchant_id = ${merchantId} and id = ${saleId}`;
    await logAudit(merchantId, "merchant", "cash_sale_undone", "transaction", saleId, {
      amount: Number(sale.amount),
      items_restored: salesRows.length,
    }, tx);
    return salesRows.map((s) => s.item_id);
  });

  emitToMerchant(merchantId, "inventory:updated", { action: "cash_sale_undone", saleId, itemIds });
  scheduleRagReindex(merchantId, { date: istDate(), itemIds });
  return { undone: true };
}
