/** Shared lookups for executors (shop + customer of a proposal). */
import { getDb } from "../../lib/db";
import type { ProposalRecord } from "./types";

export type ExecCustomer = { id: string; name: string; phone: string | null; language: string; optedIn: boolean; lastContactedAt: Date | null };
export type ExecMerchant = { id: string; shopName: string; maxOfferAmount: number };

export async function loadParties(p: ProposalRecord): Promise<{ merchant: ExecMerchant; customer: ExecCustomer }> {
  if (!p.customerId) throw new Error(`${p.type} has no customer`);
  const db = getDb();
  const [[m], [c]] = await Promise.all([
    db<{ shop_name: string; max_offer_amount: number }[]>`select shop_name, max_offer_amount from merchants where id = ${p.merchantId}`,
    db<{ id: string; name: string; phone: string | null; language: string; opted_in: boolean; last_contacted_at: Date | null }[]>`
      select id, name, phone, language, opted_in, last_contacted_at from customers
      where merchant_id = ${p.merchantId} and id = ${p.customerId}`,
  ]);
  if (!m) throw new Error("Merchant not found");
  if (!c) throw new Error("Customer not found");
  if (!c.phone) throw new Error(`${c.name} ka phone number nahi hai`);
  return {
    merchant: { id: p.merchantId, shopName: m.shop_name, maxOfferAmount: Number(m.max_offer_amount) },
    customer: { id: c.id, name: c.name, phone: c.phone, language: c.language, optedIn: c.opted_in, lastContactedAt: c.last_contacted_at },
  };
}

/** Mark contacted now; returns the previous value so an undo before sending can restore it. */
export async function markContacted(merchantId: string, customerId: string, previous: Date | null): Promise<string | null> {
  await getDb()`update customers set last_contacted_at = now() where merchant_id = ${merchantId} and id = ${customerId}`;
  return previous?.toISOString() ?? null;
}
