/**
 * Udhaar reminder: Paytm payment link for the CURRENT balance (linked to the proposal) → message
 * with the link → queued WhatsApp (sent after SEND_DELAY_SECONDS unless undone) → customer marked
 * contacted → proposal "sent". When the link is paid, the Paytm webhook writes the khata payment
 * and sets the proposal "done". If Paytm cannot create a link, the reminder still goes and points
 * to the shop's Paytm QR (execution.link_error says why).
 * Do not import this file outside services/executors (see index.ts).
 */
import { getCustomerDue } from "../khata";
import { queueMessage } from "../messageQueue";
import { bodyForSend, messageLanguage, noLinkText } from "../messages";
import { createLink } from "../paymentLinks";
import { loadParties, markContacted } from "./context";
import type { Executor } from "./types";
import { undoMessaging } from "./undoMessaging";

export const udhaarReminderExecutor: Executor = {
  async execute(proposal) {
    const { merchant, customer } = await loadParties(proposal);
    const due = await getCustomerDue(proposal.merchantId, customer.id);
    if (due.balance <= 0) throw new Error(`${customer.name} ka koi udhaar baaki nahi hai`);

    let link: { id: string; shortUrl: string; provider: string } | null = null;
    let linkError: string | null = null;
    try {
      link = await createLink(proposal.merchantId, {
        amount: due.balance, purpose: "udhaar", description: `Udhaar ${customer.name}`.slice(0, 30),
        customerId: customer.id, proposalId: proposal.id,
      }, "system");
    } catch (err) {
      linkError = err instanceof Error ? err.message : String(err);
    }

    const facts = { kind: "udhaar_reminder" as const, customerName: customer.name, shopName: merchant.shopName, language: customer.language };
    const body = bodyForSend(proposal.payload, {
      amount: due.balance, days: due.daysOverdue, link: link?.shortUrl ?? noLinkText(messageLanguage(customer.language)),
    }, facts);
    const queued = await queueMessage({
      merchantId: proposal.merchantId, proposalId: proposal.id, customerId: customer.id, toPhone: customer.phone!,
      body, templateName: "udhaar_reminder",
    });
    const previous = await markContacted(proposal.merchantId, customer.id, customer.lastContactedAt);

    return {
      status: "sent",
      details: {
        channel: "whatsapp", message_id: queued.id, send_at: queued.sendAt.toISOString(), amount: due.balance,
        link_id: link?.id ?? null, link_url: link?.shortUrl ?? null, link_provider: link?.provider ?? null,
        link_error: linkError, message: body, previous_last_contacted_at: previous,
      },
      payloadPatch: { amount: due.balance, message: body, link_url: link?.shortUrl ?? null },
    };
  },
  undo(proposal, db) {
    return undoMessaging(proposal, db, { cancelLinks: true });
  },
};
