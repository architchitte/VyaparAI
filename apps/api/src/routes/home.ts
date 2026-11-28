import { Router } from "express";
import { ok } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getHomeSummary } from "../services/home";

export const homeRouter = Router();

homeRouter.get("/home/summary", async (_req, res) => {
  ok(res, await getHomeSummary(currentMerchant(res)));
});
