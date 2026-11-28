import { Router } from "express";
import { regularsProposeBody, regularsProposeResponse, regularsResponse } from "../contracts/regulars";
import { ok, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getRegulars, proposeWinbacks } from "../services/regulars";

/** Regulars Radar (docs/api.md). Proposals only: nothing is sent until the merchant approves. */
export const regularsRouter = Router();

regularsRouter.get("/regulars", async (_req, res) => {
  ok(res, regularsResponse.parse(await getRegulars(currentMerchant(res))));
});

regularsRouter.post("/regulars/propose", async (req, res) => {
  const { customerIds } = parseBody(req, regularsProposeBody);
  const result = await proposeWinbacks(currentMerchant(res), { customerIds, createdBy: "merchant" });
  ok(res, regularsProposeResponse.parse({ proposalIds: result.proposalIds }), 201);
});
