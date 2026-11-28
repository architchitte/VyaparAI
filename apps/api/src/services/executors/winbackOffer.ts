/**
 * Win-back offer for a lapsed regular (Regulars Radar): offer = min(proposal offer, merchant
 * max_offer_amount), code "VYAPAR{amount}" valid 7 days → queued WhatsApp (undo grace period) →
 * customer marked contacted → "sent". The customer's next SUCCESS payment within 30 days turns it
 * into "won_back" (onTransactionCreated in services/regulars.ts).
 * Do not import this file outside services/executors (see index.ts).
 */
import { istDate } from "../../lib/time";
import { queueMessage } from "../messageQueue";
import { bodyForSend, OFFER_VALID_DAYS, offerCode } from "../messages";
import { loadParties, markContacted } from "./context";
import type { Executor } from "./types";
import { undoMessaging } from "./undoMessaging";

export const winbackOfferExecutor: Executor = {
  async execute(proposal) {
    // Dev/smoke test proposals (POST /dev/proposals/test) have no customer: nothing to send.
    if (proposal.payload.test === true && !proposal.customerId) {
      return { status: "sent", details: { test: true, channel: "whatsapp", offer_amount: proposal.payload.offer_amount ?? null } };
    }
    const { merchant, customer } = await loadParties(proposal);
    const offer = Math.min(Number(proposal.payload.offer_amount), merchant.maxOfferAmount);
    if (!(offer > 0)) throw new Error("Offer amount must be above ₹0");
    const code = offerCode(offer);
    const validUntil = istDate(new Date(Date.now() + OFFER_VALID_DAYS * 86_400_000));

    const facts = { kind: "winback_offer" as const, customerName: customer.name, shopName: merchant.shopName, language: customer.language };
    const body = bodyForSend(proposal.payload, { offer, code }, facts);
    const queued = await queueMessage({
      merchantId: proposal.merchantId, proposalId: proposal.id, customerId: customer.id, toPhone: customer.phone!,
      body, templateName: "winback_offer",
    });
    const previous = await markContacted(proposal.merchantId, customer.id, customer.lastContactedAt);

    return {
      status: "sent",
      details: {
        channel: "whatsapp", message_id: queued.id, send_at: queued.sendAt.toISOString(), offer_amount: offer, code,
        valid_until: validUntil, message: body, previous_last_contacted_at: previous,
      },
      payloadPatch: { offer_amount: offer, code, valid_until: validUntil, message: body },
    };
  },
  undo(proposal, db) {
    return undoMessaging(proposal, db, { cancelLinks: false });
  },
};
