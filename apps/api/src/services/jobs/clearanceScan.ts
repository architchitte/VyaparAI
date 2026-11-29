/** Daily (and in scan-all): stock on the shelf 30+ days → pending clearance_offer proposals. Proposes only. */
import type { MerchantContext } from "../../lib/merchant";
import { proposeClearance } from "../clearance";

export async function clearanceScan(merchant: MerchantContext) {
  const r = await proposeClearance(merchant, { createdBy: "agent" });
  return {
    job: "clearanceScan",
    created: r.created.length,
    proposalIds: r.created.map((p) => p.id),
    items: r.created.map((p) => String(p.payload.name ?? "")),
    skipped: r.skipped.length,
  };
}
