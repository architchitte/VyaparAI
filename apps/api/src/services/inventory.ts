import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { badRequest, conflict, notFound } from "../lib/errors";
import { emitToMerchant } from "../lib/realtime";
import { istDate } from "../lib/time";
import {
  analyzeReceivePricing,
  costChangePct as calcCostChangePct,
  marginPct as calcMarginPct,
  type ReceivePricingPreview,
} from "./pricing";
import { scheduleRagReindex } from "./rag/indexer";

export type InventoryStatus = "ok" | "low" | "dead";
export type CostTrend = "up" | "down" | "flat";

export type InventoryItemView = {
  id: string;
  name: string;
  category: string;
  unit: string;
  packSize: number;
  costPrice: number | null;
  avgCost: number | null;
  lastCost: number | null;
  sellPrice: number | null;
  mrp: number | null;
  priceRoundTo: number;
  marginPct: number | null;
  costTrend: CostTrend;
  costChangePct: number | null;
  vendorId: string | null;
  vendorName: string | null;
  stock: number;
  status: InventoryStatus;
  dailyAvg: number;
  aliases?: string[];
};

export type StockPurchaseView = {
  id: string;
  itemId: string;
  vendorId: string | null;
  vendorName: string | null;
  qty: number;
  unitCost: number;
  totalCost: number;
  source: "voice" | "manual" | "restock_received";
  proposalId: string | null;
  newSellPrice: number | null;
  receivedAt: string;
  undone: boolean;
};

export type PriceHistoryEntry = {
  id: string;
  itemId: string;
  field: "cost" | "sell";
  oldValue: number | null;
  newValue: number;
  reason: string;
  actor: "merchant" | "system";
  purchaseId: string | null;
  createdAt: string;
};

type InventoryRow = {
  id: string;
  name: string;
  category: string;
  unit: string;
  pack_size: number;
  cost_price: number | null;
  avg_cost: number | null;
  last_cost: number | null;
  sell_price: number | null;
  mrp: number | null;
  price_round_to: number;
  last_purchase_cost: number | null;
  last_purchase_prev_cost: number | null;
  supplier_id: string | null;
  vendor_name: string | null;
  vendor_lead_days: number | null;
  current_qty: number | null;
  sales_30d: number;
  aliases?: string[] | null;
};

const DEFAULT_LEAD_DAYS = 2;
export const CASH_SALE_UNDO_WINDOW_MINUTES = 10;
export const STOCK_RECEIVE_UNDO_WINDOW_MINUTES = 10;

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
  const costPrice = r.cost_price === null ? null : Number(r.cost_price);
  const avgCost = r.avg_cost === null ? costPrice : Number(r.avg_cost);
  const lastCost = r.last_cost === null ? costPrice : Number(r.last_cost);
  const sellPrice = r.sell_price === null ? null : Number(r.sell_price);
  const mrp = r.mrp === null ? null : Number(r.mrp);
  const baseCost = avgCost ?? lastCost ?? costPrice;
  const margin = sellPrice && sellPrice > 0 && baseCost !== null ? calcMarginPct(sellPrice, baseCost) : null;

  let costChange: number | null = null;
  let costTrend: CostTrend = "flat";
  if (r.last_purchase_cost !== null && r.last_purchase_prev_cost !== null && Number(r.last_purchase_prev_cost) > 0) {
    const ch = calcCostChangePct(Number(r.last_purchase_prev_cost), Number(r.last_purchase_cost));
    if (ch !== 0) {
      costChange = ch;
      costTrend = ch > 0 ? "up" : "down";
    }
  }

  return {
    id: r.id,
    name: r.name,
    category: r.category,
    unit: r.unit,
    packSize: Number(r.pack_size),
    costPrice,
    avgCost,
    lastCost,
    sellPrice,
    mrp,
    priceRoundTo: Number(r.price_round_to ?? 1),
    marginPct: margin,
    costTrend,
    costChangePct: costChange,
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
    select i.id, i.name, i.category, i.unit, i.pack_size,
           i.cost_price, i.avg_cost, i.last_cost, i.sell_price, i.mrp, i.price_round_to, i.aliases,
           lp.unit_cost as last_purchase_cost,
           coalesce(lp.prev_last_cost, lp.prev_cost_price) as last_purchase_prev_cost,
           case when s.id is not null and not s.archived then s.id else null end as supplier_id,
           case when s.id is not null and not s.archived then s.name else null end as vendor_name,
           case when s.id is not null and not s.archived then s.lead_days else null end as vendor_lead_days,
           coalesce(st.current_qty, 0) as current_qty,
           coalesce(sales.qty, 0) as sales_30d
    from items i
    left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
    left join suppliers s on s.id = i.supplier_id and s.merchant_id = i.merchant_id
    left join lateral (
      select sp.unit_cost, sp.prev_last_cost, sp.prev_cost_price
      from stock_purchases sp
      where sp.merchant_id = i.merchant_id and sp.item_id = i.id and not sp.undone
      order by sp.received_at desc
      limit 1
    ) lp on true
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
    mrp?: number | null;
    priceRoundTo?: number;
    vendorId?: string | null;
    stock: number;
  },
): Promise<InventoryItemView> {
  const item = await getDb().begin(async (tx) => {
    if (input.vendorId) await assertVendorActive(tx, merchantId, input.vendorId);
    if (input.mrp && input.mrp > 0 && input.sellPrice && input.sellPrice > input.mrp) {
      throw badRequest("ABOVE_MRP", `Selling price ₹${input.sellPrice} cannot exceed MRP ₹${input.mrp}`);
    }
    const costVal = input.costPrice ?? null;
    const roundTo = input.priceRoundTo && input.priceRoundTo >= 1 ? Math.round(input.priceRoundTo) : 1;

    const [dup] = await tx<{ id: string; archived: boolean }[]>`
      select id, archived from items where merchant_id = ${merchantId} and name = ${input.name} for update`;
    if (dup && !dup.archived) throw conflict("DUPLICATE_ITEM", `Item "${input.name}" already exists`);

    let id: string;
    if (dup && dup.archived) {
      await tx`
        update items
        set archived = false, category = ${input.category}, unit = ${input.unit}, pack_size = ${input.packSize},
            cost_price = ${costVal}, avg_cost = ${costVal}, last_cost = ${costVal},
            sell_price = ${input.sellPrice ?? null}, mrp = ${input.mrp ?? null}, price_round_to = ${roundTo},
            supplier_id = ${input.vendorId ?? null}
        where merchant_id = ${merchantId} and id = ${dup.id}`;
      await tx`
        insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
        values (${dup.id}, ${merchantId}, ${input.stock}, 0, now())
        on conflict (item_id) do update set current_qty = excluded.current_qty, updated_at = now()`;
      id = dup.id;
    } else {
      const [inserted] = await tx<{ id: string }[]>`
        insert into items (merchant_id, supplier_id, name, category, unit, pack_size, cost_price, avg_cost, last_cost, sell_price, mrp, price_round_to)
        values (${merchantId}, ${input.vendorId ?? null}, ${input.name}, ${input.category}, ${input.unit},
                ${input.packSize}, ${costVal}, ${costVal}, ${costVal}, ${input.sellPrice ?? null}, ${input.mrp ?? null}, ${roundTo})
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
    mrp?: number | null;
    priceRoundTo?: number;
    vendorId?: string | null;
  },
): Promise<InventoryItemView> {
  const item = await getDb().begin(async (tx) => {
    const [existing] = await tx<{
      id: string; name: string; category: string; unit: string; pack_size: number;
      cost_price: number | null; avg_cost: number | null; last_cost: number | null;
      sell_price: number | null; mrp: number | null; price_round_to: number; supplier_id: string | null;
    }[]>`
      select id, name, category, unit, pack_size, cost_price, avg_cost, last_cost, sell_price, mrp, price_round_to, supplier_id
      from items where merchant_id = ${merchantId} and id = ${itemId} and not archived for update`;
    if (!existing) throw notFound("Item");

    if (patch.vendorId) await assertVendorActive(tx, merchantId, patch.vendorId);
    if (patch.name && patch.name !== existing.name) {
      const [clash] = await tx`
        select 1 from items where merchant_id = ${merchantId} and name = ${patch.name} and id <> ${itemId}`;
      if (clash) throw conflict("DUPLICATE_ITEM", `Item "${patch.name}" already exists`);
    }

    const nextCost = patch.costPrice !== undefined ? patch.costPrice : existing.cost_price;
    const nextSell = patch.sellPrice !== undefined ? patch.sellPrice : existing.sell_price;
    const nextMrp = patch.mrp !== undefined ? patch.mrp : existing.mrp;
    if (nextMrp !== null && Number(nextMrp) > 0 && nextSell !== null && Number(nextSell) > Number(nextMrp)) {
      throw badRequest("ABOVE_MRP", `Selling price ₹${Number(nextSell)} cannot exceed MRP ₹${Number(nextMrp)}`);
    }

    const costChanged = patch.costPrice !== undefined && Number(patch.costPrice ?? -1) !== Number(existing.cost_price ?? -1);
    const nextLastCost = patch.costPrice !== undefined ? patch.costPrice : existing.last_cost;
    const nextAvgCost = patch.costPrice !== undefined && (existing.avg_cost === null || Number(existing.avg_cost) === Number(existing.cost_price ?? -1))
      ? patch.costPrice
      : existing.avg_cost;
    const nextRoundTo = patch.priceRoundTo !== undefined ? Math.max(1, Math.round(patch.priceRoundTo)) : existing.price_round_to;

    await tx`
      update items
      set name = ${patch.name ?? existing.name},
          category = ${patch.category ?? existing.category},
          unit = ${patch.unit ?? existing.unit},
          pack_size = ${patch.packSize ?? existing.pack_size},
          cost_price = ${nextCost},
          avg_cost = ${nextAvgCost},
          last_cost = ${nextLastCost},
          sell_price = ${nextSell},
          mrp = ${nextMrp},
          price_round_to = ${nextRoundTo},
          supplier_id = ${patch.vendorId !== undefined ? patch.vendorId : existing.supplier_id}
      where merchant_id = ${merchantId} and id = ${itemId}`;

    if (costChanged && patch.costPrice !== undefined && patch.costPrice !== null) {
      await tx`
        insert into price_history (merchant_id, item_id, field, old_value, new_value, reason, actor)
        values (${merchantId}, ${itemId}, 'cost', ${existing.last_cost ?? existing.cost_price}, ${patch.costPrice}, 'manual_edit', 'merchant')`;
    }
    const sellChanged = patch.sellPrice !== undefined && Number(patch.sellPrice ?? -1) !== Number(existing.sell_price ?? -1);
    if (sellChanged && patch.sellPrice !== undefined && patch.sellPrice !== null) {
      await tx`
        insert into price_history (merchant_id, item_id, field, old_value, new_value, reason, actor)
        values (${merchantId}, ${itemId}, 'sell', ${existing.sell_price}, ${patch.sellPrice}, 'manual_edit', 'merchant')`;
    }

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

export type ReceiveStockInput = {
  itemId: string;
  qty: number;
  unitCost?: number;
  vendorId?: string | null;
  newSellPrice?: number;
};

type ReceiveLockRow = {
  id: string;
  name: string;
  unit: string;
  cost_price: number | null;
  avg_cost: number | null;
  last_cost: number | null;
  sell_price: number | null;
  mrp: number | null;
  price_round_to: number;
  supplier_id: string | null;
  current_qty: number | null;
  on_order_qty: number | null;
};

async function fetchReceiveRow(
  db: Queryable,
  merchantId: string,
  itemId: string,
  lock: boolean,
): Promise<ReceiveLockRow> {
  const [row] = await db<ReceiveLockRow[]>`
    select i.id, i.name, i.unit, i.cost_price, i.avg_cost, i.last_cost, i.sell_price, i.mrp, i.price_round_to,
           i.supplier_id, st.current_qty, st.on_order_qty
    from items i
    left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
    where i.merchant_id = ${merchantId} and i.id = ${itemId} and not i.archived
    ${lock ? db`for update of i` : db``}`;
  if (!row) throw notFound("Item");
  return row;
}

function buildReceivePreviewFromRow(
  row: ReceiveLockRow,
  qty: number,
  unitCostOverride?: number,
  opts?: { defaultZeroIfNoCost?: boolean },
): { unitCost: number; totalCost: number; pricing: ReceivePricingPreview } {
  const fallbackCost = row.last_cost !== null
    ? Number(row.last_cost)
    : row.cost_price !== null
      ? Number(row.cost_price)
      : row.avg_cost !== null
        ? Number(row.avg_cost)
        : null;
  const resolvedCost = unitCostOverride !== undefined && unitCostOverride !== null
    ? round(unitCostOverride, 2)
    : fallbackCost !== null
      ? round(fallbackCost, 2)
      : opts?.defaultZeroIfNoCost
        ? 0
        : null;
  if (resolvedCost === null || resolvedCost < 0) {
    throw badRequest("UNIT_COST_REQUIRED", `Purchase unit cost is required for ${row.name}`);
  }

  const pricing = analyzeReceivePricing({
    currentQty: Number(row.current_qty ?? 0),
    lastCost: row.last_cost !== null ? Number(row.last_cost) : row.cost_price !== null ? Number(row.cost_price) : null,
    avgCost: row.avg_cost !== null ? Number(row.avg_cost) : row.cost_price !== null ? Number(row.cost_price) : null,
    sellPrice: row.sell_price !== null ? Number(row.sell_price) : null,
    mrp: row.mrp !== null ? Number(row.mrp) : null,
    priceRoundTo: Number(row.price_round_to ?? 1),
    addedQty: qty,
    addedUnitCost: resolvedCost,
  });

  return { unitCost: resolvedCost, totalCost: round(qty * resolvedCost, 2), pricing };
}

export async function previewReceiveStock(
  merchantId: string,
  input: ReceiveStockInput,
): Promise<{
  item: InventoryItemView;
  qty: number;
  unitCost: number;
  totalCost: number;
  pricing: ReceivePricingPreview;
}> {
  const db = getDb();
  const row = await fetchReceiveRow(db, merchantId, input.itemId, false);
  const { unitCost, totalCost, pricing } = buildReceivePreviewFromRow(row, input.qty, input.unitCost);
  if (
    input.newSellPrice !== undefined
    && input.newSellPrice !== null
    && pricing.mrp !== null
    && input.newSellPrice > pricing.mrp
  ) {
    throw badRequest("ABOVE_MRP", `Selling price ₹${input.newSellPrice} cannot exceed MRP ₹${pricing.mrp}`);
  }
  const item = await loadItem(db, merchantId, input.itemId);
  return { item, qty: round(input.qty, 2), unitCost, totalCost, pricing };
}

export async function receiveStockInTx(
  tx: Queryable,
  merchantId: string,
  input: ReceiveStockInput,
  opts: {
    source: "voice" | "manual" | "restock_received";
    proposalId?: string;
    reduceOnOrderQty?: number;
    defaultZeroIfNoCost?: boolean;
  },
): Promise<{
  purchase: StockPurchaseView;
  pricing: ReceivePricingPreview;
  newQty: number;
  newOnOrderQty: number;
}> {
  const row = await fetchReceiveRow(tx, merchantId, input.itemId, true);
  if (input.vendorId) await assertVendorActive(tx, merchantId, input.vendorId);

  const qty = round(input.qty, 2);
  const { unitCost, totalCost, pricing } = buildReceivePreviewFromRow(row, qty, input.unitCost, {
    defaultZeroIfNoCost: opts.defaultZeroIfNoCost,
  });

  const mrp = pricing.mrp;
  const requestedSell = input.newSellPrice !== undefined && input.newSellPrice !== null
    ? round(input.newSellPrice, 2)
    : null;
  if (requestedSell !== null && mrp !== null && mrp > 0 && requestedSell > mrp) {
    throw badRequest("ABOVE_MRP", `Selling price ₹${requestedSell} cannot exceed MRP ₹${mrp}`);
  }

  const prevQty = Number(row.current_qty ?? 0);
  const prevOnOrder = Number(row.on_order_qty ?? 0);
  const newQty = round(prevQty + qty, 2);
  const reduceBy = Math.max(0, opts.reduceOnOrderQty ?? 0);
  const newOnOrderQty = round(Math.max(0, prevOnOrder - reduceBy), 2);
  const vendorId = input.vendorId !== undefined ? input.vendorId : row.supplier_id;

  if (opts.reduceOnOrderQty !== undefined) {
    await tx`
      insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
      values (${row.id}, ${merchantId}, ${newQty}, ${newOnOrderQty}, now())
      on conflict (item_id) do update
      set current_qty = ${newQty},
          on_order_qty = ${newOnOrderQty},
          updated_at = now()`;
  } else {
    await tx`
      insert into stock (item_id, merchant_id, current_qty, on_order_qty, updated_at)
      values (${row.id}, ${merchantId}, ${newQty}, ${newOnOrderQty}, now())
      on conflict (item_id) do update
      set current_qty = ${newQty},
          updated_at = now()`;
  }

  const [purchaseRow] = await tx<{
    id: string;
    item_id: string;
    vendor_id: string | null;
    qty: number;
    unit_cost: number;
    total_cost: number;
    source: "voice" | "manual" | "restock_received";
    proposal_id: string | null;
    new_sell_price: number | null;
    received_at: Date;
    undone: boolean;
  }[]>`
    insert into stock_purchases (
      merchant_id, item_id, vendor_id, qty, unit_cost, total_cost, source, proposal_id,
      prev_stock, prev_avg_cost, prev_last_cost, prev_cost_price, prev_sell_price, new_sell_price
    ) values (
      ${merchantId}, ${row.id}, ${vendorId ?? null}, ${qty}, ${unitCost}, ${totalCost}, ${opts.source}, ${opts.proposalId ?? null},
      ${prevQty}, ${row.avg_cost}, ${row.last_cost}, ${row.cost_price}, ${row.sell_price}, ${requestedSell}
    )
    returning id, item_id, vendor_id, qty, unit_cost, total_cost, source, proposal_id, new_sell_price, received_at, undone`;

  await tx`
    update items
    set avg_cost = ${pricing.newAvgCost},
        last_cost = ${pricing.newCost},
        cost_price = ${pricing.newCost},
        sell_price = ${requestedSell !== null ? requestedSell : row.sell_price}
    where merchant_id = ${merchantId} and id = ${row.id}`;

  const oldLastCost = row.last_cost !== null ? Number(row.last_cost) : row.cost_price !== null ? Number(row.cost_price) : null;
  if (oldLastCost === null || Math.abs(oldLastCost - pricing.newCost) > 0.001) {
    await tx`
      insert into price_history (merchant_id, item_id, field, old_value, new_value, reason, actor, purchase_id)
      values (${merchantId}, ${row.id}, 'cost', ${oldLastCost}, ${pricing.newCost}, ${opts.source}, 'merchant', ${purchaseRow!.id})`;
  }

  const oldSell = row.sell_price !== null ? Number(row.sell_price) : null;
  if (requestedSell !== null && (oldSell === null || Math.abs(oldSell - requestedSell) > 0.001)) {
    const reason = pricing.suggestedSellPrice !== null && Math.abs(requestedSell - pricing.suggestedSellPrice) < 0.01
      ? "margin_keep_suggestion"
      : "merchant_receive_update";
    await tx`
      insert into price_history (merchant_id, item_id, field, old_value, new_value, reason, actor, purchase_id)
      values (${merchantId}, ${row.id}, 'sell', ${oldSell}, ${requestedSell}, ${reason}, 'merchant', ${purchaseRow!.id})`;
  }

  await logAudit(merchantId, "merchant", "stock_received", "stock_purchase", purchaseRow!.id, {
    itemId: row.id,
    name: row.name,
    qty,
    unitCost,
    oldCost: pricing.oldCost,
    newAvgCost: pricing.newAvgCost,
    oldSellPrice: oldSell,
    newSellPrice: requestedSell,
    source: opts.source,
    proposalId: opts.proposalId ?? null,
  }, tx);

  const vendorName = vendorId
    ? (await tx<{ name: string }[]>`select name from suppliers where merchant_id = ${merchantId} and id = ${vendorId}`)[0]?.name ?? null
    : null;

  return {
    purchase: {
      id: purchaseRow!.id,
      itemId: purchaseRow!.item_id,
      vendorId: purchaseRow!.vendor_id,
      vendorName,
      qty: Number(purchaseRow!.qty),
      unitCost: Number(purchaseRow!.unit_cost),
      totalCost: Number(purchaseRow!.total_cost),
      source: purchaseRow!.source,
      proposalId: purchaseRow!.proposal_id,
      newSellPrice: purchaseRow!.new_sell_price !== null ? Number(purchaseRow!.new_sell_price) : null,
      receivedAt: purchaseRow!.received_at.toISOString(),
      undone: purchaseRow!.undone,
    },
    pricing,
    newQty,
    newOnOrderQty,
  };
}

export async function receiveStock(
  merchantId: string,
  input: ReceiveStockInput,
  source: "voice" | "manual" | "restock_received" = "manual",
): Promise<{
  item: InventoryItemView;
  purchase: StockPurchaseView;
  pricing: ReceivePricingPreview;
}> {
  const result = await getDb().begin(async (tx) => {
    const res = await receiveStockInTx(tx, merchantId, input, { source });
    const item = await loadItem(tx, merchantId, input.itemId);
    return { item, purchase: res.purchase, pricing: res.pricing };
  });

  emitToMerchant(merchantId, "inventory:updated", {
    action: "stock_received",
    purchaseId: result.purchase.id,
    itemIds: [result.item.id],
  });
  scheduleRagReindex(merchantId, { itemIds: [result.item.id] });
  return result;
}

export async function undoStockReceive(
  merchantId: string,
  purchaseId: string,
): Promise<{ undone: true; item: InventoryItemView }> {
  const item = await getDb().begin(async (tx) => {
    const [p] = await tx<{
      id: string;
      item_id: string;
      qty: number;
      prev_stock: number | null;
      prev_avg_cost: number | null;
      prev_last_cost: number | null;
      prev_cost_price: number | null;
      prev_sell_price: number | null;
      new_sell_price: number | null;
      undone: boolean;
      age_minutes: number;
    }[]>`
      select id, item_id, qty, prev_stock, prev_avg_cost, prev_last_cost, prev_cost_price,
             prev_sell_price, new_sell_price, undone,
             extract(epoch from now() - received_at) / 60 as age_minutes
      from stock_purchases
      where merchant_id = ${merchantId} and id = ${purchaseId}
      for update`;
    if (!p) throw notFound("Stock purchase");
    if (p.undone) throw conflict("ALREADY_UNDONE", "This stock receive was already undone");
    if (Number(p.age_minutes) > STOCK_RECEIVE_UNDO_WINDOW_MINUTES) {
      throw conflict("UNDO_WINDOW_EXPIRED", `Stock receives can only be undone within ${STOCK_RECEIVE_UNDO_WINDOW_MINUTES} minutes`);
    }

    const row = await fetchReceiveRow(tx, merchantId, p.item_id, true);
    const nextQty = round(Number(row.current_qty ?? 0) - Number(p.qty), 2);
    if (nextQty < 0) {
      throw badRequest("INSUFFICIENT_STOCK", `Cannot undo: ${row.name} only has ${Number(row.current_qty ?? 0)} ${row.unit} left`);
    }

    await tx`
      update stock set current_qty = ${nextQty}, updated_at = now()
      where merchant_id = ${merchantId} and item_id = ${p.item_id}`;

    const restoreSell = p.new_sell_price !== null
      && row.sell_price !== null
      && Math.abs(Number(row.sell_price) - Number(p.new_sell_price)) < 0.01
      ? p.prev_sell_price
      : row.sell_price;

    await tx`
      update items
      set avg_cost = ${p.prev_avg_cost},
          last_cost = ${p.prev_last_cost},
          cost_price = ${p.prev_cost_price},
          sell_price = ${restoreSell}
      where merchant_id = ${merchantId} and id = ${p.item_id}`;

    await tx`update stock_purchases set undone = true where merchant_id = ${merchantId} and id = ${purchaseId}`;
    await tx`delete from price_history where merchant_id = ${merchantId} and purchase_id = ${purchaseId}`;

    await logAudit(merchantId, "merchant", "stock_receive_undone", "stock_purchase", purchaseId, {
      itemId: p.item_id,
      qty: Number(p.qty),
      restoredQty: nextQty,
      restoredSellPrice: restoreSell !== null ? Number(restoreSell) : null,
    }, tx);

    return loadItem(tx, merchantId, p.item_id);
  });

  emitToMerchant(merchantId, "inventory:updated", {
    action: "stock_receive_undone",
    purchaseId,
    itemIds: [item.id],
  });
  scheduleRagReindex(merchantId, { itemIds: [item.id] });
  return { undone: true, item };
}

export async function updateItemSellPrice(
  merchantId: string,
  itemId: string,
  newSellPrice: number,
  reason = "manual_sell_update",
): Promise<InventoryItemView> {
  const cleanSell = round(newSellPrice, 2);
  const item = await getDb().begin(async (tx) => {
    const row = await fetchReceiveRow(tx, merchantId, itemId, true);
    const mrp = row.mrp !== null ? Number(row.mrp) : null;
    if (mrp !== null && mrp > 0 && cleanSell > mrp) {
      throw badRequest("ABOVE_MRP", `Selling price ₹${cleanSell} cannot exceed MRP ₹${mrp}`);
    }
    const oldSell = row.sell_price !== null ? Number(row.sell_price) : null;
    await tx`
      update items set sell_price = ${cleanSell}
      where merchant_id = ${merchantId} and id = ${itemId}`;

    if (oldSell === null || Math.abs(oldSell - cleanSell) > 0.001) {
      await tx`
        insert into price_history (merchant_id, item_id, field, old_value, new_value, reason, actor)
        values (${merchantId}, ${itemId}, 'sell', ${oldSell}, ${cleanSell}, ${reason}, 'merchant')`;
    }

    await logAudit(merchantId, "merchant", "item_sell_price_updated", "item", itemId, {
      name: row.name,
      oldSellPrice: oldSell,
      newSellPrice: cleanSell,
      reason,
    }, tx);

    return loadItem(tx, merchantId, itemId);
  });

  emitToMerchant(merchantId, "inventory:updated", { action: "sell_price_updated", itemIds: [itemId] });
  scheduleRagReindex(merchantId, { itemIds: [itemId] });
  return item;
}

export async function getItemPriceHistory(
  merchantId: string,
  itemId: string,
): Promise<{
  item: InventoryItemView;
  history: PriceHistoryEntry[];
  purchases: StockPurchaseView[];
}> {
  const db = getDb();
  const item = await loadItem(db, merchantId, itemId);

  const historyRows = await db<{
    id: string;
    item_id: string;
    field: "cost" | "sell";
    old_value: number | null;
    new_value: number;
    reason: string;
    actor: "merchant" | "system";
    purchase_id: string | null;
    created_at: Date;
  }[]>`
    select id, item_id, field, old_value, new_value, reason, actor, purchase_id, created_at
    from price_history
    where merchant_id = ${merchantId} and item_id = ${itemId}
    order by created_at asc
    limit 100`;

  const purchaseRows = await db<{
    id: string;
    item_id: string;
    vendor_id: string | null;
    vendor_name: string | null;
    qty: number;
    unit_cost: number;
    total_cost: number;
    source: "voice" | "manual" | "restock_received";
    proposal_id: string | null;
    new_sell_price: number | null;
    received_at: Date;
    undone: boolean;
  }[]>`
    select sp.id, sp.item_id, sp.vendor_id, s.name as vendor_name, sp.qty, sp.unit_cost, sp.total_cost,
           sp.source, sp.proposal_id, sp.new_sell_price, sp.received_at, sp.undone
    from stock_purchases sp
    left join suppliers s on s.id = sp.vendor_id and s.merchant_id = sp.merchant_id
    where sp.merchant_id = ${merchantId} and sp.item_id = ${itemId} and not sp.undone
    order by sp.received_at desc
    limit 30`;

  return {
    item,
    history: historyRows.map((h) => ({
      id: h.id,
      itemId: h.item_id,
      field: h.field,
      oldValue: h.old_value !== null ? Number(h.old_value) : null,
      newValue: Number(h.new_value),
      reason: h.reason,
      actor: h.actor,
      purchaseId: h.purchase_id,
      createdAt: h.created_at.toISOString(),
    })),
    purchases: purchaseRows.map((p) => ({
      id: p.id,
      itemId: p.item_id,
      vendorId: p.vendor_id,
      vendorName: p.vendor_name,
      qty: Number(p.qty),
      unitCost: Number(p.unit_cost),
      totalCost: Number(p.total_cost),
      source: p.source,
      proposalId: p.proposal_id,
      newSellPrice: p.new_sell_price !== null ? Number(p.new_sell_price) : null,
      receivedAt: p.received_at.toISOString(),
      undone: p.undone,
    })),
  };
}
