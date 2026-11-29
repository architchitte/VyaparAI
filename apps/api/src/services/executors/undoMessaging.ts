/** Undo for messaging executors: cancel the queued WhatsApp (grace period), expire payment links. */
import { logAudit } from "../../lib/audit";
import type { Queryable } from "../../lib/db";
import { expirePaymentLink } from "../../lib/paytm";
import { cancelQueuedMessages } from "../messageQueue";
import type { ProposalRecord, UndoResult } from "./types";

export const ALREADY_SENT_NOTICE = "Message pehle hi chala gaya";
export const CANCELLED_NOTICE = "Message roka gaya, kuch nahi bheja";

export async function undoMessaging(p: ProposalRecord, db: Queryable, opts: { cancelLinks: boolean }): Promise<UndoResult> {
  const cancel = await cancelQueuedMessages(p.merchantId, p.id, db);

  let linksCancelled = 0;
  const linkNotes: string[] = [];
  if (opts.cancelLinks) {
    const links = await db<{ id: string; paytm_link_id: string; provider: "paytm" | "mock" }[]>`
      select id, paytm_link_id, provider from payment_links
      where merchant_id = ${p.merchantId} and proposal_id = ${p.id} and status = 'issued'`;
    for (const link of links) {
      let remote = true;
      try {
        await expirePaymentLink(link.paytm_link_id, link.provider);
      } catch (err) {
        remote = false; // Paytm refused or unreachable: still cancelled on our side
        linkNotes.push(err instanceof Error ? err.message : String(err));
      }
      await db`update payment_links set status = 'cancelled' where id = ${link.id}`;
      await logAudit(p.merchantId, "merchant", "payment_link_cancelled", "payment_link", link.id, {
        proposal_id: p.id, expired_with_provider: remote, provider: link.provider,
      }, db);
      linksCancelled++;
    }
  }

  // Cancelled before sending: the customer was never contacted, so restore last_contacted_at.
  const execution = (p.payload.execution ?? {}) as { channel?: string; previous_last_contacted_at?: string | null };
  const channel = typeof execution.channel === "string" ? execution.channel : "whatsapp";
  if (cancel.cancelled > 0 && !cancel.alreadySent && p.customerId) {
    await db`update customers set last_contacted_at = ${execution.previous_last_contacted_at ?? null}
             where merchant_id = ${p.merchantId} and id = ${p.customerId}`;
  }

  return {
    details: {
      channel,
      messageCancelled: cancel.cancelled > 0,
      alreadySent: cancel.alreadySent,
      sentAt: cancel.sentAt,
      notice: cancel.alreadySent ? ALREADY_SENT_NOTICE : CANCELLED_NOTICE,
      ...(opts.cancelLinks ? { linksCancelled } : {}),
      ...(linkNotes.length ? { linkNotes } : {}),
    },
  };
}
