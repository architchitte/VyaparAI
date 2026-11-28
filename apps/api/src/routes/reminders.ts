import { Router } from "express";
import { remindAllResponse, remindResponse } from "../contracts/reminders";
import { ok, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { remindAll, remindCustomer } from "../services/reminders";

/**
 * Merchant-initiated udhaar reminders: the tap is the merchant's approval. The proposal is created
 * and approved through services/proposals.ts (audit trail, 10-min undo, WhatsApp grace period).
 */
export const remindersRouter = Router();

remindersRouter.post("/khata/remind-all", async (_req, res) => {
  const result = await remindAll(currentMerchant(res));
  if (result.failed.length) console.warn("[remind-all] skipped:", JSON.stringify(result.failed));
  ok(res, remindAllResponse.parse({ count: result.count, proposalIds: result.proposalIds }));
});

remindersRouter.post("/khata/:customerId/remind", async (req, res) => {
  ok(res, remindResponse.parse(await remindCustomer(currentMerchant(res), uuidParam(req, "customerId"))));
});
