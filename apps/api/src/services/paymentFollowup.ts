/**
 * Payment follow-up proposals (category: "payment", type: "payment_followup"):
 *   (a) payment_links still "issued" > 24 hours
 *   (b) recent FAILED transactions
 *   (c) merchant-triggered POST /payments/followup after /payments/check returned not_received
 * Deduplicated per customerId or ref (link_id / transaction_id) while pending/sent.
 */
import { getDb } from "../lib/db";
import type { MerchantContext } from "../lib/merchant";
import { emitToMerchant } from "../lib/realtime";
import { searchCustomers } from "./customers";
import { draftMessage, rupees } from "./messages";
import { createProposal, createProposalWithMeta, getProposal, type ProposalView } from "./proposals";

type ActiveRef = {
  id: string;
  customer_id: string | null;
  link_id: string | null;
  transaction_id: string | null;
  customer_name: string | null;
  amount: number | null;
};

async function activeFollowups(merchantId: string): Promise<ActiveRef[]> {
  return getDb()<ActiveRef[]>`
    select id, customer_id,
           payload->>'link_id' as link_id,
           payload->>'transaction_id' as transaction_id,
           payload->>'customerName' as customer_name,
           (payload->>'amount')::numeric as amount
    from proposals
    where merchant_id = ${merchantId}
      and type = 'payment_followup'
      and status in ('pending', 'approved', 'sent')`;
}

export async function scanPayments(merchant: MerchantContext): Promise<{ created: string[]; skipped: number }> {
  const db = getDb();
  const [unpaidLinks, failedTxns, active] = await Promise.all([
    db<{ id: string; customer_id: string | null; customer_name: string | null; phone: string | null; language: string | null; amount: number }[]>`
      select pl.id, pl.customer_id, c.name as customer_name, c.phone, c.language, pl.amount
      from payment_links pl
      left join customers c on c.id = pl.customer_id and c.merchant_id = pl.merchant_id
      where pl.merchant_id = ${merchant.id}
        and pl.status = 'issued'
        and pl.created_at < now() - interval '24 hours'
      order by pl.created_at desc
      limit 10`,
    db<{ id: string; customer_id: string | null; customer_name: string | null; phone: string | null; language: string | null; amount: number }[]>`
      select t.id, t.customer_id, coalesce(c.name, t.payer_name) as customer_name, c.phone, c.language, t.amount
      from transactions t
      left join customers c on c.id = t.customer_id and c.merchant_id = t.merchant_id
      where t.merchant_id = ${merchant.id}
        and t.status = 'FAILED'
        and not t.undone
        and t.paid_at > now() - interval '7 days'
      order by t.paid_at desc
      limit 10`,
    activeFollowups(merchant.id),
  ]);

  const activeCustomerIds = new Set(active.map((a) => a.customer_id).filter((x): x is string => Boolean(x)));
  const activeLinkIds = new Set(active.map((a) => a.link_id).filter((x): x is string => Boolean(x)));
  const activeTxnIds = new Set(active.map((a) => a.transaction_id).filter((x): x is string => Boolean(x)));

  const created: string[] = [];
  let skipped = 0;

  for (const link of unpaidLinks) {
    if (activeLinkIds.has(link.id) || (link.customer_id && activeCustomerIds.has(link.customer_id))) {
      skipped++;
      continue;
    }
    const amount = Number(link.amount);
    const name = link.customer_name ?? "Customer";
    const lang = link.language ?? "hi";
    const drafted = await draftMessage(
      { kind: "payment_followup", customerName: name, shopName: merchant.shopName, language: lang },
      { amount },
    );
    const { proposal: view, created: wasCreated } = await createProposalWithMeta({
      merchantId: merchant.id,
      type: "payment_followup",
      customerId: link.customer_id,
      reason: `${name} ka ${rupees(amount)} payment link 24+ ghante se unpaid hai`,
      priority: amount,
      createdBy: "agent",
      payload: {
        amount,
        customerName: name,
        ...(link.phone ? { phone: link.phone } : {}),
        link_id: link.id,
        source: "unpaid_link",
        message: drafted.message,
        template: drafted.template,
        template_language: drafted.template_language,
        values: drafted.values,
      },
    });
    if (wasCreated) created.push(view.id);
    else skipped++;
    activeLinkIds.add(link.id);
    if (link.customer_id) activeCustomerIds.add(link.customer_id);
  }

  for (const txn of failedTxns) {
    if (activeTxnIds.has(txn.id) || (txn.customer_id && activeCustomerIds.has(txn.customer_id))) {
      skipped++;
      continue;
    }
    const amount = Number(txn.amount);
    const name = txn.customer_name ?? "Customer";
    const lang = txn.language ?? "hi";
    const drafted = await draftMessage(
      { kind: "payment_followup", customerName: name, shopName: merchant.shopName, language: lang },
      { amount },
    );
    const { proposal: view, created: wasCreated } = await createProposalWithMeta({
      merchantId: merchant.id,
      type: "payment_followup",
      customerId: txn.customer_id,
      reason: `${name} ka ${rupees(amount)} payment fail hua tha`,
      priority: amount,
      createdBy: "agent",
      payload: {
        amount,
        customerName: name,
        ...(txn.phone ? { phone: txn.phone } : {}),
        transaction_id: txn.id,
        source: "failed_txn",
        message: drafted.message,
        template: drafted.template,
        template_language: drafted.template_language,
        values: drafted.values,
      },
    });
    if (wasCreated) created.push(view.id);
    else skipped++;
    activeTxnIds.add(txn.id);
    if (txn.customer_id) activeCustomerIds.add(txn.customer_id);
  }

  return { created, skipped };
}

/** POST /payments/followup { amount, customerName? } */
export async function createPaymentFollowup(
  merchant: MerchantContext,
  input: { amount: number; customerName?: string; customerId?: string; phone?: string; channel?: string },
): Promise<ProposalView> {
  const db = getDb();
  let resolvedCustomer: { id: string; name: string; phone: string | null; language: string } | undefined;

  if (input.customerId) {
    [resolvedCustomer] = await db<{ id: string; name: string; phone: string | null; language: string }[]>`
      select id, name, phone, language from customers where merchant_id = ${merchant.id} and id = ${input.customerId}`;
  } else if (input.customerName) {
    const candidates = await searchCustomers(merchant.id, input.customerName);
    const best = candidates[0];
    if (best) {
      [resolvedCustomer] = await db<{ id: string; name: string; phone: string | null; language: string }[]>`
        select id, name, phone, language from customers where merchant_id = ${merchant.id} and id = ${best.customerId}`;
    }
  }

  const name = resolvedCustomer?.name ?? input.customerName?.trim() ?? "Customer";
  const active = await activeFollowups(merchant.id);
  const existing = resolvedCustomer
    ? active.find((a) => a.customer_id === resolvedCustomer.id)
    : active.find(
        (a) =>
          !a.customer_id &&
          (a.customer_name ?? "").toLowerCase() === name.toLowerCase() &&
          Number(a.amount) === input.amount,
      );
  if (existing) {
    return getProposal(merchant.id, existing.id);
  }

  const lang = resolvedCustomer?.language ?? "hi";
  const drafted = await draftMessage(
    { kind: "payment_followup", customerName: name, shopName: merchant.shopName, language: lang },
    { amount: input.amount },
  );

  const view = await createProposal({
    merchantId: merchant.id,
    type: "payment_followup",
    customerId: resolvedCustomer?.id ?? null,
    reason: `${name} ka ${rupees(input.amount)} payment abhi nahi aaya`,
    priority: input.amount,
    createdBy: "merchant",
    payload: {
      amount: input.amount,
      customerName: name,
      ...(resolvedCustomer?.phone ?? input.phone ? { phone: resolvedCustomer?.phone ?? input.phone } : {}),
      ...(input.channel ? { channel: input.channel } : {}),
      source: "payment_check",
      message: drafted.message,
      template: drafted.template,
      template_language: drafted.template_language,
      values: drafted.values,
    },
  });

  emitToMerchant(merchant.id, "proposal:updated", { proposalId: view.id, status: view.status, type: "payment_followup" });
  return view;
}
