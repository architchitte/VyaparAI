import { getDb } from "../lib/db";
import { formatAgo, minutesAgo } from "../lib/time";

export type PaymentView = {
  id: string;
  customerId: string | null;
  name: string;
  payerName: string | null;
  isWalkIn: boolean;
  amount: number;
  paidAt: string;
  minutesAgo: number;
  ago: string;
  paymentMode: string | null;
  source: string;
  status: string;
  /** Set for Paytm payment-link payments; null for seed / walk-in UPI rows. */
  paytmOrderId: string | null;
};

export type TransactionDbRow = {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  payer_name: string | null;
  amount: number;
  paid_at: Date;
  payment_mode: string | null;
  source: string;
  status: string;
  paytm_order_id?: string | null;
};

export function toPaymentView(row: TransactionDbRow, now = new Date()): PaymentView {
  const name = row.customer_name ?? row.payer_name;
  return {
    id: row.id,
    customerId: row.customer_id,
    name: name ?? "Walk-in",
    payerName: name ?? null,
    isWalkIn: !name,
    amount: Number(row.amount),
    paidAt: row.paid_at.toISOString(),
    minutesAgo: minutesAgo(row.paid_at, now),
    ago: formatAgo(row.paid_at, now),
    paymentMode: row.payment_mode,
    source: row.source,
    status: row.status,
    paytmOrderId: row.paytm_order_id ?? null,
  };
}

/** Recent successful payments, newest first. `before` is a cursor (ISO time of the last row seen). */
export async function listPayments(
  merchantId: string,
  opts: { limit: number; before?: Date },
): Promise<{ transactions: PaymentView[]; nextBefore: string | null }> {
  const db = getDb();
  const rows = await db<TransactionDbRow[]>`
    select t.id, t.customer_id, c.name as customer_name, t.payer_name, t.amount, t.paid_at,
           t.payment_mode, t.source, t.status, t.paytm_order_id
    from transactions t
    left join customers c on c.id = t.customer_id and c.merchant_id = t.merchant_id
    where t.merchant_id = ${merchantId}
      and t.status = 'SUCCESS'
      and not t.undone
      and t.paid_at <= now()
      ${opts.before ? db`and t.paid_at < ${opts.before}` : db``}
    order by t.paid_at desc
    limit ${opts.limit}`;
  const transactions = rows.map((r) => toPaymentView(r));
  const last = transactions[transactions.length - 1];
  return { transactions, nextBefore: rows.length === opts.limit && last ? last.paidAt : null };
}
