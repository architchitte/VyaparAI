import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { createLink, qrDataUrl } from "../services/paymentLinks";

export const paymentLinksRouter = Router();

const amount = z.number().min(1).max(100_000).multipleOf(0.01);

const linkBody = z.object({
  amount,
  purpose: z.enum(["udhaar", "offer", "other"]),
  description: z.string().trim().min(3).max(30).default("VyaparAI payment"),
  customerId: z.uuid().optional(),
  proposalId: z.uuid().optional(),
});

/** Create a payment link (udhaar / offer / other) and its QR. */
paymentLinksRouter.post("/payments/links", async (req, res) => {
  const link = await createLink(currentMerchant(res).id, parseBody(req, linkBody));
  ok(res, { ...link, qrDataUrl: await qrDataUrl(link.shortUrl) }, 201);
});

/** Demo: a "VyaparAI demo" link with a QR for the projector page. */
paymentLinksRouter.post("/payments/demo-link", async (req, res) => {
  const body = parseBody(req, z.object({ amount: amount.default(50) }));
  const link = await createLink(currentMerchant(res).id, { amount: body.amount, purpose: "other", description: "VyaparAI demo" });
  ok(res, { ...link, qrDataUrl: await qrDataUrl(link.shortUrl) }, 201);
});

/** Counter QR for quick desk payments: GET /payments/counter-qr?amount=50 → { qrDataUrl, url } */
paymentLinksRouter.get("/payments/counter-qr", async (req, res) => {
  const q = parseQuery(req, z.object({ amount: z.coerce.number().min(1).max(100_000).default(50) }));
  const link = await createLink(currentMerchant(res).id, { amount: q.amount, purpose: "other", description: "Counter QR" });
  ok(res, { qrDataUrl: await qrDataUrl(link.shortUrl), url: link.shortUrl });
});
