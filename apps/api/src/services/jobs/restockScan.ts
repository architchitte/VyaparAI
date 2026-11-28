/**
 * Daily 09:00 IST: the next festival's order-by date is within 3 days, or a staple is in regular low
 * stock → ONE pending restock_order per supplier (an existing pending one is updated, never duplicated).
 */
import type { MerchantContext } from "../../lib/merchant";
import { scanRestock } from "../restock";

export async function restockScan(merchant: MerchantContext) {
  const r = await scanRestock(merchant);
  return { job: "restockScan", created: r.created.length, updated: r.updated.length, proposalIds: [...r.created, ...r.updated], festival: r.festival, lowStock: r.lowStock };
}
