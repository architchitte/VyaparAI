/** Payload shapes per proposal type, merchant edits, and card titles. */
import { z } from "zod";
import { badRequest } from "../lib/errors";
import type { ProposalType } from "./executors/types";
import { renderMessage, rupees, type MessageLanguage, type MessageValues } from "./messages";

const restockItem = z.looseObject({
  item_id: z.uuid(),
  name: z.string().min(1),
  qty: z.number().positive(),
  unit: z.string().optional(),
  /** Line total in ₹ (qty × cost price). */
  cost: z.number().nonnegative().optional(),
});

export const PAYLOAD_SCHEMAS = {
  udhaar_reminder: z.looseObject({
    amount: z.number().positive(),
    message: z.string().min(1),
    link_url: z.string().optional(),
  }),
  winback_offer: z.looseObject({
    offer_amount: z.number().positive(),
    message: z.string().min(1),
  }),
  restock_order: z.looseObject({
    items: z.array(restockItem).min(1),
    supplier: z.string().optional(),
    estimated_cost: z.number().nonnegative().optional(),
    message: z.string().optional(),
  }),
  loan_nudge: z.looseObject({
    message: z.string().min(1),
    score: z.number().optional(),
  }),
  payment_followup: z.looseObject({
    amount: z.number().positive(),
    message: z.string().min(1),
    customerName: z.string().nullable().optional(),
    phone: z.string().nullable().optional(),
    link_url: z.string().optional(),
    link_id: z.string().optional(),
    transaction_id: z.string().optional(),
    source: z.enum(["unpaid_link", "failed_txn", "payment_check"]).optional(),
    channel: z.string().optional(),
  }),
  clearance_offer: z.looseObject({
    item_id: z.uuid(),
    name: z.string().min(1),
    sell_price: z.number().positive(),
    offer_price: z.number().positive(),
    min_price: z.number().nonnegative(),
    recipients: z.array(z.looseObject({ customer_id: z.uuid(), name: z.string() })).min(1),
    message: z.string().min(1),
  }),
} satisfies Record<ProposalType, z.ZodType>;

export function parsePayload(type: ProposalType, payload: unknown): Record<string, unknown> {
  const result = PAYLOAD_SCHEMAS[type].safeParse(payload);
  if (!result.success) {
    throw badRequest("INVALID_PAYLOAD", `Invalid ${type} payload: ${z.prettifyError(result.error)}`);
  }
  return result.data as Record<string, unknown>;
}

/** What the merchant may change before approving. Anything else is rejected. */
export const editsSchema = z.strictObject({
  message: z.string().trim().min(1).max(1000).optional(),
  offerAmount: z.number().positive().optional(),
  /** clearance_offer only: the discounted price (≥ cost + 2%, below the selling price). */
  offerPrice: z.number().positive().optional(),
  amount: z.number().positive().optional(),
  items: z.array(z.strictObject({ itemId: z.uuid(), qty: z.number().int().nonnegative() })).min(1).optional(),
});
export type ProposalEdits = z.infer<typeof editsSchema>;

/** Returns the payload with the merchant's edits applied (validated against the type's rules). */
export function applyEdits(
  type: ProposalType,
  payload: Record<string, unknown>,
  edits: ProposalEdits,
  maxOfferAmount: number,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...payload };

  if (edits.amount !== undefined) {
    if (type !== "udhaar_reminder" && type !== "payment_followup") {
      throw badRequest("EDIT_NOT_ALLOWED", "amount can only be edited on udhaar_reminder or payment_followup");
    }
    const oldAmount = Number(payload.amount);
    next.amount = edits.amount;
    next.custom_amount = edits.amount;
    if (edits.message === undefined) {
      if (typeof payload.template === "string") {
        const storedValues = (payload.values ?? {}) as MessageValues;
        const nextValues: MessageValues = { ...storedValues, amount: edits.amount };
        const lang = (payload.template_language as MessageLanguage | undefined) ?? "hi";
        next.values = nextValues;
        next.message = renderMessage(payload.template, nextValues, lang);
      } else if (typeof payload.message === "string" && Number.isFinite(oldAmount)) {
        next.message = payload.message.split(rupees(oldAmount)).join(rupees(edits.amount));
      }
    }
  }

  if (edits.offerAmount !== undefined) {
    if (type !== "winback_offer") throw badRequest("EDIT_NOT_ALLOWED", "offerAmount can only be edited on winback_offer");
    if (edits.offerAmount > maxOfferAmount) {
      throw badRequest("OFFER_TOO_HIGH", `Offer ₹${edits.offerAmount} is above your limit of ₹${maxOfferAmount}`);
    }
    const old = Number(payload.offer_amount);
    next.offer_amount = edits.offerAmount;
    // keep the preview consistent if the merchant didn't rewrite the message
    if (edits.message === undefined && typeof payload.message === "string") {
      next.message = payload.message.split(`₹${old}`).join(`₹${edits.offerAmount}`);
    }
  }

  if (edits.offerPrice !== undefined) {
    if (type !== "clearance_offer") throw badRequest("EDIT_NOT_ALLOWED", "offerPrice can only be edited on clearance_offer");
    const sell = Number(payload.sell_price);
    const min = Number(payload.min_price);
    if (edits.offerPrice < min) throw badRequest("OFFER_BELOW_COST", `Offer ${rupees(edits.offerPrice)} is below cost + margin (${rupees(min)})`);
    if (edits.offerPrice >= sell) throw badRequest("OFFER_NOT_DISCOUNT", `Offer must be below the selling price ${rupees(sell)}`);
    const oldPrice = Number(payload.offer_price);
    const pct = Math.round(((sell - edits.offerPrice) / sell) * 10000) / 100;
    const swap = (text: string) =>
      text.split(rupees(oldPrice)).join(rupees(edits.offerPrice!)).split(`(${Math.round(Number(payload.discount_pct))}%`).join(`(${Math.round(pct)}%`);
    next.offer_price = edits.offerPrice;
    next.discount_pct = pct;
    if (typeof payload.generated_message === "string") next.generated_message = swap(payload.generated_message);
    if (edits.message === undefined && typeof payload.message === "string") next.message = swap(payload.message);
  }

  if (edits.items !== undefined) {
    if (type !== "restock_order") throw badRequest("EDIT_NOT_ALLOWED", "items can only be edited on restock_order");
    const lines = PAYLOAD_SCHEMAS.restock_order.parse(payload).items;
    const qtyById = new Map(edits.items.map((i) => [i.itemId, i.qty]));
    for (const id of qtyById.keys()) {
      if (!lines.some((l) => l.item_id === id)) throw badRequest("UNKNOWN_ITEM", `Item ${id} is not in this order`);
    }
    // restock lines carry pack_size (P3): an edited qty must stay a whole number of packs
    const offPack = lines.filter((l) => {
      const qty = qtyById.get(l.item_id);
      const pack = Number(l.pack_size);
      return qty !== undefined && qty > 0 && pack > 0 && Math.abs(qty / pack - Math.round(qty / pack)) > 1e-9;
    });
    if (offPack.length) {
      throw badRequest("INVALID_QTY", offPack.map((l) => `${l.name}: ${qtyById.get(l.item_id)} is not a multiple of the pack size ${l.pack_size}`).join("; "));
    }
    const updated = lines
      .map((l) => {
        const qty = qtyById.get(l.item_id) ?? l.qty;
        const unitCost = typeof l.unit_cost === "number" ? l.unit_cost : l.cost !== undefined ? l.cost / l.qty : undefined;
        const cost = unitCost !== undefined ? Math.round(unitCost * qty * 100) / 100 : undefined;
        return { ...l, qty, ...(cost !== undefined ? { cost } : {}) };
      })
      .filter((l) => l.qty > 0);
    if (updated.length === 0) throw badRequest("EMPTY_ORDER", "An order needs at least one item; reject it instead");
    next.items = updated;
    if (updated.every((l) => l.cost !== undefined)) {
      const total = Math.round(updated.reduce((s, l) => s + (l.cost ?? 0), 0) * 100) / 100;
      next.estimated_cost = total;
      if ("total" in payload) next.total = total;
    }
  }

  if (edits.message !== undefined) next.message = edits.message;
  return parsePayload(type, next);
}

export const TYPE_LABELS: Record<ProposalType, string> = {
  udhaar_reminder: "उधार रिमाइंडर",
  winback_offer: "वापसी ऑफ़र",
  restock_order: "स्टॉक ऑर्डर",
  loan_nudge: "लोन सुझाव",
  payment_followup: "पेमेंट फॉलो-अप",
  clearance_offer: "पुराना स्टॉक ऑफ़र",
};

/** Short Hindi card title. */
export function proposalTitle(
  type: ProposalType,
  payload: Record<string, unknown>,
  names: { customer?: string | null; supplier?: string | null },
): string {
  const customer = names.customer ?? (typeof payload.customerName === "string" ? payload.customerName : null) ?? "ग्राहक";
  switch (type) {
    case "udhaar_reminder":
      return `${customer} को ₹${payload.amount ?? ""} की याद दिलाएँ`;
    case "payment_followup":
      return `${customer} से ₹${payload.amount ?? ""} का पेमेंट फॉलो-अप`;
    case "winback_offer":
      return `${customer} को ₹${payload.offer_amount ?? ""} का ऑफ़र भेजें`;
    case "restock_order":
      return `${names.supplier ?? (payload.supplier as string | undefined) ?? "सप्लायर"} को ऑर्डर भेजें`;
    case "loan_nudge":
      return "लोन के लिए आवेदन करें";
    case "clearance_offer": {
      const count = Array.isArray(payload.recipients) ? payload.recipients.length : 0;
      return `${payload.name ?? "स्टॉक"} ₹${payload.offer_price ?? ""} में — ${count} ग्राहकों को ऑफ़र भेजें`;
    }
  }
}
