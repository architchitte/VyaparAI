import { Router } from "express";
import { z } from "zod";
import { ok, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { askShopAssistant } from "../services/assistant";

export const assistantRouter = Router();

assistantRouter.post("/assistant/ask", async (req, res) => {
  const body = parseBody(req, z.object({ question: z.string().trim().min(1).max(500) }));
  ok(res, await askShopAssistant(currentMerchant(res), body.question));
});
