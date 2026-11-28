/** Daily 18:00 IST: lapsed regulars (SQL lapsed_regulars) → pending winback_offer proposals. */
import type { MerchantContext } from "../../lib/merchant";
import { proposeWinbacks } from "../regulars";

export async function regularsScan(merchant: MerchantContext) {
  const result = await proposeWinbacks(merchant, { createdBy: "agent" });
  return { job: "regularsScan", created: result.created.length, proposalIds: result.created, customers: result.names, skipped: result.existing.length };
}
