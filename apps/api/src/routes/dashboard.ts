import { Router } from "express";
import { ok } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getDashboardToday } from "../services/dashboard";

export const dashboardRouter = Router();

dashboardRouter.get("/dashboard/today", async (_req, res) => {
  ok(res, await getDashboardToday(currentMerchant(res)));
});
