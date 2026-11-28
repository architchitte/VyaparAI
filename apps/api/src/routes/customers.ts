import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { createCustomer, searchCustomers } from "../services/customers";

export const customersRouter = Router();

customersRouter.get("/customers/search", async (req, res) => {
  const q = parseQuery(req, z.object({ name: z.string().trim().min(1).max(80) }));
  ok(res, { candidates: await searchCustomers(currentMerchant(res).id, q.name) });
});

const createBody = z.object({
  name: z.string().trim().min(1).max(80),
  phone: z
    .string()
    .transform((p) => p.replace(/\D/g, ""))
    .pipe(z.string().regex(/^(91)?\d{10}$/, "phone must be 10 digits, optionally with 91"))
    .transform((p) => (p.length === 10 ? `91${p}` : p))
    .optional(),
  language: z.enum(["hi", "en", "mr"]).default("hi"),
});

customersRouter.post("/customers", async (req, res) => {
  ok(res, await createCustomer(currentMerchant(res).id, parseBody(req, createBody)), 201);
});
