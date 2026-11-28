import { Router } from "express";
import { remindAllResponse, remindResponse } from "../contracts/reminders";
import { okStub, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { stubRemind, stubRemindAll } from "../services/stubs/reminders";

/**
 * Merchant-initiated udhaar reminders (the tap is the merchant's approval).
 * STUB: reads the real khata, sends nothing, creates no proposal; meta.stub = true.
 */
export const remindersRouter = Router();

remindersRouter.post("/khata/remind-all", async (_req, res) => {
  okStub(res, remindAllResponse.parse(await stubRemindAll(currentMerchant(res))));
});

remindersRouter.post("/khata/:customerId/remind", async (req, res) => {
  okStub(res, remindResponse.parse(await stubRemind(currentMerchant(res), uuidParam(req, "customerId"))));
});
