import { Router } from "express";
import { z } from "zod";
import { ok, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getSummary, getSummaryAudio } from "../services/briefing";

export const summaryRouter = Router();

const query = z.object({ refresh: z.enum(["true", "false"]).optional() });

summaryRouter.get("/summary/today", async (req, res) => {
  const { refresh } = parseQuery(req, query);
  ok(res, await getSummary(currentMerchant(res), { refresh: refresh === "true" }));
});

summaryRouter.get("/summary/today/audio", async (_req, res) => {
  ok(res, await getSummaryAudio(currentMerchant(res)));
});
