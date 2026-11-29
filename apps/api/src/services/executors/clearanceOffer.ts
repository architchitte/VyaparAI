/**
 * Clearance offer (aged stock discount): after the merchant approves, queue one WhatsApp per
 * recipient (undo grace period, allowlist applies as for every message) → customers marked
 * contacted → "sent". Prices come from the proposal (services/clearance/engine.ts); the merchant may
 * have edited the text, which is then sent as is. Undo cancels every queued message of this proposal.
 * Do not import this file outside services/executors (see index.ts).
 */
import { resolveChannel } from "../../lib/channels";
import { getDb } from "../../lib/db";
import { istDate } from "../../lib/time";
import { CLEARANCE_VALID_DAYS, clearanceMessage } from "../clearance/message";
import type { Executor } from "./types";
import { undoMessaging } from "./undoMessaging";

type RecipientRow = { id: string; name: string; phone: string | null; language: string; last_contacted_at: Date | null };

export const clearanceOfferExecutor: Executor = {
  async execute(proposal) {
    const p = proposal.payload;
    const { channelName, handler } = resolveChannel(p.channel);
    const offerPrice = Number(p.offer_price);
    const sellPrice = Number(p.sell_price);
    if (!(offerPrice > 0) || !(offerPrice < sellPrice)) throw new Error("Offer price must be below the selling price");

    const ids = Array.isArray(p.recipients)
      ? (p.recipients as Array<{ customer_id?: unknown }>).map((r) => String(r.customer_id ?? "")).filter(Boolean)
      : [];
    const db = getDb();
    const [[merchant], customers] = await Promise.all([
      db<{ shop_name: string }[]>`select shop_name from merchants where id = ${proposal.merchantId}`,
      ids.length
        ? db<RecipientRow[]>`
            select id, name, phone, language, last_contacted_at from customers
            where merchant_id = ${proposal.merchantId} and id = any(${ids}::uuid[])
              and opted_in and phone is not null and not archived`
        : Promise.resolve([] as RecipientRow[]),
    ]);
    if (!merchant) throw new Error("Merchant not found");
    if (!customers.length) throw new Error("Is offer ke liye koi customer (WhatsApp opt-in ke saath) nahi mila");

    const validDays = Number(p.valid_days) || CLEARANCE_VALID_DAYS;
    const edited = typeof p.message === "string" && p.message !== p.generated_message ? p.message : null;
    const facts = {
      shopName: merchant.shop_name,
      itemName: String(p.name ?? "item"),
      sellPrice,
      offerPrice,
      discountPct: Number(p.discount_pct) || ((sellPrice - offerPrice) / sellPrice) * 100,
      validDays,
    };

    const sent: Array<{ customer_id: string; name: string; message_id?: string; send_at?: string }> = [];
    const previous: Record<string, string | null> = {};
    for (const c of customers) {
      const body = edited ?? clearanceMessage({ ...facts, customerName: c.name }, c.language);
      const delivery = await handler.send({
        merchantId: proposal.merchantId, proposalId: proposal.id, customerId: c.id, toPhone: c.phone!,
        body, templateName: "clearance_offer", payload: p,
      });
      previous[c.id] = c.last_contacted_at?.toISOString() ?? null;
      await db`update customers set last_contacted_at = now() where merchant_id = ${proposal.merchantId} and id = ${c.id}`;
      sent.push({
        customer_id: c.id,
        name: c.name,
        ...(delivery.messageId ? { message_id: delivery.messageId } : {}),
        ...(delivery.sendAt ? { send_at: delivery.sendAt } : {}),
      });
    }

    const validUntil = istDate(new Date(Date.now() + validDays * 86_400_000));
    return {
      status: "sent",
      details: {
        channel: channelName,
        sent_count: sent.length,
        recipients_sent: sent,
        previous_contacted: previous,
        offer_price: offerPrice,
        valid_until: validUntil,
      },
      payloadPatch: { valid_until: validUntil, sent_count: sent.length },
    };
  },

  async undo(proposal, db) {
    const res = await undoMessaging(proposal, db, { cancelLinks: false });
    // Nothing went out → put every recipient's "last contacted" back.
    const execution = (proposal.payload.execution ?? {}) as { previous_contacted?: Record<string, string | null> };
    if (res.details.messageCancelled && !res.details.alreadySent && execution.previous_contacted) {
      for (const [customerId, prev] of Object.entries(execution.previous_contacted)) {
        await db`update customers set last_contacted_at = ${prev} where merchant_id = ${proposal.merchantId} and id = ${customerId}`;
      }
    }
    return res;
  },
};
