/**
 * Real Paytm Payments client (MOCK_PAYTM=false). JSON APIs, head.signature = checksum of the exact
 * body string sent (paytmchecksum). Field names from paytmpayments.com/docs (Task 5).
 */
import { apiBaseUrl, isLocalBaseUrl } from "../publicUrl";
import { signBody } from "./checksum";
import { merchantMid, paytmHosts } from "./config";
import { PaytmError, type CreateLinkInput, type CreatedLink, type TxnStatus } from "./types";

const TIMEOUT_MS = 8000;

async function postSigned(url: string, body: Record<string, unknown>, head: Record<string, unknown>): Promise<any> {
  const bodyJson = JSON.stringify(body);
  const signature = await signBody(bodyJson);
  // Build the request text by hand so the signed body bytes are exactly the bytes we send.
  const payload = `{"body":${bodyJson},"head":${JSON.stringify({ ...head, signature })}}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new PaytmError(`Paytm request to ${new URL(url).pathname} failed: ${err instanceof Error ? err.message : err}`);
  }
  const json = (await res.json().catch(() => null)) as any;
  if (!res.ok || !json) throw new PaytmError(`Paytm ${new URL(url).pathname} HTTP ${res.status}`);
  return json;
}

/** Link names/descriptions: Paytm rejects special characters (result codes 5005-5007, 5033). */
const clean = (s: string, max: number) => s.replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export async function createPaymentLink(input: CreateLinkInput): Promise<CreatedLink> {
  if (isLocalBaseUrl()) {
    throw new PaytmError("API_BASE_URL is localhost: Paytm cannot reach the webhook. Set it to your cloudflared https URL.");
  }
  const orderId = `VYA${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, "0")}`;
  const description = clean(input.description, 30); // Paytm: 3–30 chars, no special characters
  const body: Record<string, unknown> = {
    mid: merchantMid(),
    linkType: "FIXED",
    // Staging rejects even a space in linkName (5007 "link name contains special character").
    linkName: `VyaparAI${input.purpose.charAt(0).toUpperCase()}${input.purpose.slice(1)}`.replace(/[^A-Za-z0-9]/g, "").slice(0, 64),
    linkDescription: description.length >= 3 ? description : "VyaparAI payment",
    amount: Number(input.amount.toFixed(2)),
    linkOrderId: orderId,
    linkNotes: input.reference,
    statusCallbackUrl: `${apiBaseUrl()}/paytm/webhook/link`,
    singleTransactionOnly: true,
    sendSms: false,
    sendEmail: false,
  };
  if (input.customerName || input.customerMobile || input.customerId) {
    body.customerContact = {
      ...(input.customerName ? { customerName: clean(input.customerName, 64) } : {}),
      ...(input.customerMobile ? { customerMobile: input.customerMobile.replace(/^91/, "").slice(-10) } : {}),
      ...(input.customerId ? { customerId: input.customerId.slice(0, 64) } : {}),
    };
  }

  const json = await postSigned(`${paytmHosts().linkHost}/link/create`, body, {
    tokenType: "AES",
    timestamp: String(Date.now()),
  });
  const info = json.body?.resultInfo;
  if (info?.resultStatus !== "SUCCESS") {
    throw new PaytmError(`Paytm create link failed: ${info?.resultCode ?? "?"} ${info?.resultMessage ?? info?.resultMsg ?? ""}`.trim(), info?.resultCode);
  }
  return {
    linkId: String(json.body.linkId),
    shortUrl: json.body.shortUrl,
    longUrl: json.body.longUrl ?? null,
    orderId,
    provider: "paytm",
  };
}

/**
 * Expire Link API (paytmpayments.com/docs/api/expire-link-api): POST {linkHost}/link/expire,
 * body { mid, linkId }, head { tokenType: "AES", channelId, timestamp, signature }. After this the
 * customer can no longer pay on the link. Throws PaytmError unless resultStatus is SUCCESS.
 */
export async function expirePaymentLink(linkId: string): Promise<void> {
  const json = await postSigned(`${paytmHosts().linkHost}/link/expire`, { mid: merchantMid(), linkId: Number(linkId) }, {
    tokenType: "AES",
    channelId: "WEB",
    timestamp: String(Date.now()),
  });
  const info = json.body?.resultInfo;
  if (info?.resultStatus !== "SUCCESS") {
    throw new PaytmError(`Paytm expire link failed: ${info?.resultCode ?? "?"} ${info?.resultMessage ?? info?.resultMsg ?? ""}`.trim(), info?.resultCode);
  }
}

const STATUS_MAP: Record<string, TxnStatus["status"]> = {
  TXN_SUCCESS: "SUCCESS",
  TXN_FAILURE: "FAILED",
  PENDING: "PENDING",
};

export async function getTransactionStatus(orderId: string): Promise<TxnStatus> {
  const json = await postSigned(`${paytmHosts().statusHost}/v3/order/status`, { mid: merchantMid(), orderId }, {});
  const b = json.body ?? {};
  const resultStatus: string = b.resultInfo?.resultStatus ?? "";
  if (resultStatus === "NO_RECORD_FOUND") {
    return { found: false, status: "PENDING", amount: null, txnId: null, paymentMode: null, txnDate: null, raw: json };
  }
  return {
    found: true,
    status: STATUS_MAP[resultStatus] ?? "PENDING",
    amount: b.txnAmount !== undefined ? Number(b.txnAmount) : null,
    txnId: b.txnId ?? null,
    paymentMode: b.paymentMode ?? null,
    txnDate: b.txnDate ?? null,
    raw: json,
  };
}
