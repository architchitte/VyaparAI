/**
 * MOCK Paytm (MOCK_PAYTM=true): same function signatures as real.ts, and the same webhook
 * payload shape (Paytm field names, CHECKSUMHASH from the official checksum library with a
 * mock key). The "cashier" page posts to completeMockPayment(), which plays Paytm's part:
 * it records the transaction in the mock store and POSTs the S2S webhook to our own
 * /paytm/webhook/link, so the whole pipeline (checksum → status check → DB → socket) is identical.
 */
import { randomInt } from "node:crypto";
import { istParts } from "../time";
import { phoneReachableBaseUrl, selfBaseUrl } from "../publicUrl";
import { signParams } from "./checksum";
import { merchantMid } from "./config";
import type { CreateLinkInput, CreatedLink, LinkWebhookPayload, TxnStatus } from "./types";

type MockLink = { linkId: string; orderId: string; amount: number; description: string; reference: string; customerId: string | null; paid: boolean; expired?: boolean };
type MockTxn = { orderId: string; status: TxnStatus["status"]; amount: number; txnId: string; paymentMode: string; txnDate: string };

// In-memory "Paytm side". Lost on restart (fine for a mock); our DB keeps the real record.
const links = new Map<string, MockLink>();
const txns = new Map<string, MockTxn>();

const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");

/** "2026-11-28 16:40:12.0" in IST, like Paytm's TXNDATE. */
function paytmDate(at = new Date()): string {
  const p = istParts(at);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(at.getUTCSeconds())}.0`;
}

export async function createPaymentLink(input: CreateLinkInput): Promise<CreatedLink> {
  const linkId = `${Date.now()}${digits(3)}`;
  const orderId = `MOCK${Date.now()}${digits(4)}`;
  links.set(linkId, {
    linkId, orderId, amount: input.amount, description: input.description, reference: input.reference,
    customerId: input.customerId ?? null, paid: false,
  });
  return { linkId, shortUrl: `${phoneReachableBaseUrl()}/mock-paytm/pay/${linkId}`, longUrl: null, orderId, provider: "mock" };
}

export async function getTransactionStatus(orderId: string): Promise<TxnStatus> {
  const t = txns.get(orderId);
  if (!t) return { found: false, status: "PENDING", amount: null, txnId: null, paymentMode: null, txnDate: null, raw: { mock: true, resultStatus: "NO_RECORD_FOUND" } };
  return { found: true, status: t.status, amount: t.amount, txnId: t.txnId, paymentMode: t.paymentMode, txnDate: t.txnDate, raw: { mock: true, ...t } };
}

/** Like Paytm's Expire Link API: the cashier refuses the link afterwards. */
export async function expirePaymentLink(linkId: string): Promise<void> {
  const link = links.get(linkId);
  if (link) link.expired = true;
}

export function getMockLink(linkId: string): MockLink | undefined {
  return links.get(linkId);
}

/** Plays Paytm after the payer taps "Pay (Success)" / "Fail" on the mock cashier page. */
export async function completeMockPayment(
  linkId: string,
  outcome: "success" | "failure",
  payerName?: string,
): Promise<{ orderId: string; webhookStatus: number; webhookResponse: unknown; webhookPayload: LinkWebhookPayload }> {
  const link = links.get(linkId);
  if (!link) throw new Error("Unknown or expired mock link (the mock store resets when the API restarts)");
  if (link.expired) throw new Error("This link was cancelled by the shop");
  if (link.paid && outcome === "success") throw new Error("This link is already paid");

  const ok = outcome === "success";
  // A failed attempt gets its own order id, so a later successful retry is a separate order.
  const orderId = ok ? link.orderId : `${link.orderId}F${digits(2)}`;
  const txn: MockTxn = {
    orderId,
    status: ok ? "SUCCESS" : "FAILED",
    amount: link.amount,
    txnId: `2026${digits(16)}`,
    paymentMode: "UPI",
    txnDate: paytmDate(),
  };
  txns.set(orderId, txn);
  if (ok) link.paid = true;

  const params: Record<string, string> = {
    MID: merchantMid(),
    ORDERID: orderId,
    TXNID: txn.txnId,
    TXNAMOUNT: link.amount.toFixed(2),
    CURRENCY: "INR",
    STATUS: ok ? "TXN_SUCCESS" : "TXN_FAILURE",
    RESPCODE: ok ? "01" : "227",
    RESPMSG: ok ? "Txn Success" : "Your payment has been declined by your bank.",
    PAYMENTMODE: "UPI",
    TXNDATE: txn.txnDate,
    GATEWAYNAME: "PPBLC",
    BANKNAME: "Paytm Payments Bank",
    BANKTXNID: digits(12),
    MERC_UNQ_REF: link.linkId,
    LINKNOTES: link.reference,
    LINKDESCRIPTION: link.description,
    CUSTID: link.customerId ?? "",
    // Mock-only extra (real Paytm does not send a payer name): the name typed on the cashier page.
    ...(payerName?.trim() ? { PAYERNAME: payerName.trim().slice(0, 60) } : {}),
  };
  const webhookPayload = { ...params, CHECKSUMHASH: await signParams(params) } as LinkWebhookPayload;

  // Paytm sends key/value pairs (S2S); we send form-urlencoded like it does.
  const res = await fetch(`${selfBaseUrl()}/paytm/webhook/link`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(webhookPayload).toString(),
  });
  return { orderId, webhookStatus: res.status, webhookResponse: await res.json().catch(() => null), webhookPayload };
}
