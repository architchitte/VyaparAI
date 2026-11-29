/**
 * POST /paytm/webhook/link — Link Payment Status webhook (Paytm or the mock cashier).
 *  1. verify CHECKSUMHASH (reject 400 if invalid)
 *  2. ALWAYS confirm with the Transaction Status API before trusting the payload (Paytm's advice)
 *  3. idempotent on transactions.paytm_order_id (unique): a repeated webhook changes nothing
 *  4. SUCCESS → transaction (source payment_link, raw payload) + link "paid"; udhaar link → auto khata
 *     payment; link from a proposal → proposal "done" (udhaar) / "won_back" (offer)
 *     FAILED → transaction with status FAILED (so the app can say "Payment fail hua"), nothing else
 *  5. emit Socket.IO events after commit
 */
import { logAudit } from "../lib/audit";
import { getDb } from "../lib/db";
import { AppError } from "../lib/errors";
import { getTransactionStatus, PaytmError, verifyChecksum, type TxnStatus } from "../lib/paytm";
import { emitToMerchant } from "../lib/realtime";
import { istDate, minutesAgo } from "../lib/time";
import { customerBalance } from "./khata";
import { scheduleRagReindex } from "./rag/indexer";
import { onTransactionCreated } from "./regulars";
import { toPaymentView, type TransactionDbRow } from "./transactions";

type LinkRow = {
  id: string;
  merchant_id: string;
  customer_id: string | null;
  customer_name: string | null;
  purpose: "udhaar" | "offer" | "other";
  amount: number;
  status: string;
  proposal_id: string | null;
};

export type WebhookResult = {
  orderId: string;
  status: TxnStatus["status"];
  duplicate: boolean;
  transactionId: string | null;
  khataEntryId: string | null;
  proposalStatus: string | null;
};

/** Paytm TXNDATE "2026-11-28 16:40:12.0" is IST wall-clock time. */
function parsePaytmDate(value: string | null | undefined): Date {
  if (!value) return new Date();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(value);
  const d = m ? new Date(`${m[1]}T${m[2]}+05:30`) : new Date(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export async function handleLinkWebhook(payload: Record<string, unknown>): Promise<WebhookResult> {
  // 1) checksum
  if (!verifyChecksum(payload)) throw new AppError(400, "INVALID_CHECKSUM", "CHECKSUMHASH does not match the payload");
  const p = Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, v === undefined || v === null ? "" : String(v)]));
  const orderId = p.ORDERID;
  if (!orderId) throw new AppError(400, "ORDERID_MISSING", "Webhook has no ORDERID");

  const db = getDb();
  const [link] = await db<LinkRow[]>`
    select l.id, l.merchant_id, l.customer_id, c.name as customer_name, l.purpose, l.amount, l.status, l.proposal_id
    from payment_links l left join customers c on c.id = l.customer_id
    where (${p.MERC_UNQ_REF ?? ""} <> '' and l.paytm_link_id = ${p.MERC_UNQ_REF ?? ""})
       or (${p.LINKNOTES ?? ""} ~* '^[0-9a-f-]{36}$' and l.id::text = ${p.LINKNOTES ?? ""})
    limit 1`;
  if (!link) throw new AppError(404, "LINK_NOT_FOUND", `No payment link for MERC_UNQ_REF=${p.MERC_UNQ_REF ?? "-"}`);

  // 2) confirm with Paytm — the webhook alone is never trusted
  let confirmed: TxnStatus;
  try {
    confirmed = await getTransactionStatus(orderId);
  } catch (err) {
    // 502 → Paytm retries the webhook later
    throw new AppError(502, "STATUS_CHECK_FAILED", err instanceof PaytmError ? err.message : String(err));
  }
  if (!confirmed.found) throw new AppError(409, "ORDER_NOT_FOUND", `Paytm has no record of order ${orderId} yet`);
  const status = confirmed.status;
  const amount = confirmed.amount ?? Number(p.TXNAMOUNT);
  const payerName = link.customer_name ?? (p.PAYERNAME || null);

  // 3) + 4) one DB transaction, idempotent on paytm_order_id
  const outcome = await db.begin(async (tx) => {
    const [existing] = await tx<{ id: string; status: string }[]>`
      select id, status from transactions where paytm_order_id = ${orderId} for update`;
    if (existing && (existing.status === "SUCCESS" || existing.status === status)) {
      return { duplicate: true, transactionId: existing.id, khataEntryId: null, proposalStatus: null, txn: null as TransactionDbRow | null };
    }

    const raw = tx.json({ webhook: p, statusApi: confirmed.raw } as never);
    const paidAt = parsePaytmDate(confirmed.txnDate ?? p.TXNDATE);
    const [txn] = existing
      ? await tx<TransactionDbRow[]>`
          update transactions set status = ${status}, amount = ${amount}, paytm_txn_id = ${confirmed.txnId ?? p.TXNID ?? null},
                 payment_mode = ${confirmed.paymentMode ?? p.PAYMENTMODE ?? null}, paid_at = ${paidAt}, raw = ${raw}
          where id = ${existing.id}
          returning id, customer_id, payer_name, amount, paid_at, payment_mode, source, status, paytm_order_id, null::text as customer_name`
      : await tx<TransactionDbRow[]>`
          insert into transactions (merchant_id, customer_id, payer_name, amount, status, source, paytm_order_id,
                                    paytm_txn_id, payment_mode, paid_at, raw)
          values (${link.merchant_id}, ${link.customer_id}, ${payerName}, ${amount}, ${status}, 'payment_link', ${orderId},
                  ${confirmed.txnId ?? p.TXNID ?? null}, ${confirmed.paymentMode ?? p.PAYMENTMODE ?? null}, ${paidAt}, ${raw})
          returning id, customer_id, payer_name, amount, paid_at, payment_mode, source, status, paytm_order_id, null::text as customer_name`;
    const transactionId = txn!.id;

    let khataEntryId: string | null = null;
    let proposalStatus: string | null = null;

    if (status === "SUCCESS") {
      await tx`update payment_links set status = 'paid', paid_at = ${paidAt}, transaction_id = ${transactionId} where id = ${link.id}`;
      await logAudit(link.merchant_id, "system", "payment_received", "transaction", transactionId, {
        amount, order_id: orderId, purpose: link.purpose, customer_name: payerName, verified_with_paytm: true,
      }, tx);

      if (link.purpose === "udhaar" && link.customer_id) {
        const [entry] = await tx<{ id: string }[]>`
          insert into khata_entries (merchant_id, customer_id, type, amount, note, entry_source, transaction_id)
          values (${link.merchant_id}, ${link.customer_id}, 'payment', ${amount}, ${"Paytm link se jama"}, 'auto', ${transactionId})
          returning id`;
        khataEntryId = entry!.id;
        const balance = await customerBalance(link.merchant_id, link.customer_id, tx);
        await logAudit(link.merchant_id, "system", "khata_entry_created", "khata_entry", khataEntryId, {
          customer_id: link.customer_id, customer_name: link.customer_name, type: "payment", amount, source: "auto",
          order_id: orderId, balance_after: balance,
        }, tx);
      }

      if (link.proposal_id) {
        proposalStatus = link.purpose === "offer" ? "won_back" : "done";
        const updated = await tx`
          update proposals set status = ${proposalStatus}
          where id = ${link.proposal_id} and merchant_id = ${link.merchant_id} and status in ('approved', 'sent', 'done')
          returning id`;
        if (updated.length) {
          await logAudit(link.merchant_id, "system", "proposal_completed", "proposal", link.proposal_id, {
            status: proposalStatus, order_id: orderId, amount,
          }, tx);
        } else proposalStatus = null;
      }
    } else {
      await logAudit(link.merchant_id, "system", status === "FAILED" ? "payment_failed" : "payment_pending", "transaction", transactionId, {
        amount, order_id: orderId, reason: p.RESPMSG ?? null,
      }, tx);
    }
    return { duplicate: false, transactionId, khataEntryId, proposalStatus, txn: { ...txn!, customer_name: payerName } };
  });

  // 5) real-time, after commit
  if (!outcome.duplicate && outcome.txn) {
    const view = toPaymentView(outcome.txn);
    const event = { transaction: view, displayName: view.name, minutesAgo: minutesAgo(outcome.txn.paid_at), verified: true, purpose: link.purpose };
    emitToMerchant(link.merchant_id, status === "SUCCESS" ? "payment:new" : status === "FAILED" ? "payment:failed" : "payment:pending", event);
    if (outcome.khataEntryId && link.customer_id) {
      emitToMerchant(link.merchant_id, "khata:updated", {
        customerId: link.customer_id, customerName: link.customer_name, balance: await customerBalance(link.merchant_id, link.customer_id),
        entryId: outcome.khataEntryId, source: "auto",
      });
    }
    if (outcome.proposalStatus && link.proposal_id) {
      emitToMerchant(link.merchant_id, "proposal:updated", { proposalId: link.proposal_id, status: outcome.proposalStatus });
    }
    // Every SUCCESS payment: a lapsed regular with a sent win-back offer who pays has come back.
    if (status === "SUCCESS") {
      scheduleRagReindex(link.merchant_id, {
        date: istDate(outcome.txn.paid_at),
        customerId: outcome.txn.customer_id,
        khata: Boolean(outcome.khataEntryId),
        proposals: Boolean(outcome.proposalStatus),
      });
      await onTransactionCreated(link.merchant_id, { id: outcome.txn.id, customerId: outcome.txn.customer_id, status, amount }).catch((err: unknown) =>
        console.error(`onTransactionCreated failed: ${err instanceof Error ? err.message : err}`));
    }
  }

  return {
    orderId, status, duplicate: outcome.duplicate, transactionId: outcome.transactionId,
    khataEntryId: outcome.khataEntryId, proposalStatus: outcome.proposalStatus,
  };
}
