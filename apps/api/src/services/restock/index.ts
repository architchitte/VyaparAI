/**
 * Festival-aware restock (feature 5): loads the shop's data, runs the pure engine (engine.ts) and
 * turns its lines into the GET /restock response or restock_order proposals (one PENDING proposal per
 * supplier: a new list updates the pending one instead of adding a duplicate).
 * Numbers only ever come from engine.ts; nothing here sends or spends anything.
 */
import { getDb } from "../../lib/db";
import { badRequest } from "../../lib/errors";
import type { MerchantContext } from "../../lib/merchant";
import { emitToMerchant } from "../../lib/realtime";
import { istDate } from "../../lib/time";
import type { RestockProposeResponse, RestockResponse } from "../../contracts/restock";
import { approveProposal, createProposal, updatePendingProposal } from "../proposals";
import { createInventoryItem, getInventory, updateInventoryItem } from "../inventory";
import {
  addDays, computeRestock, diffDays, groupBySupplier, proposalReason, round,
  AVG_DAYS, type BoostRow, type DailySale, type EngineItem, type EngineResult, type FestivalRow, type RestockLine,
} from "./engine";
import { fixedOrderTemplate, renderOrder } from "./supplierMessage";

/** Hindi display names for festivals (festivals.name is English). */
const FESTIVAL_HI: Record<string, string> = {
  "Makar Sankranti": "मकर संक्रांति",
  Diwali: "दिवाली",
  Holi: "होली",
  "Ganesh Chaturthi": "गणेश चतुर्थी",
  Navratri: "नवरात्रि",
};
export const festivalDisplayName = (name: string) => (FESTIVAL_HI[name] ? `${FESTIVAL_HI[name]} (${name})` : name);
export const festivalSpeechName = (name: string) => FESTIVAL_HI[name] ?? name;

/** Short names for the voice reply ("Til" / "तिल"); else the item name without "(1kg)". */
const SHORT_NAMES: Record<string, { text: string; speech: string }> = {
  til: { text: "Til", speech: "तिल" },
  gud: { text: "Gud", speech: "गुड़" },
  moongfali: { text: "Moongfali", speech: "मूंगफली" },
  kite_thread: { text: "Manja", speech: "मांजा" },
  kites: { text: "Patang", speech: "पतंग" },
};
export function shortItemName(category: string, name: string): { text: string; speech: string } {
  const plain = name.replace(/\s*\(.*?\)\s*/g, " ").trim();
  return SHORT_NAMES[category] ?? { text: plain, speech: plain };
}

type ShopFacts = { shopName: string; safetyBuffer: number; cashAvailable: number };
type SupplierRow = { id: string; name: string; phone: string | null; lead_days: number };

export type RestockContext = {
  today: string;
  shop: ShopFacts;
  items: EngineItem[];
  suppliers: Map<string, SupplierRow>;
  result: EngineResult;
};

/** Everything the engine needs, for "today" in IST. */
export async function loadRestock(merchantId: string, now: Date = new Date()): Promise<RestockContext> {
  const db = getDb();
  const today = istDate(now);

  const [[merchant], itemRows, supplierRows, festivals, rawBoosts] = await Promise.all([
    db<{ shop_name: string; safety_buffer: number; cash_available: number }[]>`
      select shop_name, safety_buffer, cash_available from merchants where id = ${merchantId}`,
    db<{
      id: string; name: string; category: string; unit: string; pack_size: number; cost_price: number | null;
      current_qty: number | null; on_order_qty: number | null; supplier_id: string | null; created_date: string; last_sale: string | null;
    }[]>`
      select i.id, i.name, i.category, i.unit, i.pack_size, coalesce(i.last_cost, i.cost_price) as cost_price,
             st.current_qty, st.on_order_qty, i.supplier_id,
             to_char((i.created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as created_date,
             (select to_char(max((x.sold_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM-DD')
                from item_sales x where x.merchant_id = i.merchant_id and x.item_id = i.id) as last_sale
      from items i
      left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
      where i.merchant_id = ${merchantId} and not i.archived
      order by i.name`,
    db<SupplierRow[]>`select id, name, phone, lead_days from suppliers where merchant_id = ${merchantId} and not archived`,
    db<FestivalRow[]>`select name, to_char(date, 'YYYY-MM-DD') as date from festivals order by date`,
    db<{ festival: string; category: string; multiplier: number; days_before: number }[]>`
      select festival, category, multiplier, days_before from festival_boosts`,
  ]);
  if (!merchant) throw badRequest("MERCHANT_NOT_FOUND", "Merchant not found");

  const boosts: BoostRow[] = rawBoosts.map((b) => ({ festival: b.festival, category: b.category, multiplier: Number(b.multiplier), daysBefore: b.days_before }));
  const suppliers = new Map(supplierRows.map((s) => [s.id, s]));
  const items: EngineItem[] = itemRows.map((r) => {
    const s = r.supplier_id ? suppliers.get(r.supplier_id) : undefined;
    return {
      itemId: r.id, name: r.name, category: r.category, unit: r.unit, packSize: Number(r.pack_size),
      unitCost: Number(r.cost_price ?? 0), currentStock: Number(r.current_qty ?? 0), onOrder: Number(r.on_order_qty ?? 0),
      supplierId: s?.id ?? null, supplierName: s?.name ?? null, leadDays: s?.lead_days ?? 2,
      lastSaleDate: r.last_sale, createdDate: r.created_date,
    };
  });

  // Daily sales: the recent averaging period + last year's festival windows (and the 28 days before them).
  const ranges: Array<[string, string]> = [[addDays(today, -(AVG_DAYS + 7)), addDays(today, -1)]];
  const horizon = addDays(today, 60);
  for (const f of festivals.filter((x) => x.date >= today && x.date <= horizon)) {
    const prev = festivals.filter((x) => x.name === f.name && x.date < today).at(-1);
    const maxBefore = Math.max(0, ...boosts.filter((b) => b.festival === f.name).map((b) => b.daysBefore));
    if (prev) ranges.push([addDays(prev.date, -(maxBefore + AVG_DAYS + 1)), prev.date]);
  }
  const sales: DailySale[] = [];
  const results = await Promise.all(ranges.map(([from, to]) => db<{ item_id: string; d: string; qty: number }[]>`
      select item_id, to_char((sold_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d, sum(qty) as qty
      from item_sales
      where merchant_id = ${merchantId}
        and (sold_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date
      group by 1, 2`));
  for (const rows of results) for (const r of rows) sales.push({ itemId: r.item_id, date: r.d, qty: Number(r.qty) });
  // the ranges may overlap: keep one row per item-day
  const unique = [...new Map(sales.map((s) => [`${s.itemId}|${s.date}`, s])).values()];

  const shop: ShopFacts = {
    shopName: merchant.shop_name, safetyBuffer: Number(merchant.safety_buffer), cashAvailable: Number(merchant.cash_available),
  };
  const result = computeRestock({ today, items, sales: unique, festivals, boosts, safetyBuffer: shop.safetyBuffer });
  return { today, shop, items, suppliers, result };
}

/** GET /restock (contracts/restock.ts). */
export async function getRestock(merchantId: string): Promise<RestockResponse> {
  const { shop, result } = await loadRestock(merchantId);
  const suppliers = groupBySupplier(result.lines).map((g) => ({
    supplierId: g.supplierId,
    name: g.name,
    items: g.items.map((l) => ({
      itemId: l.itemId, name: l.name, unit: l.unit, currentStock: l.currentStock, dailyAvg: l.dailyAvg, boost: l.boost,
      suggestedQty: l.suggestedQty, packSize: l.packSize, unitCost: l.unitCost, lineTotal: l.lineTotal, reason: l.reason,
    })),
    subtotal: g.subtotal,
  }));
  return {
    festival: result.festival ? { ...result.festival, name: festivalDisplayName(result.festival.name) } : null,
    suppliers,
    deadStock: result.deadStock,
    total: round(suppliers.reduce((s, g) => s + g.subtotal, 0), 2),
    cashAvailable: shop.cashAvailable,
  };
}

// ---------- proposals ----------

export type OrderItem = {
  item_id: string; name: string; qty: number; unit: string; pack_size: number; unit_cost: number; cost: number;
  kind: "festival" | "regular" | "manual"; reason?: string;
};

type SupplierOrder = { supplier: SupplierRow; items: OrderItem[]; festival: EngineResult["festival"]; orderBy: string };

function buildPayload(ctx: RestockContext, order: SupplierOrder) {
  const total = round(order.items.reduce((s, i) => s + i.cost, 0), 2);
  const deliverBy = addDays(order.orderBy, order.supplier.lead_days);
  const lines = order.items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit }));
  const preview = renderOrder(fixedOrderTemplate({ shopName: ctx.shop.shopName, supplierName: order.supplier.name }), lines, deliverBy, total);
  const festival = order.festival && order.items.some((i) => i.kind === "festival")
    ? { name: order.festival.name, date: order.festival.date, daysLeft: order.festival.daysLeft }
    : null;
  return {
    payload: {
      supplier: order.supplier.name, items: order.items, total, estimated_cost: total, festival, orderBy: order.orderBy,
      deliver_by: deliverBy, message: preview, preview_message: preview,
    },
    reason: proposalReason(festival, order.items.length, total),
    // more urgent (order-by sooner) and bigger orders first
    priority: Math.round(total / (1 + Math.max(0, diffDays(ctx.today, order.orderBy)))),
  };
}

async function activeOrderFor(
  merchantId: string,
  supplierId: string,
  isFestive: boolean,
): Promise<{ id: string; status: string; payload: Record<string, unknown> } | undefined> {
  const [row] = await getDb()<{ id: string; status: string; payload: Record<string, unknown> }[]>`
    select id, status, payload from proposals
    where merchant_id = ${merchantId} and type = 'restock_order' and supplier_id = ${supplierId}
      and status in ('pending', 'approved', 'sent')
      ${
        isFestive
          ? getDb()`and (payload ? 'festival' and jsonb_typeof(payload->'festival') <> 'null')`
          : getDb()`and not (payload ? 'festival' and jsonb_typeof(payload->'festival') <> 'null')`
      }
    order by created_at desc limit 1`;
  return row;
}

async function upsertOrder(ctx: RestockContext, merchantId: string, order: SupplierOrder, actor: "agent" | "merchant", merge: boolean) {
  const isFestive = Boolean(order.festival && order.items.some((i) => i.kind === "festival"));
  const existing = await activeOrderFor(merchantId, order.supplier.id, isFestive);
  if (existing && existing.status !== "pending") {
    return { id: existing.id, created: false, updated: false };
  }
  if (existing && merge) {
    // keep lines the merchant added that this run does not compute; ours replace the rest
    const ours = new Set(order.items.map((i) => i.item_id));
    const kept = ((existing.payload.items ?? []) as OrderItem[]).filter((i) => !ours.has(i.item_id));
    order = { ...order, items: [...order.items, ...kept] };
  }
  const built = buildPayload(ctx, order);
  const view = existing
    ? await updatePendingProposal(merchantId, existing.id, { type: "restock_order", ...built, actor })
    : await createProposal({ merchantId, type: "restock_order", supplierId: order.supplier.id, ...built, createdBy: actor });
  emitToMerchant(merchantId, "proposal:updated", { proposalId: view.id, status: view.status, type: "restock_order" });
  return { id: view.id, created: !existing, updated: Boolean(existing) };
}

const toOrderItem = (l: RestockLine): OrderItem => ({
  item_id: l.itemId, name: l.name, qty: l.suggestedQty, unit: l.unit, pack_size: l.packSize, unit_cost: l.unitCost,
  cost: l.lineTotal, kind: l.kind, reason: l.reason,
});

const isPackMultiple = (qty: number, pack: number) => Math.abs(qty / pack - Math.round(qty / pack)) < 1e-9;

/** POST /restock/propose: the merchant's edited list → one pending restock_order per supplier. */
export async function proposeRestock(merchant: MerchantContext, input: Array<{ itemId: string; qty: number }>): Promise<RestockProposeResponse> {
  const ids = input.map((i) => i.itemId);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) throw badRequest("DUPLICATE_ITEM", "Each item may appear only once", { itemIds: [...new Set(dupes)] });

  const ctx = await loadRestock(merchant.id);
  const byId = new Map(ctx.items.map((i) => [i.itemId, i]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length) throw badRequest("UNKNOWN_ITEM", "Item not found in this shop", { itemIds: unknown });
  const noSupplier = input.filter((i) => !byId.get(i.itemId)!.supplierId).map((i) => byId.get(i.itemId)!.name);
  if (noSupplier.length) throw badRequest("NO_SUPPLIER", `No supplier for ${noSupplier.join(", ")}`, { items: noSupplier });

  const badQty = input.filter((i) => !(i.qty > 0) || !isPackMultiple(i.qty, byId.get(i.itemId)!.packSize));
  if (badQty.length) {
    const msgs = badQty.map((i) => {
      const it = byId.get(i.itemId)!;
      const down = Math.floor(i.qty / it.packSize) * it.packSize;
      const up = Math.ceil(i.qty / it.packSize) * it.packSize;
      return `${it.name}: ${i.qty} is not a multiple of the pack size ${it.packSize} (use ${down > 0 ? `${down} or ` : ""}${up})`;
    });
    throw badRequest("INVALID_QTY", msgs.join("; "), {
      items: badQty.map((i) => ({ itemId: i.itemId, qty: i.qty, packSize: byId.get(i.itemId)!.packSize })),
    });
  }

  const lineById = new Map(ctx.result.lines.map((l) => [l.itemId, l]));
  const bySupplier = new Map<string, OrderItem[]>();
  for (const { itemId, qty } of input) {
    const it = byId.get(itemId)!;
    const line = lineById.get(itemId);
    const item: OrderItem = {
      item_id: itemId, name: it.name, qty, unit: it.unit, pack_size: it.packSize, unit_cost: it.unitCost,
      cost: round(qty * it.unitCost, 2), kind: line?.kind ?? "manual", ...(line ? { reason: line.reason } : {}),
    };
    bySupplier.set(it.supplierId!, [...(bySupplier.get(it.supplierId!) ?? []), item]);
  }

  const proposalIds: string[] = [];
  for (const [supplierId, items] of bySupplier) {
    const supplier = ctx.suppliers.get(supplierId)!;
    const known = items.map((i) => lineById.get(i.item_id)?.orderBy).filter((d): d is string => Boolean(d));
    const orderBy = known.length ? known.reduce((a, b) => (b < a ? b : a)) : ctx.today;
    const { id } = await upsertOrder(ctx, merchant.id, { supplier, items, festival: ctx.result.festival, orderBy }, "merchant", false);
    proposalIds.push(id);
  }
  return { proposalIds };
}

export type ManualOrderInput = {
  vendorId: string;
  qty: number;
  /** An existing item, or `newItem` for one the shop doesn't stock yet (created with stock 0). */
  itemId?: string;
  newItem?: { name: string; unit?: string; category?: string };
};
export type ManualOrderResult = {
  proposalId: string;
  status: string;
  supplierName: string;
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
  createdItem: boolean;
  /** true = added to the supplier's pending order (other lines go in the same WhatsApp). */
  merged: boolean;
  messagePreview: string;
};

/**
 * Voice "isko Chitte Traders se mangwa do" / an order button: order ONE item from ONE vendor and
 * approve it right away (the merchant's confirmation is the approval) → the restock_order executor
 * queues the WhatsApp to the trader + stock.on_order_qty += qty (undo within 10 min).
 * A new item is created first; an item with another default vendor is switched to this vendor.
 * The line joins the vendor's PENDING regular order if there is one; an open SENT order does not
 * block a new order.
 */
export async function orderFromSupplier(merchant: MerchantContext, input: ManualOrderInput): Promise<ManualOrderResult> {
  if (!(input.qty > 0)) throw badRequest("INVALID_QTY", "qty must be positive");
  let itemId = input.itemId;
  let createdItem = false;
  if (!itemId) {
    if (!input.newItem?.name?.trim()) throw badRequest("ITEM_REQUIRED", "Send itemId or newItem.name");
    const created = await createInventoryItem(merchant.id, {
      name: input.newItem.name.trim(), category: input.newItem.category?.trim() || "general",
      unit: input.newItem.unit?.trim() || "pc", packSize: 1, vendorId: input.vendorId, stock: 0,
    });
    itemId = created.id;
    createdItem = true;
  } else {
    const inv = await getInventory(merchant.id);
    const current = inv.items.find((i) => i.id === itemId);
    if (!current) throw badRequest("UNKNOWN_ITEM", "Item not found in this shop", { itemIds: [itemId] });
    if (current.vendorId !== input.vendorId) await updateInventoryItem(merchant.id, itemId, { vendorId: input.vendorId });
  }

  const ctx = await loadRestock(merchant.id);
  const it = ctx.items.find((i) => i.itemId === itemId);
  const supplier = ctx.suppliers.get(input.vendorId);
  if (!it) throw badRequest("UNKNOWN_ITEM", "Item not found in this shop", { itemIds: [itemId] });
  if (!supplier) throw badRequest("UNKNOWN_VENDOR", "Vendor not found in this shop");
  const qty = Math.ceil(input.qty / it.packSize - 1e-9) * it.packSize; // whole packs
  const line: OrderItem = {
    item_id: it.itemId, name: it.name, qty, unit: it.unit, pack_size: it.packSize, unit_cost: it.unitCost,
    cost: round(qty * it.unitCost, 2), kind: "manual", reason: "merchant order",
  };

  const existing = await activeOrderFor(merchant.id, supplier.id, false);
  let proposalId: string;
  let merged = false;
  if (existing?.status === "pending") {
    const others = ((existing.payload.items ?? []) as OrderItem[]).filter((i) => i.item_id !== line.item_id);
    const built = buildPayload(ctx, { supplier, items: [...others, line], festival: null, orderBy: ctx.today });
    proposalId = (await updatePendingProposal(merchant.id, existing.id, { type: "restock_order", ...built, actor: "merchant" })).id;
    merged = others.length > 0;
  } else {
    const built = buildPayload(ctx, { supplier, items: [line], festival: null, orderBy: ctx.today });
    proposalId = (await createProposal({
      merchantId: merchant.id, type: "restock_order", supplierId: supplier.id, ...built, createdBy: "merchant", allowResend: true,
    })).id;
  }
  const { proposal } = await approveProposal(merchant, proposalId);
  return {
    proposalId, status: proposal.status, supplierName: supplier.name, itemId: it.itemId, itemName: it.name,
    qty, unit: it.unit, createdItem, merged, messagePreview: proposal.preview.message ?? "",
  };
}

/** Days before the festival's order-by date when restockScan starts proposing the festival order. */
export const FESTIVAL_ORDER_LEAD_DAYS = 3;

/**
 * restockScan:
 *  - stock_order: regular low stock → one pending/sent restock_order per vendor (payload.festival = null)
 *  - festive_restock: festival engine lines → one pending/sent restock_order per vendor (payload.festival set)
 */
export async function scanRestock(merchant: MerchantContext) {
  const ctx = await loadRestock(merchant.id);
  const { festival, lines } = ctx.result;
  const festivalDue = Boolean(festival && diffDays(ctx.today, festival.orderBy) <= FESTIVAL_ORDER_LEAD_DAYS);
  const regularLines = lines.filter((l) => l.kind === "regular");
  const festivalLines = lines.filter((l) => l.kind === "festival");

  const created: string[] = [];
  const updated: string[] = [];

  for (const g of groupBySupplier(regularLines)) {
    const supplier = ctx.suppliers.get(g.supplierId)!;
    const r = await upsertOrder(ctx, merchant.id, { supplier, items: g.items.map(toOrderItem), festival: null, orderBy: g.orderBy }, "agent", true);
    if (r.created) created.push(r.id);
    else if (r.updated) updated.push(r.id);
  }

  if (festival && festivalLines.length) {
    for (const g of groupBySupplier(festivalLines)) {
      const supplier = ctx.suppliers.get(g.supplierId)!;
      const r = await upsertOrder(ctx, merchant.id, { supplier, items: g.items.map(toOrderItem), festival, orderBy: g.orderBy }, "agent", true);
      if (r.created) created.push(r.id);
      else if (r.updated) updated.push(r.id);
    }
  }

  return {
    festival: festival ? { name: festival.name, orderBy: festival.orderBy, due: festivalDue } : null,
    lowStock: regularLines.map((l) => l.name),
    created, updated,
  };
}
