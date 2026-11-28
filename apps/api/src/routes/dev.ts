import { Router } from "express";
import { z } from "zod";
import { ok, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { createProposal } from "../services/proposals";

/** Development-only helpers. Mounted only when NODE_ENV !== "production". */
export const devRouter = Router();

devRouter.post("/dev/proposals/test", async (req, res) => {
  const body = parseBody(req, z.object({ offerAmount: z.number().positive().default(10) }));
  const proposal = await createProposal({
    merchantId: currentMerchant(res).id,
    type: "winback_offer",
    customerId: null,
    payload: { offer_amount: body.offerAmount, message: `TEST: ₹${body.offerAmount} की छूट (smoke test)`, test: true },
    reason: "Smoke test proposal (dev only)",
    priority: 0,
  });
  ok(res, proposal, 201);
});
