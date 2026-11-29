/**
 * POST /restock/:proposalId/received — the supplier delivered a SENT restock order:
 * receives each item (updating stock, weighted avg cost, last_cost, stock_purchases, price_history,
 * optional newSellPrice), reduces on_order_qty, marks proposal "done", emits events & RAG reindex.
 * The merchant's own tap (no AI involved), so it is not an executor.
 */
import { logAudit } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { emitToMerchant } from "../../lib/realtime";
import { receiveStockInTx, type StockPurchaseView } from "../inventory";
import type { ReceivePricingPreview } from "../pricing";
import { getProposal, type ProposalView } from "../proposals";
import { scheduleRagReindex } from "../rag/indexer";

type Line = { item_id: string; name: string; qty: number; unit_cost?: number };

export type ReceivedLineInput = {
  itemId: string;
  qty?: number;
  unitCost?: number;
  newSellPrice?: number;
};

export async function markReceived(
  merchantId: string,
  proposalId: string,
  overrides?: ReceivedLineInput[],
): Promise<{
  proposal: ProposalView;
  stock: Array<{ itemId: string; name: string; currentQty: number; onOrderQty: number }>;
  purchases: Array<{ purchase: StockPurchaseView; pricing: ReceivePricingPreview }>;
}> {
  const overrideById = new Map((overrides ?? []).map((o) => [o.itemId, o]));

  const { out, purchases, itemIds } = await getDb().begin(async (tx) => {
    const [p] = await tx<{ type: string; status: string; supplier_id: string | null; payload: { items?: Line[] } }[]>`
      select type, status, supplier_id, payload from proposals where merchant_id = ${merchantId} and id = ${proposalId} for update`;
    if (!p) throw notFound("Proposal");
    if (p.type !== "restock_order") throw badRequest("NOT_RESTOCK", "Only restock orders can be marked received");
    if (p.status === "done") throw conflict("ALREADY_RECEIVED", "Ye order pehle hi received hai");
    if (p.status !== "sent") throw conflict("NOT_SENT", `Only a sent order can be received (status is ${p.status})`);

    const stockOut: Array<{ itemId: string; name: string; currentQty: number; onOrderQty: number }> = [];
    const purchaseList: Array<{ purchase: StockPurchaseView; pricing: ReceivePricingPreview }> = [];
    const touchedIds: string[] = [];
    const receivedItems: Array<{ item_id: string; qty: number; unit_cost?: number; new_sell_price?: number }> = [];

    for (const l of p.payload.items ?? []) {
      const ov = overrideById.get(l.item_id);
      const qty = ov?.qty !== undefined ? ov.qty : Number(l.qty);
      if (!(qty > 0)) continue;
      const unitCost = ov?.unitCost !== undefined ? ov.unitCost : l.unit_cost;

      const res = await receiveStockInTx(
        tx,
        merchantId,
        {
          itemId: l.item_id,
          qty,
          ...(unitCost !== undefined ? { unitCost } : {}),
          ...(p.supplier_id ? { vendorId: p.supplier_id } : {}),
          ...(ov?.newSellPrice !== undefined ? { newSellPrice: ov.newSellPrice } : {}),
        },
        {
          source: "restock_received",
          proposalId,
          reduceOnOrderQty: Number(l.qty),
          defaultZeroIfNoCost: true,
        },
      );

      stockOut.push({
        itemId: l.item_id,
        name: l.name,
        currentQty: res.newQty,
        onOrderQty: res.newOnOrderQty,
      });
      purchaseList.push({ purchase: res.purchase, pricing: res.pricing });
      touchedIds.push(l.item_id);
      receivedItems.push({
        item_id: l.item_id,
        qty,
        unit_cost: res.purchase.unitCost,
        ...(ov?.newSellPrice !== undefined ? { new_sell_price: ov.newSellPrice } : {}),
      });
    }

    const received = { at: new Date().toISOString(), items: receivedItems };
    await tx`
      update proposals set status = 'done', payload = payload || ${tx.json({ received } as never)}
      where merchant_id = ${merchantId} and id = ${proposalId}`;
    await logAudit(merchantId, "merchant", "restock_received", "proposal", proposalId, { items: received.items }, tx);
    return { out: stockOut, purchases: purchaseList, itemIds: touchedIds };
  });

  const proposal = await getProposal(merchantId, proposalId);
  emitToMerchant(merchantId, "proposal:updated", { proposalId, status: "done", type: "restock_order" });
  emitToMerchant(merchantId, "stock:updated", { proposalId, items: out });
  if (itemIds.length) {
    emitToMerchant(merchantId, "inventory:updated", { action: "restock_received", proposalId, itemIds });
    scheduleRagReindex(merchantId, { itemIds });
  }
  return { proposal, stock: out, purchases };
}
