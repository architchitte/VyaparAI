/**
 * Udhaar reminders (feature 3).
 *  - udhaarScan (job) → pending udhaar_reminder proposals (AI suggests, merchant approves).
 *  - POST /khata/:customerId/remind → the merchant's tap IS the approval: createProposal() then
 *    approveProposal() (the same approve service as the Suggestions screen, actor "merchant").
 * Sending happens in the udhaar_reminder executor (payment link + queued WhatsApp, undo grace period).
 */
import type { RemindAllResponse, RemindResponse } from "../contracts/reminders";
import { getDb } from "../lib/db";
import { badRequest, conflict } from "../lib/errors";
import type { MerchantContext } from "../lib/merchant";
import { getCustomerKhata, getKhataOverview } from "./khata";
import { draftMessage, rupees } from "./messages";
import { approveProposal, createProposal, createProposalWithMeta, type CreateProposalInput } from "./proposals";

/** Older than this (days since the oldest unpaid credit) → worth a reminder. */
export const OVERDUE_DAYS = 15;
/** A customer reminded / contacted within this many days is left alone by the scan. */
export const RECONTACT_DAYS = 7;

export type DueCustomer = { customerId: string; name: string; language: string; balance: number; daysOverdue: number };

export function udhaarReason(balance: number, days: number, oldest: boolean) {
  return {
    reason: `${rupees(balance)} baaki, ${days} din se${oldest ? " — sabse purana" : ""}`,
    reasonEn: `${rupees(balance)} due for ${days} days${oldest ? " — the oldest" : ""}`,
  };
}

/** Customers with a pending/approved reminder, or one sent in the last RECONTACT_DAYS days. */
export async function activeReminders(merchantId: string): Promise<Map<string, { id: string; status: string }>> {
  const rows = await getDb()<{ id: string; customer_id: string; status: string }[]>`
    select distinct on (customer_id) id, customer_id, status from proposals
    where merchant_id = ${merchantId} and type = 'udhaar_reminder' and customer_id is not null
      and (status in ('pending', 'approved')
           or (status = 'sent' and coalesce(executed_at, created_at) > now() - make_interval(days => ${RECONTACT_DAYS})))
    order by customer_id, created_at desc`;
  return new Map(rows.map((r) => [r.customer_id, { id: r.id, status: r.status }]));
}

/** Days overdue of the shop's oldest open udhaar (for "sabse purana"). */
async function oldestOverdueDays(merchantId: string): Promise<number> {
  const [row] = await getDb()<{ days: number | null }[]>`
    select max(days_overdue) as days from khata_balances(${merchantId}) where balance > 0`;
  return Number(row?.days ?? 0);
}

export async function reminderInput(
  merchant: MerchantContext,
  c: DueCustomer,
  oldestDays: number,
  createdBy: "agent" | "merchant",
): Promise<CreateProposalInput> {
  const drafted = await draftMessage(
    { kind: "udhaar_reminder", customerName: c.name, shopName: merchant.shopName, language: c.language },
    { amount: c.balance, days: c.daysOverdue },
  );
  const { reason, reasonEn } = udhaarReason(c.balance, c.daysOverdue, c.daysOverdue === oldestDays && oldestDays > 0);
  return {
    merchantId: merchant.id,
    type: "udhaar_reminder",
    customerId: c.customerId,
    reason,
    priority: c.balance * c.daysOverdue,
    createdBy,
    payload: {
      amount: c.balance, days_overdue: c.daysOverdue, message: drafted.message, template: drafted.template,
      template_language: drafted.template_language, values: drafted.values, message_source: drafted.source, reasonEn,
    },
  };
}

/** Scan: balance > 0, overdue > 15 days, opted in with a phone, not contacted in 7 days, no active reminder. */
export async function scanOverdue(merchant: MerchantContext): Promise<{ created: string[]; names: string[]; skipped: string[] }> {
  const rows = await getDb()<{ customer_id: string; name: string; language: string; balance: number; days_overdue: number; contacted_recently: boolean }[]>`
    select k.customer_id, c.name, c.language, k.balance, k.days_overdue,
           (c.last_contacted_at is not null and c.last_contacted_at > now() - make_interval(days => ${RECONTACT_DAYS})) as contacted_recently
    from khata_balances(${merchant.id}) k
    join customers c on c.id = k.customer_id and c.merchant_id = ${merchant.id}
    where k.balance > 0 and k.days_overdue > ${OVERDUE_DAYS} and c.opted_in and c.phone is not null and not c.is_staff and not c.archived
    order by k.balance * k.days_overdue desc`;
  const active = await activeReminders(merchant.id);
  const oldest = await oldestOverdueDays(merchant.id);

  const created: string[] = [];
  const names: string[] = [];
  const skipped: string[] = [];
  for (const r of rows) {
    if (r.contacted_recently || active.has(r.customer_id)) {
      skipped.push(r.name);
      continue;
    }
    const due = { customerId: r.customer_id, name: r.name, language: r.language, balance: Number(r.balance), daysOverdue: Number(r.days_overdue) };
    const { proposal, created: wasCreated } = await createProposalWithMeta(await reminderInput(merchant, due, oldest, "agent"));
    if (wasCreated) {
      created.push(proposal.id);
      names.push(r.name);
    } else {
      skipped.push(r.name);
    }
  }
  return { created, names, skipped };
}

/**
 * "Yaad dilao" tap (or a voice "Vedant ko reminder bhejo" the merchant confirmed): the merchant's
 * request is the approval, so a fresh reminder is sent every time, even if one went recently (the
 * 7-day gap applies only to the automatic udhaarScan). Reuses this customer's pending one if any;
 * one being sent this very moment → 409 REMINDER_IN_PROGRESS (double tap).
 */
export async function remindCustomer(merchant: MerchantContext, customerId: string): Promise<RemindResponse> {
  const khata = await getCustomerKhata(merchant.id, customerId); // 404 if not this shop's customer
  if (khata.balance <= 0) throw badRequest("NO_DUES", `${khata.customer.name} has no udhaar to remind about`);
  if (!khata.customer.phone) throw badRequest("NO_PHONE", `${khata.customer.name} has no phone number`);

  const active = (await activeReminders(merchant.id)).get(customerId);
  if (active?.status === "approved") {
    throw conflict("REMINDER_IN_PROGRESS", `${khata.customer.name} ka reminder abhi bheja ja raha hai`);
  }
  let proposalId = active?.status === "pending" ? active.id : null;
  if (!proposalId) {
    const due = { customerId, name: khata.customer.name, language: khata.customer.language, balance: khata.balance, daysOverdue: khata.daysOverdue };
    const input = await reminderInput(merchant, due, await oldestOverdueDays(merchant.id), "merchant");
    proposalId = (await createProposal({ ...input, allowResend: true })).id;
  }
  const { proposal } = await approveProposal(merchant, proposalId);
  return { proposalId, status: "sent", messagePreview: proposal.preview.message ?? "" };
}

/** Remind everyone overdue > 15 days (one approved reminder each). Failures are skipped, not fatal. */
export async function remindAll(merchant: MerchantContext): Promise<RemindAllResponse & { failed: Array<{ name: string; error: string }> }> {
  const overview = await getKhataOverview(merchant.id, { sort: "oldest" });
  const proposalIds: string[] = [];
  const failed: Array<{ name: string; error: string }> = [];
  for (const c of overview.customers.filter((x) => x.daysOverdue > OVERDUE_DAYS && x.phone)) {
    try {
      proposalIds.push((await remindCustomer(merchant, c.customerId)).proposalId);
    } catch (err) {
      failed.push({ name: c.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { count: proposalIds.length, proposalIds, failed };
}
