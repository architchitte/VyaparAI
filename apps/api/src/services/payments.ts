import { getDb } from "../lib/db";
import { getTransactionStatus } from "../lib/paytm";
import { listPayments, toPaymentView, type PaymentView, type TransactionDbRow } from "./transactions";

export type PaymentCheckStatus = "received" | "pending" | "not_received" | "failed";

export type PaymentCheck = {
  status: PaymentCheckStatus;
  /** True when the best match was confirmed with Paytm's Transaction Status API. */
  verified: boolean;
  amount: number;
  minutes: number;
  matches: Array<PaymentView & { verifiedWithPaytm: boolean | null }>;
  recent: PaymentView[];
};

/**
 * Confirm a payment with Paytm (Transaction Status API; the mock store when MOCK_PAYTM=true).
 * Returns the status Paytm reports, or null when the row has no Paytm order id (seed / walk-in
 * UPI rows) or the check could not run.
 */
async function verifyWithPaytm(payment: PaymentView): Promise<{ status: "SUCCESS" | "PENDING" | "FAILED"; amountOk: boolean } | null> {
  if (!payment.paytmOrderId) return null;
  try {
    const s = await getTransactionStatus(payment.paytmOrderId);
    if (!s.found) return null;
    return { status: s.status, amountOk: s.amount === null || Math.abs(s.amount - payment.amount) < 0.01 };
  } catch {
    return null;
  }
}

/** "Paisa aaya kya?" — did a payment of exactly `amount` arrive in the last `minutes` minutes? */
export async function checkPayment(merchantId: string, amount: number, minutes: number): Promise<PaymentCheck> {
  const db = getDb();
  const [rows, { transactions: recent }] = await Promise.all([
    db<TransactionDbRow[]>`
      select f.id, f.customer_id, c.name as customer_name, f.payer_name, f.amount, f.paid_at,
             f.payment_mode, f.source, f.status, f.paytm_order_id
      from find_recent_payment(${merchantId}, ${amount}, ${minutes}) f
      left join customers c on c.id = f.customer_id and c.merchant_id = ${merchantId}
      order by f.paid_at desc`,
    listPayments(merchantId, { limit: 4 }),
  ]);

  const matches = await Promise.all(
    rows.map(async (row) => {
      const view = toPaymentView(row);
      const paytm = await verifyWithPaytm(view);
      // Paytm is the source of truth when it knows the order (e.g. a PENDING row that has since succeeded).
      const status = paytm ? paytm.status : (view.status as "SUCCESS" | "PENDING" | "FAILED");
      return {
        ...view,
        status,
        verifiedWithPaytm: paytm ? paytm.status === "SUCCESS" && paytm.amountOk : null,
      };
    }),
  );

  const success = matches.filter((m) => m.status === "SUCCESS");
  const ordered = [...success, ...matches.filter((m) => m.status !== "SUCCESS")];
  const status: PaymentCheckStatus = success.length
    ? "received"
    : matches.some((m) => m.status === "PENDING")
      ? "pending"
      : matches.some((m) => m.status === "FAILED")
        ? "failed"
        : "not_received";

  return {
    status,
    verified: status === "received" && ordered[0]?.verifiedWithPaytm === true,
    amount,
    minutes,
    matches: ordered,
    recent,
  };
}
