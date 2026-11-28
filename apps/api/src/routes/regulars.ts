import { Router } from "express";
import { regularsProposeBody, regularsProposeResponse, regularsResponse } from "../contracts/regulars";
import { okStub, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { stubProposeRegulars, stubRegulars } from "../services/stubs/regulars";

/** Regulars Radar. STUB: fixture data in the final shape (docs/api.md), meta.stub = true. */
export const regularsRouter = Router();

regularsRouter.get("/regulars", (_req, res) => {
  okStub(res, regularsResponse.parse(stubRegulars(currentMerchant(res).shopName)));
});

regularsRouter.post("/regulars/propose", (req, res) => {
  const { customerIds } = parseBody(req, regularsProposeBody);
  okStub(res, regularsProposeResponse.parse(stubProposeRegulars(customerIds)), 201);
});
