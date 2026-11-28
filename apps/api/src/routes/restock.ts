import { Router } from "express";
import { restockProposeBody, restockProposeResponse, restockResponse } from "../contracts/restock";
import { okStub, parseBody } from "../lib/http";
import { stubProposeRestock, stubRestock } from "../services/stubs/restock";

/** Festival-aware restock. STUB: fixture data in the final shape (docs/api.md), meta.stub = true. */
export const restockRouter = Router();

restockRouter.get("/restock", (_req, res) => {
  okStub(res, restockResponse.parse(stubRestock()));
});

restockRouter.post("/restock/propose", (req, res) => {
  const { items } = parseBody(req, restockProposeBody);
  okStub(res, restockProposeResponse.parse(stubProposeRestock(items)), 201);
});
