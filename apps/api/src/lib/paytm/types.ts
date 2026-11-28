export type LinkPurpose = "udhaar" | "offer" | "other";

export type CreateLinkInput = {
  amount: number;
  purpose: LinkPurpose;
  description: string;
  /** Our payment_links.id; sent as linkNotes so the webhook can be matched even without the link id. */
  reference: string;
  customerId?: string | null;
  customerName?: string | null;
  customerMobile?: string | null;
};

export type CreatedLink = {
  linkId: string;
  shortUrl: string;
  longUrl: string | null;
  /** Order id we asked Paytm to use (linkOrderId). The webhook's ORDERID is the source of truth. */
  orderId: string;
  provider: "paytm" | "mock";
};

export type TxnStatus = {
  found: boolean;
  status: "SUCCESS" | "PENDING" | "FAILED";
  amount: number | null;
  txnId: string | null;
  paymentMode: string | null;
  txnDate: string | null;
  raw: unknown;
};

/** The S2S key/value payload Paytm posts to statusCallbackUrl (fields from the Link Payment Status page). */
export type LinkWebhookPayload = Record<string, string> & {
  MID: string;
  ORDERID: string;
  TXNAMOUNT: string;
  STATUS: string;
  CHECKSUMHASH: string;
};

export class PaytmError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "PaytmError";
  }
}
