/**
 * POST /restock/:proposalId/received — the supplier delivered a SENT restock order:
 * stock.current_qty += qty, on_order_qty −= qty, proposal "done", audit, socket events.
 * The merchant's own tap (no AI involved), so it is not an executor.
 */
import { logAudit } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { emitToMerchant } from "../../lib/realtime";
import { getProposal, type ProposalView } from "../proposals";

type Line = { item_id: string; name: string; qty: number };

export async function markReceived(merchantId: string, proposalId: string): Promise<{ proposal: ProposalView; stock: Array<{ itemId: string; name: string; currentQty: number; onOrderQty: number }> }> {
  const stock = await getDb().begin(async (tx) => {
    const [p] = await tx<{ type: string; status: string; payload: { items?: Line[] } }[]>`
      select type, status, payload from proposals where merchant_id = ${merchantId} and id = ${proposalId} for update`;
    if (!p) throw notFound("Proposal");
    if (p.type !== "restock_order") throw badRequest("NOT_RESTOCK", "Only restock orders can be marked received");
    if (p.status === "done") throw conflict("ALREADY_RECEIVED", "Ye order pehle hi received hai");
    if (p.status !== "sent") throw conflict("NOT_SENT", `Only a sent order can be received (status is ${p.status})`);

    const out: Array<{ itemId: string; name: string; currentQty: number; onOrderQty: number }> = [];
    for (const l of p.payload.items ?? []) {
      const [row] = await tx<{ current_qty: number; on_order_qty: number }[]>`
        update stock
        set current_qty = current_qty + ${l.qty}, on_order_qty = greatest(0, on_order_qty - ${l.qty}), updated_at = now()
        where merchant_id = ${merchantId} and item_id = ${l.item_id}
        returning current_qty, on_order_qty`;
      if (row) out.push({ itemId: l.item_id, name: l.name, currentQty: Number(row.current_qty), onOrderQty: Number(row.on_order_qty) });
    }
    const received = { at: new Date().toISOString(), items: (p.payload.items ?? []).map((l) => ({ item_id: l.item_id, qty: l.qty })) };
    await tx`
      update proposals set status = 'done', payload = payload || ${tx.json({ received } as never)}
      where merchant_id = ${merchantId} and id = ${proposalId}`;
    await logAudit(merchantId, "merchant", "restock_received", "proposal", proposalId, { items: received.items }, tx);
    return out;
  });

  const proposal = await getProposal(merchantId, proposalId);
  emitToMerchant(merchantId, "proposal:updated", { proposalId, status: "done", type: "restock_order" });
  emitToMerchant(merchantId, "stock:updated", { proposalId, items: stock });
  return { proposal, stock };
}
