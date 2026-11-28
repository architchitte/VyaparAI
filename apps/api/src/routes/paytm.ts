import { Router } from "express";
import { ok } from "../lib/http";
import { handleLinkWebhook } from "../services/paytmWebhook";

/** Paytm → us (server to server). No merchant header: the link row tells us the merchant. */
export const paytmRouter = Router();

// Paytm posts key/value pairs; accept form-urlencoded (what it sends) and JSON.
paytmRouter.post("/paytm/webhook/link", async (req, res) => {
  const payload = (req.body ?? {}) as Record<string, unknown>;
  const result = await handleLinkWebhook(payload);
  console.log(`paytm webhook: ${result.orderId} ${result.status}${result.duplicate ? " (duplicate, ignored)" : ""}`);
  ok(res, { received: true, ...result });
});
