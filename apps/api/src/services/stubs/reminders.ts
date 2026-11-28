/**
 * STUB for merchant-initiated udhaar reminders (feature 3). Reads the real khata so names and
 * amounts match the database, but creates no proposal and sends nothing. The real version will
 * create the proposal and approve it in one step (the tap counts as the merchant's approval)
 * through services/proposals.ts. Keep contracts/reminders.ts.
 */
import type { RemindAllResponse, RemindResponse } from "../../contracts/reminders";
import { badRequest } from "../../lib/errors";
import type { MerchantContext } from "../../lib/merchant";
import { getCustomerKhata, getKhataOverview } from "../khata";
import { rupees, stubProposalId } from "./util";

const messageFor = (name: string, balance: number, shopName: string) =>
  `नमस्ते ${name} जी, ${shopName} पर आपका ${rupees(balance)} उधार बाकी है। ` +
  `Paytm से भुगतान करें: https://paytm.me/demo-link`;

export async function stubRemind(merchant: MerchantContext, customerId: string): Promise<RemindResponse> {
  const khata = await getCustomerKhata(merchant.id, customerId); // 404 if not this merchant's customer
  if (khata.balance <= 0) throw badRequest("NO_DUES", `${khata.customer.name} has no udhaar to remind about`);
  return { proposalId: stubProposalId(), status: "sent", messagePreview: messageFor(khata.customer.name, khata.balance, merchant.shopName) };
}

/** Everyone whose oldest unpaid credit is older than 15 days (isOld). */
export async function stubRemindAll(merchant: MerchantContext): Promise<RemindAllResponse> {
  const overview = await getKhataOverview(merchant.id, { sort: "oldest" });
  const overdue = overview.customers.filter((c) => c.isOld);
  return { count: overdue.length, proposalIds: overdue.map(stubProposalId) };
}
