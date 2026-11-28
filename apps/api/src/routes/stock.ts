import { Router } from "express";
import { ok } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { listStock } from "../services/stock";

export const stockRouter = Router();

stockRouter.get("/stock", async (_req, res) => {
  ok(res, await listStock(currentMerchant(res).id));
});
