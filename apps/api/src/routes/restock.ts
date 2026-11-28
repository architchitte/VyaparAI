import { Router } from "express";
import { restockProposeBody, restockProposeResponse, restockResponse } from "../contracts/restock";
import { ok, parseBody, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getRestock, proposeRestock } from "../services/restock";
import { markReceived } from "../services/restock/received";

/** Festival-aware restock (feature 5). Quantities come from services/restock/engine.ts only. */
export const restockRouter = Router();

restockRouter.get("/restock", async (_req, res) => {
  ok(res, restockResponse.parse(await getRestock(currentMerchant(res).id)));
});

restockRouter.post("/restock/propose", async (req, res) => {
  const { items } = parseBody(req, restockProposeBody);
  ok(res, restockProposeResponse.parse(await proposeRestock(currentMerchant(res), items)), 201);
});

/** The supplier delivered a sent order: stock += qty, on order −= qty, proposal "done". */
restockRouter.post("/restock/:proposalId/received", async (req, res) => {
  ok(res, await markReceived(currentMerchant(res).id, uuidParam(req, "proposalId")));
});
