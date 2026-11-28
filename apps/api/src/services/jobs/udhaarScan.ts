/** Daily 10:00 IST: overdue udhaar (> 15 days) → pending udhaar_reminder proposals. */
import type { MerchantContext } from "../../lib/merchant";
import { scanOverdue } from "../reminders";

export async function udhaarScan(merchant: MerchantContext) {
  const result = await scanOverdue(merchant);
  return { job: "udhaarScan", created: result.created.length, proposalIds: result.created, customers: result.names, skipped: result.skipped };
}
