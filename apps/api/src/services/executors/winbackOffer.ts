import type { Executor } from "./types";

/**
 * Win-back offer for a lapsed regular (Regulars Radar).
 * STUB — a later task sends the WhatsApp offer and marks the customer contacted.
 * Do not import this file outside services/executors (see index.ts).
 */
export const winbackOfferExecutor: Executor = {
  async execute(proposal) {
    return {
      status: "sent",
      details: { stub: true, channel: "whatsapp", offer_amount: proposal.payload.offer_amount ?? null },
    };
  },
  async undo() {
    return { details: { stub: true, cancelled: "whatsapp_message" } };
  },
};
