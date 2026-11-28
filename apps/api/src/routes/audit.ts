import { Router } from "express";
import { z } from "zod";
import { ok, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { listAudit } from "../services/auditLog";

export const auditRouter = Router();

const query = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().positive().optional(),
});

auditRouter.get("/audit", async (req, res) => {
  ok(res, { entries: await listAudit(currentMerchant(res).id, parseQuery(req, query)) });
});
