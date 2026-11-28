import { Router } from "express";
import { z } from "zod";
import { getDb } from "../lib/db";
import { AppError, notFound } from "../lib/errors";
import { ok, parseBody } from "../lib/http";
import { completeMockPayment, getMockLink } from "../lib/paytm/mock";
import { mockCashierPage } from "../pages/mockCashier";

/** The mock "Paytm cashier". Mounted only when MOCK_PAYTM=true. */
export const mockPaytmRouter = Router();

async function shopFor(linkId: string) {
  const [row] = await getDb()<{ shop_name: string; status: string }[]>`
    select m.shop_name, l.status from payment_links l join merchants m on m.id = l.merchant_id
    where l.paytm_link_id = ${linkId} and l.provider = 'mock'`;
  return row;
}

mockPaytmRouter.get("/mock-paytm/pay/:linkId", async (req, res) => {
  const linkId = String(req.params.linkId);
  const link = getMockLink(linkId);
  const shop = await shopFor(linkId);
  if (!link || !shop) throw notFound("Mock payment link (the mock store resets when the API restarts)");
  res.type("html").send(mockCashierPage({
    shopName: shop.shop_name, amount: link.amount, description: link.description, linkId, paid: link.paid || shop.status === "paid",
  }));
});

const completeBody = z.object({
  outcome: z.enum(["success", "failure"]),
  payerName: z.string().trim().max(60).optional(),
});

mockPaytmRouter.post("/mock-paytm/pay/:linkId/complete", async (req, res) => {
  const body = parseBody(req, completeBody);
  let result;
  try {
    result = await completeMockPayment(String(req.params.linkId), body.outcome, body.payerName);
  } catch (err) {
    throw new AppError(409, "MOCK_PAYMENT_REJECTED", err instanceof Error ? err.message : String(err));
  }
  if (result.webhookStatus >= 400) {
    const message = (result.webhookResponse as { error?: { message?: string } } | null)?.error?.message ?? `webhook HTTP ${result.webhookStatus}`;
    throw new AppError(502, "WEBHOOK_FAILED", message);
  }
  // webhookPayload is returned so tests can replay it (duplicate / tampered webhooks).
  ok(res, result);
});
