import type { Executor } from "./types";

/**
 * Udhaar reminder: send the WhatsApp reminder with a Paytm payment link.
 * STUB — Task 5/6 replace the bodies (create Paytm link, send WhatsApp, cancel on undo).
 * Do not import this file outside services/executors (see index.ts).
 */
export const udhaarReminderExecutor: Executor = {
  async execute(proposal) {
    return {
      status: "sent",
      details: { stub: true, channel: "whatsapp", amount: proposal.payload.amount ?? null },
    };
  },
  async undo() {
    return { details: { stub: true, cancelled: "whatsapp_message" } };
  },
};
