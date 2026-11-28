import { getDb } from "../lib/db";
import { listPayments, toPaymentView, type PaymentView, type TransactionDbRow } from "./transactions";

export type PaymentCheck = {
  status: "received" | "not_received";
  amount: number;
  minutes: number;
  matches: Array<PaymentView & { verifiedWithPaytm: boolean | null }>;
  recent: PaymentView[];
};

/**
 * TODO(Task 5): confirm the payment with the Paytm Transaction Status API (staging) before
 * telling the merchant "received". Until then the DB row is trusted and this returns null
 * ("not checked"). Keep the signature: Task 5 replaces only the body.
 */
async function verifyWithPaytm(_payment: PaymentView): Promise<boolean | null> {
  return null;
}

/** "Paisa aaya kya?" — did a payment of exactly `amount` arrive in the last `minutes` minutes? */
export async function checkPayment(merchantId: string, amount: number, minutes: number): Promise<PaymentCheck> {
  const db = getDb();
  const [rows, { transactions: recent }] = await Promise.all([db<TransactionDbRow[]>`
    select f.id, f.customer_id, c.name as customer_name, f.payer_name, f.amount, f.paid_at,
           f.payment_mode, f.source, f.status
    from find_recent_payment(${merchantId}, ${amount}, ${minutes}) f
    left join customers c on c.id = f.customer_id and c.merchant_id = ${merchantId}
    where f.status = 'SUCCESS'
    order by f.paid_at desc`, listPayments(merchantId, { limit: 4 })]);

  const matches = await Promise.all(
    rows.map(async (row) => {
      const view = toPaymentView(row);
      return { ...view, verifiedWithPaytm: await verifyWithPaytm(view) };
    }),
  );

  return { status: matches.length > 0 ? "received" : "not_received", amount, minutes, matches, recent };
}
