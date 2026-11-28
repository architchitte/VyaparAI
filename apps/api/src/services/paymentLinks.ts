/**
 * Payment links (Paytm, or the mock cashier when MOCK_PAYTM=true). Creating a link neither spends
 * money nor messages anyone, so it does not need a proposal; SENDING it to a customer does
 * (the udhaar_reminder / winback_offer executors call createLink after approval).
 */
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { logAudit, type AuditActor } from "../lib/audit";
import { getDb } from "../lib/db";
import { AppError, notFound } from "../lib/errors";
import { createPaymentLink, PaytmError, type LinkPurpose } from "../lib/paytm";

export type CreateLinkRequest = {
  amount: number;
  purpose: LinkPurpose;
  description: string;
  customerId?: string | null;
  proposalId?: string | null;
};

export type PaymentLinkView = {
  id: string;
  paytmLinkId: string;
  shortUrl: string;
  orderId: string;
  amount: number;
  purpose: LinkPurpose;
  description: string;
  customerId: string | null;
  proposalId: string | null;
  provider: "paytm" | "mock";
  status: string;
};

export async function createLink(merchantId: string, req: CreateLinkRequest, actor: AuditActor = "merchant"): Promise<PaymentLinkView> {
  const db = getDb();
  let customer: { id: string; name: string; phone: string | null } | undefined;
  if (req.customerId) {
    [customer] = await db<{ id: string; name: string; phone: string | null }[]>`
      select id, name, phone from customers where merchant_id = ${merchantId} and id = ${req.customerId}`;
    if (!customer) throw notFound("Customer");
  }
  if (req.proposalId) {
    const [p] = await db`select 1 from proposals where merchant_id = ${merchantId} and id = ${req.proposalId}`;
    if (!p) throw notFound("Proposal");
  }

  const id = randomUUID();
  let link;
  try {
    link = await createPaymentLink({
      amount: req.amount,
      purpose: req.purpose,
      description: req.description,
      reference: id,
      customerId: customer?.id,
      customerName: customer?.name,
      customerMobile: customer?.phone,
    });
  } catch (err) {
    if (err instanceof PaytmError) throw new AppError(502, "PAYTM_ERROR", err.message);
    throw err;
  }

  await db.begin(async (tx) => {
    await tx`
      insert into payment_links (id, merchant_id, customer_id, purpose, amount, paytm_link_id, short_url, long_url,
                                 status, proposal_id, description, provider)
      values (${id}, ${merchantId}, ${customer?.id ?? null}, ${req.purpose}, ${req.amount}, ${link.linkId}, ${link.shortUrl},
              ${link.longUrl}, 'issued', ${req.proposalId ?? null}, ${req.description}, ${link.provider})`;
    await logAudit(merchantId, actor, "payment_link_created", "payment_link", id, {
      amount: req.amount, purpose: req.purpose, customer_name: customer?.name ?? null, provider: link.provider,
      proposal_id: req.proposalId ?? null, paytm_link_id: link.linkId,
    }, tx);
  });

  return {
    id, paytmLinkId: link.linkId, shortUrl: link.shortUrl, orderId: link.orderId, amount: req.amount, purpose: req.purpose,
    description: req.description, customerId: customer?.id ?? null, proposalId: req.proposalId ?? null,
    provider: link.provider, status: "issued",
  };
}

/** QR code (PNG data URL) for a link, for the demo projector page and the app. */
export function qrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { width: 520, margin: 1, errorCorrectionLevel: "M", color: { dark: "#0B1F1D", light: "#FFFFFF" } });
}
