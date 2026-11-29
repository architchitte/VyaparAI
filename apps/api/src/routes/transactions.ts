import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { createPaymentFollowup } from "../services/paymentFollowup";
import { checkPayment } from "../services/payments";
import { listPayments } from "../services/transactions";

export const transactionsRouter = Router();

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.iso.datetime({ offset: true }).optional(),
});

transactionsRouter.get("/transactions", async (req, res) => {
  const q = parseQuery(req, listQuery);
  ok(res, await listPayments(currentMerchant(res).id, { limit: q.limit, before: q.before ? new Date(q.before) : undefined }));
});

const checkQuery = z.object({
  amount: z.coerce.number().positive().max(1_000_000),
  minutes: z.coerce.number().int().min(1).max(180).default(10),
});

transactionsRouter.get("/payments/check", async (req, res) => {
  const q = parseQuery(req, checkQuery);
  ok(res, await checkPayment(currentMerchant(res).id, q.amount, q.minutes));
});

const followupBody = z.object({
  amount: z.coerce.number().positive().max(1_000_000),
  customerName: z.string().trim().min(1).max(100).optional(),
  customerId: z.uuid().optional(),
  phone: z.string().trim().min(10).max(20).optional(),
  channel: z.string().trim().min(1).max(40).optional(),
});

transactionsRouter.post("/payments/followup", async (req, res) => {
  ok(res, await createPaymentFollowup(currentMerchant(res), parseBody(req, followupBody)), 201);
});
