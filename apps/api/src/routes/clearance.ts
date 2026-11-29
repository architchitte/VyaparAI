import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getBatches, getClearance, proposeClearance } from "../services/clearance";

/** Batches on the shelf + aged-stock discount offers (proposals only; sending needs approval). */
export const clearanceRouter = Router();

clearanceRouter.get("/inventory/batches", async (req, res) => {
  const q = parseQuery(req, z.object({ itemId: z.uuid().optional() }));
  ok(res, await getBatches(currentMerchant(res).id, q.itemId));
});

clearanceRouter.get("/clearance", async (_req, res) => {
  ok(res, await getClearance(currentMerchant(res).id));
});

const proposeBody = z.object({ itemIds: z.array(z.uuid()).min(1).max(50).optional() }).strict();

clearanceRouter.post("/clearance/propose", async (req, res) => {
  const body = parseBody(req, proposeBody);
  const r = await proposeClearance(currentMerchant(res), { itemIds: body.itemIds, createdBy: "merchant" });
  ok(res, { created: r.created, updated: r.updated, skipped: r.skipped }, 201);
});
