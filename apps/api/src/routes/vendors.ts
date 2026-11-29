import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { createVendor, deleteVendor, listVendors, updateVendor } from "../services/vendors";

export const vendorsRouter = Router();

const phoneField = z
  .string()
  .trim()
  .transform((p) => p.replace(/\D/g, ""))
  .pipe(z.string().regex(/^(91)?\d{10}$/, "phone must be 10 digits, optionally with 91"))
  .transform((p) => (p.length === 10 ? `91${p}` : p));

const createBody = z.object({
  name: z.string().trim().min(1).max(100),
  phone: phoneField.nullable().optional(),
  language: z.enum(["hi", "mr", "en"]).default("hi"),
  leadDays: z.coerce.number().int().min(1).max(30).default(2),
});

const patchBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    phone: phoneField.nullable().optional(),
    language: z.enum(["hi", "mr", "en"]).optional(),
    leadDays: z.coerce.number().int().min(1).max(30).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Send at least one field to update");

vendorsRouter.get("/vendors", async (_req, res) => {
  ok(res, await listVendors(currentMerchant(res).id));
});

vendorsRouter.post("/vendors", async (req, res) => {
  ok(res, await createVendor(currentMerchant(res).id, parseBody(req, createBody)), 201);
});

vendorsRouter.patch("/vendors/:id", async (req, res) => {
  ok(res, await updateVendor(currentMerchant(res).id, uuidParam(req, "id"), parseBody(req, patchBody)));
});

vendorsRouter.delete("/vendors/:id", async (req, res) => {
  ok(res, await deleteVendor(currentMerchant(res).id, uuidParam(req, "id")));
});
