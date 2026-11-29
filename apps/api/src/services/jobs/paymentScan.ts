/** Payment follow-up scan: unpaid links > 24h + FAILED transactions → payment_followup proposals. */
import type { MerchantContext } from "../../lib/merchant";
import { scanPayments } from "../paymentFollowup";

export async function paymentScan(merchant: MerchantContext) {
  const result = await scanPayments(merchant);
  return { job: "paymentScan", created: result.created.length, proposalIds: result.created, skipped: result.skipped };
}
