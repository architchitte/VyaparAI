import { Router } from "express";
import { z } from "zod";
import { ok, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getBriefing, getBriefingAudio } from "../services/briefing";

/** Evening voice briefing (docs/api.md, contracts/briefing.ts). */
export const briefingRouter = Router();

const query = z.object({ refresh: z.enum(["true", "false"]).optional() });

briefingRouter.get("/briefing/today", async (req, res) => {
  const { refresh } = parseQuery(req, query);
  ok(res, await getBriefing(currentMerchant(res), { refresh: refresh === "true" }));
});

briefingRouter.get("/briefing/today/audio", async (_req, res) => {
  ok(res, await getBriefingAudio(currentMerchant(res)));
});
