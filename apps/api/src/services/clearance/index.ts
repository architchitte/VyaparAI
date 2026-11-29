/**
 * Clearance offers (aged-stock discounts).
 *  - Batches: every stock-up is a stock_batches row (trigger on stock_purchases, migration 015).
 *    What is still on the shelf is FIFO from the live stock (engine.ts); stock from before batch
 *    tracking is an "opening" batch dated at the item's last sale (conservative: never older than known).
 *  - Offer: engine.ts picks the discount by age, never below cost + 2%, never above MRP.
 *  - Who gets it: opted-in customers with a phone who bought this item (else this category) in the
 *    last 180 days, not contacted in the last 2 days. Max CLEARANCE_MAX_RECIPIENTS.
 *  - Safety: this file only PROPOSES (createProposal, pending). The clearance_offer executor queues the
 *    WhatsApp messages after the merchant approves; undo cancels them during the grace period.
 */
import { getDb } from "../../lib/db";
import type { MerchantContext } from "../../lib/merchant";
import { getInventory, type InventoryItemView } from "../inventory";
import { rupees } from "../messages";
import { createProposal, updatePendingProposal, type ProposalView } from "../proposals";
import { allocateFifo, clearanceOffer, CLEARANCE_RULES, type BatchIn, type BatchOnShelf, type ClearanceOffer } from "./engine";
import { CLEARANCE_VALID_DAYS, clearanceMessage } from "./message";

export const CLEARANCE_MAX_RECIPIENTS = 5;
const BUYER_LOOKBACK_DAYS = 180;
const RECONTACT_DAYS = 2;
/** After an offer for an item was sent, don't suggest that item again for this many days. */
const RESUGGEST_DAYS = 7;

export type ShelfBatchView = {
  batchCode: string;
  opening: boolean;
  receivedAt: string;
  ageDays: number;
  qty: number;
  remaining: number;
  unitCost: number;
  valueAtCost: number;
};

export type ItemShelf = { item: InventoryItemView; batches: BatchOnShelf[] };

/** why: "bought_item" | "bought_category" | "regular" (shown on the card). */
type Recipient = { customer_id: string; name: string; language: string; why: string };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const shortCode = (name: string) => name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() || "ITEM";

/** Batches on the shelf for every item with stock (oldest first). */
export async function loadShelves(merchantId: string, now = new Date()): Promise<ItemShelf[]> {
  const db = getDb();
  const [inv, batchRows, lastSales, created] = await Promise.all([
    getInventory(merchantId),
    db<{ id: string; item_id: string; batch_code: string; qty: number; unit_cost: number; received_at: Date }[]>`
      select id, item_id, batch_code, qty, unit_cost, received_at from stock_batches
      where merchant_id = ${merchantId} and not undone`,
    db<{ item_id: string; last_sale: Date }[]>`
      select item_id, max(sold_at) as last_sale from item_sales where merchant_id = ${merchantId} group by item_id`,
    db<{ id: string; created_at: Date }[]>`select id, created_at from items where merchant_id = ${merchantId}`,
  ]);
  const byItem = new Map<string, BatchIn[]>();
  for (const r of batchRows) {
    const list = byItem.get(r.item_id) ?? [];
    list.push({ id: r.id, batchCode: r.batch_code, qty: Number(r.qty), unitCost: Number(r.unit_cost), receivedAt: r.received_at });
    byItem.set(r.item_id, list);
  }
  const lastSale = new Map(lastSales.map((r) => [r.item_id, r.last_sale]));
  const createdAt = new Map(created.map((r) => [r.id, r.created_at]));

  return inv.items
    .filter((item) => item.stock > 0)
    .map((item) => {
      const openingAt = lastSale.get(item.id) ?? createdAt.get(item.id) ?? now;
      const batches = allocateFifo(item.stock, byItem.get(item.id) ?? [], now, {
        receivedAt: openingAt,
        unitCost: item.avgCost ?? item.costPrice ?? 0,
        batchCode: `OPEN-${shortCode(item.name)}`,
      });
      return { item, batches };
    });
}

const batchView = (b: BatchOnShelf): ShelfBatchView => ({
  batchCode: b.batchCode,
  opening: b.opening,
  receivedAt: b.receivedAt.toISOString(),
  ageDays: b.ageDays,
  qty: b.qty,
  remaining: b.remaining,
  unitCost: b.unitCost,
  valueAtCost: round2(b.remaining * b.unitCost),
});

/** GET /inventory/batches: what is on the shelf, by batch, with its age and cost. */
export async function getBatches(merchantId: string, itemId?: string) {
  const shelves = (await loadShelves(merchantId)).filter((s) => !itemId || s.item.id === itemId);
  return {
    items: shelves.map(({ item, batches }) => ({
      itemId: item.id,
      name: item.name,
      unit: item.unit,
      stock: item.stock,
      sellPrice: item.sellPrice,
      oldestAgeDays: batches.length ? Math.max(...batches.map((b) => b.ageDays)) : 0,
      valueAtCost: round2(batches.reduce((s, b) => s + b.remaining * b.unitCost, 0)),
      batches: batches.map(batchView),
    })),
  };
}

/**
 * Who gets the offer: buyers of this item (then its category) first; most cash sales are anonymous,
 * so the rest are the shop's most regular customers (visits in the last 60 days).
 */
async function targetCustomers(merchantId: string, item: InventoryItemView, limit = CLEARANCE_MAX_RECIPIENTS): Promise<Recipient[]> {
  const buyers = await itemBuyers(merchantId, item, limit);
  if (buyers.length >= limit) return buyers;
  const regulars = await getDb()<Recipient[]>`
    select c.id as customer_id, c.name, c.language, 'regular' as why
    from customers c
    join transactions t on t.customer_id = c.id and t.merchant_id = c.merchant_id
    where c.merchant_id = ${merchantId}
      and c.opted_in and c.phone is not null and not c.is_staff and not c.archived
      and (c.last_contacted_at is null or c.last_contacted_at < now() - make_interval(days => ${RECONTACT_DAYS}))
      and t.status = 'SUCCESS' and not t.undone and t.paid_at > now() - interval '60 days'
      ${buyers.length ? getDb()`and c.id <> all(${buyers.map((b) => b.customer_id)}::uuid[])` : getDb()``}
    group by c.id, c.name, c.language
    order by count(*) desc, max(t.paid_at) desc
    limit ${limit - buyers.length}`;
  return [...buyers, ...regulars];
}

async function itemBuyers(merchantId: string, item: InventoryItemView, limit: number): Promise<Recipient[]> {
  return getDb()<Recipient[]>`
    with buyers as (
      select t.customer_id, max(s.sold_at) as last_bought, bool_or(s.item_id = ${item.id}) as same_item
      from item_sales s
      join transactions t on t.id = s.transaction_id and t.merchant_id = s.merchant_id
      join items i on i.id = s.item_id and i.merchant_id = s.merchant_id
      where s.merchant_id = ${merchantId}
        and t.customer_id is not null
        and s.sold_at > now() - make_interval(days => ${BUYER_LOOKBACK_DAYS})
        and (s.item_id = ${item.id} or i.category = ${item.category})
      group by t.customer_id
    )
    select c.id as customer_id, c.name, c.language, case when b.same_item then 'bought_item' else 'bought_category' end as why
    from buyers b
    join customers c on c.id = b.customer_id and c.merchant_id = ${merchantId}
    where c.opted_in and c.phone is not null and not c.is_staff and not c.archived
      and (c.last_contacted_at is null or c.last_contacted_at < now() - make_interval(days => ${RECONTACT_DAYS}))
    order by b.same_item desc, b.last_bought desc
    limit ${limit}`;
}

export type ClearanceCandidate = {
  itemId: string;
  name: string;
  unit: string;
  stock: number;
  offer: Omit<ClearanceOffer, "agedBatches"> & { agedBatches: ShelfBatchView[] };
  recipients: number;
  pendingProposalId: string | null;
};

/** Items with aged stock and the offer the engine would make (read-only). */
export async function getClearance(merchantId: string): Promise<{ rules: typeof CLEARANCE_RULES; candidates: ClearanceCandidate[] }> {
  const [shelves, pending] = await Promise.all([loadShelves(merchantId), openOffers(merchantId)]);
  const candidates: ClearanceCandidate[] = [];
  for (const { item, batches } of shelves) {
    const d = clearanceOffer({ sellPrice: item.sellPrice, mrp: item.mrp, priceRoundTo: item.priceRoundTo, dailyAvg: item.dailyAvg, batches });
    if (!d.ok) continue;
    const recipients = await targetCustomers(merchantId, item);
    candidates.push({
      itemId: item.id,
      name: item.name,
      unit: item.unit,
      stock: item.stock,
      offer: { ...d.offer, agedBatches: d.offer.agedBatches.map(batchView) },
      recipients: recipients.length,
      pendingProposalId: pending.get(item.id)?.status === "pending" ? pending.get(item.id)!.id : null,
    });
  }
  candidates.sort((a, b) => b.offer.stockValueAtCost - a.offer.stockValueAtCost);
  return { rules: CLEARANCE_RULES, candidates };
}

/** Clearance proposals per item that block a new one: pending / approved, or sent recently. */
async function openOffers(merchantId: string): Promise<Map<string, { id: string; status: string }>> {
  const rows = await getDb()<{ id: string; item_id: string; status: string }[]>`
    select distinct on (payload->>'item_id') id, payload->>'item_id' as item_id, status from proposals
    where merchant_id = ${merchantId} and type = 'clearance_offer'
      and (status in ('pending', 'approved')
           or (status in ('sent', 'done') and coalesce(executed_at, created_at) > now() - make_interval(days => ${RESUGGEST_DAYS})))
    order by payload->>'item_id', created_at desc`;
  return new Map(rows.map((r) => [r.item_id, { id: r.id, status: r.status }]));
}

function buildPayload(merchant: MerchantContext, item: InventoryItemView, offer: ClearanceOffer, recipients: Recipient[]) {
  const facts = {
    shopName: merchant.shopName,
    itemName: item.name,
    sellPrice: offer.sellPrice,
    offerPrice: offer.offerPrice,
    discountPct: offer.discountPct,
    validDays: CLEARANCE_VALID_DAYS,
  };
  const message = clearanceMessage({ ...facts, customerName: null }, recipients[0]?.language ?? "hi");
  return {
    item_id: item.id,
    name: item.name,
    unit: item.unit,
    sell_price: offer.sellPrice,
    offer_price: offer.offerPrice,
    discount_pct: offer.discountPct,
    min_price: offer.minPrice,
    unit_cost: offer.unitCost,
    aged_qty: offer.agedQty,
    oldest_age_days: offer.oldestAgeDays,
    stock_value_at_cost: offer.stockValueAtCost,
    recover_at_offer: offer.recoverAtOffer,
    margin_per_unit_at_offer: offer.marginPerUnitAtOffer,
    batches: offer.agedBatches.map(batchView),
    valid_days: CLEARANCE_VALID_DAYS,
    recipients,
    message,
    /** The untouched generic preview: if the merchant edits `message`, the edited text is sent as is. */
    generated_message: message,
    reasonEn: `${offer.agedQty} ${item.unit} on the shelf for ${offer.oldestAgeDays} days (${rupees(offer.stockValueAtCost)} at cost)`,
  };
}

/**
 * Propose a clearance offer for every aged item (or only `itemIds`). An existing PENDING one is
 * refreshed (new prices / customers); items with an approved / recently sent offer are skipped.
 */
export async function proposeClearance(
  merchant: MerchantContext,
  opts: { itemIds?: string[]; createdBy: "agent" | "merchant" },
): Promise<{ created: ProposalView[]; updated: ProposalView[]; skipped: Array<{ itemId: string; name: string; reason: string }> }> {
  const [shelves, open] = await Promise.all([loadShelves(merchant.id), openOffers(merchant.id)]);
  const wanted = opts.itemIds ? new Set(opts.itemIds) : null;
  const created: ProposalView[] = [];
  const updated: ProposalView[] = [];
  const skipped: Array<{ itemId: string; name: string; reason: string }> = [];

  for (const { item, batches } of shelves) {
    if (wanted && !wanted.has(item.id)) continue;
    const d = clearanceOffer({ sellPrice: item.sellPrice, mrp: item.mrp, priceRoundTo: item.priceRoundTo, dailyAvg: item.dailyAvg, batches });
    if (!d.ok) {
      if (wanted) skipped.push({ itemId: item.id, name: item.name, reason: d.reason });
      continue;
    }
    const existing = open.get(item.id);
    if (existing && existing.status !== "pending") {
      skipped.push({ itemId: item.id, name: item.name, reason: `offer already ${existing.status}` });
      continue;
    }
    const recipients = await targetCustomers(merchant.id, item);
    if (!recipients.length) {
      skipped.push({ itemId: item.id, name: item.name, reason: "no opted-in customer bought this item or category recently" });
      continue;
    }
    const payload = buildPayload(merchant, item, d.offer, recipients);
    const reason = `${item.name}: ${d.offer.agedQty} ${item.unit} ${d.offer.oldestAgeDays} din se shelf par, ${rupees(d.offer.stockValueAtCost)} ka maal atka hai`;
    const priority = d.offer.stockValueAtCost;
    if (existing) {
      if (opts.createdBy === "agent") {
        skipped.push({ itemId: item.id, name: item.name, reason: "already pending" });
        continue;
      }
      updated.push(await updatePendingProposal(merchant.id, existing.id, { type: "clearance_offer", payload, reason, priority, actor: "merchant" }));
      continue;
    }
    created.push(await createProposal({ merchantId: merchant.id, type: "clearance_offer", payload, reason, priority, createdBy: opts.createdBy }));
  }
  return { created, updated, skipped };
}
