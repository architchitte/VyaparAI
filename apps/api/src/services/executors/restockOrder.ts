/**
 * Restock order to a supplier (festival-aware restock): order message (the LLM words a template,
 * code fills the numbered item list and delivery date; fixed template on LLM error / MOCK_LLM, and the
 * merchant's own text if they edited it) → queued WhatsApp (sent after SEND_DELAY_SECONDS unless
 * undone; DEMO_PHONES allowlist applies) → stock.on_order_qty += qty → proposal "sent".
 * Undo: queued message cancelled, on_order_qty reverted. After POST /restock/:id/received the order
 * is "done" and can no longer be undone.
 * Do not import this file outside services/executors (see index.ts).
 */
import { logAudit } from "../../lib/audit";
import { resolveChannel } from "../../lib/channels";
import { getDb, type Queryable } from "../../lib/db";
import { conflict } from "../../lib/errors";
import { istDate } from "../../lib/time";
import { PAYLOAD_SCHEMAS } from "../proposalPayloads";
import { addDays } from "../restock/engine";
import { draftOrderTemplate, renderOrder } from "../restock/supplierMessage";
import type { Executor, ProposalRecord } from "./types";
import { undoMessaging } from "./undoMessaging";

const linesOf = (p: ProposalRecord) => PAYLOAD_SCHEMAS.restock_order.parse(p.payload).items;

async function changeOnOrder(p: ProposalRecord, db: Queryable, sign: 1 | -1) {
  const out: Array<{ item_id: string; qty: number; on_order_qty: number }> = [];
  for (const l of linesOf(p)) {
    const [row] = await db<{ on_order_qty: number }[]>`
      update stock set on_order_qty = greatest(0, on_order_qty + ${sign * l.qty}), updated_at = now()
      where merchant_id = ${p.merchantId} and item_id = ${l.item_id}
      returning on_order_qty`;
    out.push({ item_id: l.item_id, qty: l.qty, on_order_qty: Number(row?.on_order_qty ?? 0) });
  }
  return out;
}

export const restockOrderExecutor: Executor = {
  async execute(proposal) {
    const { handler } = resolveChannel(proposal.payload.channel);
    if (!proposal.supplierId) throw new Error("Restock order has no supplier");
    const db = getDb();
    const [[shop], [supplier]] = await Promise.all([
      db<{ shop_name: string }[]>`select shop_name from merchants where id = ${proposal.merchantId}`,
      db<{ name: string; phone: string | null; lead_days: number }[]>`
        select name, phone, lead_days from suppliers where merchant_id = ${proposal.merchantId} and id = ${proposal.supplierId}`,
    ]);
    if (!shop) throw new Error("Merchant not found");
    if (!supplier) throw new Error("Supplier not found");
    if (!supplier.phone) throw new Error(`${supplier.name} ka phone number nahi hai`);

    const lines = linesOf(proposal);
    const payload = proposal.payload;
    const deliverBy = typeof payload.deliver_by === "string" ? payload.deliver_by : addDays(istDate(), supplier.lead_days);
    const total = typeof payload.total === "number"
      ? payload.total
      : Math.round(lines.reduce((s, l) => s + (l.cost ?? Number((l as { unit_cost?: number }).unit_cost ?? 0) * l.qty), 0) * 100) / 100;
    const edited = typeof payload.message === "string" && payload.message.trim() !== "" && payload.message !== payload.preview_message;
    let body: string;
    let source: "merchant" | "llm" | "template";
    let llmError: string | undefined;
    if (edited) {
      body = String(payload.message);
      source = "merchant";
    } else {
      const drafted = await draftOrderTemplate({ shopName: shop.shop_name, supplierName: supplier.name });
      body = renderOrder(drafted.template, lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit })), deliverBy, total);
      source = drafted.source;
      llmError = drafted.llmError;
    }

    const { delivery, onOrder } = await db.begin(async (tx) => {
      const delivery = await handler.send({
        merchantId: proposal.merchantId, proposalId: proposal.id, customerId: null, supplierId: proposal.supplierId,
        toPhone: supplier.phone!, body, templateName: "restock_order", payload: proposal.payload,
      }, tx);
      const onOrder = await changeOnOrder(proposal, tx, 1);
      await logAudit(proposal.merchantId, "system", "stock_on_order", "proposal", proposal.id, { items: onOrder }, tx);
      return { delivery, onOrder };
    });

    return {
      status: delivery.status,
      details: {
        channel: delivery.channel,
        ...(delivery.messageId ? { message_id: delivery.messageId } : {}),
        ...(delivery.sendAt ? { send_at: delivery.sendAt } : {}),
        ...(delivery.details ?? {}),
        supplier: supplier.name,
        items: lines.length, total: payload.total ?? payload.estimated_cost ?? null, deliver_by: deliverBy,
        message: body, message_source: source, ...(llmError ? { llm_error: llmError } : {}), on_order: onOrder,
      },
      payloadPatch: { message: body, deliver_by: deliverBy },
    };
  },

  async undo(proposal, db) {
    if (proposal.status === "done" || proposal.payload.received) {
      throw conflict("ALREADY_RECEIVED", "Maal aa chuka hai, ab undo nahi ho sakta");
    }
    const messaging = await undoMessaging(proposal, db, { cancelLinks: false });
    const onOrder = await changeOnOrder(proposal, db, -1);
    await logAudit(proposal.merchantId, "merchant", "stock_on_order_reverted", "proposal", proposal.id, { items: onOrder }, db);
    return { details: { ...messaging.details, onOrderReverted: onOrder } };
  },
};
