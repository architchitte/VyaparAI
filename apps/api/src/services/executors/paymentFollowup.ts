/**
 * Payment follow-up executor (unpaid link > 24h, failed transaction, or merchant follow-up):
 * Creates a fresh Paytm payment link → queues WhatsApp (or delegates to a registered custom
 * channel like "call") → marks customer contacted if linked. Undo cancels message & links.
 * Do not import this file outside services/executors (see index.ts).
 */
import { resolveChannel } from "../../lib/channels";
import { getDb } from "../../lib/db";
import { bodyForSend, messageLanguage, noLinkText } from "../messages";
import { createLink } from "../paymentLinks";
import { markContacted } from "./context";
import type { Executor } from "./types";
import { undoMessaging } from "./undoMessaging";

export const paymentFollowupExecutor: Executor = {
  async execute(proposal) {
    const { channelName, handler } = resolveChannel(proposal.payload.channel);
    const db = getDb();

    const [merchant] = await db<{ shop_name: string }[]>`
      select shop_name from merchants where id = ${proposal.merchantId}`;
    if (!merchant) throw new Error("Merchant not found");

    let customer: { id: string; name: string; phone: string | null; language: string; last_contacted_at: Date | null } | undefined;
    if (proposal.customerId) {
      [customer] = await db<{ id: string; name: string; phone: string | null; language: string; last_contacted_at: Date | null }[]>`
        select id, name, phone, language, last_contacted_at from customers
        where merchant_id = ${proposal.merchantId} and id = ${proposal.customerId}`;
      if (!customer) throw new Error("Customer not found");
    }

    const customerName = customer?.name ?? (typeof proposal.payload.customerName === "string" && proposal.payload.customerName.trim() ? proposal.payload.customerName.trim() : "Customer");
    const toPhone = customer?.phone ?? (typeof proposal.payload.phone === "string" && proposal.payload.phone.trim() ? proposal.payload.phone.trim() : null);
    if (!toPhone && channelName === "whatsapp") {
      throw new Error(`${customerName} ka phone number nahi hai`);
    }

    const amount = Number(proposal.payload.amount);
    if (!(amount > 0)) throw new Error("Payment amount must be above ₹0");

    let link: { id: string; shortUrl: string; provider: string } | null = null;
    let linkError: string | null = null;
    try {
      link = await createLink(
        proposal.merchantId,
        {
          amount,
          purpose: customer ? "udhaar" : "other",
          description: `Pay ${customerName}`.slice(0, 30),
          customerId: customer?.id ?? null,
          proposalId: proposal.id,
        },
        "system",
      );
    } catch (err) {
      linkError = err instanceof Error ? err.message : String(err);
    }

    const language = customer?.language ?? "hi";
    const facts = { kind: "payment_followup" as const, customerName, shopName: merchant.shop_name, language };
    const body = bodyForSend(
      proposal.payload,
      { amount, link: link?.shortUrl ?? noLinkText(messageLanguage(language)) },
      facts,
    );

    const delivery = await handler.send({
      merchantId: proposal.merchantId,
      proposalId: proposal.id,
      customerId: customer?.id ?? null,
      toPhone: toPhone ?? "",
      body,
      templateName: "payment_followup",
      payload: proposal.payload,
    });

    const previous = customer ? await markContacted(proposal.merchantId, customer.id, customer.last_contacted_at) : null;

    return {
      status: delivery.status,
      details: {
        channel: delivery.channel,
        ...(delivery.messageId ? { message_id: delivery.messageId } : {}),
        ...(delivery.sendAt ? { send_at: delivery.sendAt } : {}),
        ...(delivery.details ?? {}),
        amount,
        link_id: link?.id ?? null,
        link_url: link?.shortUrl ?? null,
        link_provider: link?.provider ?? null,
        link_error: linkError,
        message: body,
        previous_last_contacted_at: previous,
      },
      payloadPatch: { amount, message: body, link_url: link?.shortUrl ?? null },
    };
  },

  undo(proposal, db) {
    return undoMessaging(proposal, db, { cancelLinks: true });
  },
};
