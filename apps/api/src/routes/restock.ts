import { Router } from "express";
import { restockProposeBody, restockProposeResponse, restockResponse } from "../contracts/restock";
import { ok, parseBody, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { z } from "zod";
import { getRestock, orderFromSupplier, proposeRestock } from "../services/restock";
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

/**
 * Order one item from one vendor NOW (voice "isko Chitte Traders se mangwa do" after "haan"):
 * creates the item if new, approves the order → WhatsApp to the trader is queued.
 */
const orderBody = z.object({
  vendorId: z.uuid(),
  qty: z.number().positive().max(10_000),
  itemId: z.uuid().optional(),
  newItem: z.object({ name: z.string().trim().min(1).max(100), unit: z.string().trim().max(20).optional(), category: z.string().trim().max(40).optional() }).optional(),
}).strict().refine((b) => Boolean(b.itemId) !== Boolean(b.newItem), "Send exactly one of itemId / newItem");

restockRouter.post("/restock/order", async (req, res) => {
  ok(res, await orderFromSupplier(currentMerchant(res), parseBody(req, orderBody)), 201);
});

const receivedBody = z.object({
  items: z.array(z.object({
    itemId: z.uuid(),
    qty: z.coerce.number().positive().max(100_000).optional(),
    unitCost: z.coerce.number().nonnegative().max(1_000_000).optional(),
    newSellPrice: z.coerce.number().positive().max(1_000_000).optional(),
  })).max(100).optional(),
}).default({});

/** The supplier delivered a sent order: stock += qty, updates cost/margin, on order −= qty, proposal "done". */
restockRouter.post("/restock/:proposalId/received", async (req, res) => {
  const { items } = parseBody(req, receivedBody);
  ok(res, await markReceived(currentMerchant(res).id, uuidParam(req, "proposalId"), items));
});
