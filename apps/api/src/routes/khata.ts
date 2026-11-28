import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { createKhataEntry, getCustomerKhata, getKhataOverview, undoKhataEntry } from "../services/khata";

export const khataRouter = Router();

const overviewQuery = z.object({
  sort: z.enum(["oldest", "highest"]).default("oldest"),
  search: z.string().trim().max(80).optional(),
});

khataRouter.get("/khata", async (req, res) => {
  ok(res, await getKhataOverview(currentMerchant(res).id, parseQuery(req, overviewQuery)));
});

khataRouter.get("/khata/:customerId", async (req, res) => {
  ok(res, await getCustomerKhata(currentMerchant(res).id, uuidParam(req, "customerId")));
});

const entryBody = z.object({
  customerId: z.uuid(),
  type: z.enum(["credit", "payment"]),
  amount: z.number().positive().max(1_000_000).multipleOf(0.01),
  note: z.string().trim().max(200).optional(),
  source: z.enum(["voice", "manual"]).default("manual"),
});

khataRouter.post("/khata/entries", async (req, res) => {
  ok(res, await createKhataEntry(currentMerchant(res).id, parseBody(req, entryBody)), 201);
});

khataRouter.post("/khata/entries/:id/undo", async (req, res) => {
  ok(res, await undoKhataEntry(currentMerchant(res).id, uuidParam(req, "id")));
});
