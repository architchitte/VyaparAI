import type { Executor } from "./types";

/**
 * Restock order to a supplier (festival-aware restock).
 * STUB — a later task sends the order to the supplier and updates stock.on_order_qty.
 * Do not import this file outside services/executors (see index.ts).
 */
export const restockOrderExecutor: Executor = {
  async execute(proposal) {
    const items = Array.isArray(proposal.payload.items) ? proposal.payload.items.length : 0;
    return { status: "done", details: { stub: true, channel: "whatsapp", supplier_id: proposal.supplierId, items } };
  },
  async undo() {
    return { details: { stub: true, cancelled: "supplier_order" } };
  },
};
