/**
 * Udhaar reminder: Paytm payment link for the CURRENT balance (linked to the proposal) → message
 * with the link → queued WhatsApp (sent after SEND_DELAY_SECONDS unless undone) → customer marked
 * contacted → proposal "sent". When the link is paid, the Paytm webhook writes the khata payment
 * and sets the proposal "done". If Paytm cannot create a link, the reminder still goes and points
 * to the shop's Paytm QR (execution.link_error says why).
 * Do not import this file outside services/executors (see index.ts).
 */
import { resolveChannel } from "../../lib/channels";
import { getCustomerDue } from "../khata";
import { bodyForSend, messageLanguage, noLinkText } from "../messages";
import { createLink } from "../paymentLinks";
import { loadParties, markContacted } from "./context";
import type { Executor } from "./types";
import { undoMessaging } from "./undoMessaging";

export const udhaarReminderExecutor: Executor = {
  async execute(proposal) {
    const { handler } = resolveChannel(proposal.payload.channel);
    const { merchant, customer } = await loadParties(proposal);
    const due = await getCustomerDue(proposal.merchantId, customer.id);
    if (due.balance <= 0) throw new Error(`${customer.name} ka koi udhaar baaki nahi hai`);
    const custom = typeof proposal.payload.custom_amount === "number" && proposal.payload.custom_amount > 0
      ? Math.min(due.balance, Number(proposal.payload.custom_amount))
      : due.balance;

    let link: { id: string; shortUrl: string; provider: string } | null = null;
    let linkError: string | null = null;
    try {
      link = await createLink(proposal.merchantId, {
        amount: custom, purpose: "udhaar", description: `Udhaar ${customer.name}`.slice(0, 30),
        customerId: customer.id, proposalId: proposal.id,
      }, "system");
    } catch (err) {
      linkError = err instanceof Error ? err.message : String(err);
    }

    const facts = { kind: "udhaar_reminder" as const, customerName: customer.name, shopName: merchant.shopName, language: customer.language };
    const body = bodyForSend(proposal.payload, {
      amount: custom, days: due.daysOverdue, link: link?.shortUrl ?? noLinkText(messageLanguage(customer.language)),
    }, facts);
    const delivery = await handler.send({
      merchantId: proposal.merchantId, proposalId: proposal.id, customerId: customer.id, toPhone: customer.phone!,
      body, templateName: "udhaar_reminder", payload: proposal.payload,
    });
    const previous = await markContacted(proposal.merchantId, customer.id, customer.lastContactedAt);

    return {
      status: delivery.status,
      details: {
        channel: delivery.channel,
        ...(delivery.messageId ? { message_id: delivery.messageId } : {}),
        ...(delivery.sendAt ? { send_at: delivery.sendAt } : {}),
        ...(delivery.details ?? {}),
        amount: custom,
        link_id: link?.id ?? null, link_url: link?.shortUrl ?? null, link_provider: link?.provider ?? null,
        link_error: linkError, message: body, previous_last_contacted_at: previous,
      },
      payloadPatch: { amount: custom, message: body, link_url: link?.shortUrl ?? null },
    };
  },
  undo(proposal, db) {
    return undoMessaging(proposal, db, { cancelLinks: true });
  },
};
