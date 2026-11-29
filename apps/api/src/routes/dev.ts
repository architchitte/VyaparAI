import { Router } from "express";
import { z } from "zod";
import { logAudit } from "../lib/audit";
import { getDb } from "../lib/db";
import { AppError, notFound } from "../lib/errors";
import { ok, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { emitToMerchant } from "../lib/realtime";
import { modeView, setFlags, setJobsPaused } from "../lib/runtimeFlags";
import { istDate, minutesAgo } from "../lib/time";
import { JOB_NAMES, runJob, type JobName } from "../services/jobs";
import { dispatchDue } from "../services/messageQueue";
import { createProposal } from "../services/proposals";
import { scheduleRagReindex } from "../services/rag/indexer";
import { onTransactionCreated } from "../services/regulars";
import { toPaymentView, type TransactionDbRow } from "../services/transactions";

/**
 * Development / demo helpers. Mounted when NODE_ENV !== "production" or DEMO_MODE=true, and every
 * request needs header x-admin-token = DEV_ADMIN_TOKEN (lib/devAccess.ts, applied in app.ts).
 */
export const devRouter = Router();

/** Panic switches: current MOCK_* values (runtime overrides vs .env). */
devRouter.get("/dev/mode", (_req, res) => {
  ok(res, modeView());
});

/** Flip MOCK_* flags without a restart, e.g. { "mockPaytm": true } when Paytm staging fails on stage. */
devRouter.post("/dev/mode", (req, res) => {
  const body = parseBody(req, z.object({
    mockPaytm: z.boolean().optional(),
    mockWhatsapp: z.boolean().optional(),
    mockVoice: z.boolean().optional(),
    mockLlm: z.boolean().optional(),
    pauseJobs: z.boolean().optional(),
  }).strict());
  const { pauseJobs, ...flagPatch } = body;
  const changed: string[] = setFlags(flagPatch);
  if (pauseJobs !== undefined && setJobsPaused(pauseJobs)) changed.push("pauseJobs");
  ok(res, { ...modeView(), changed });
});

devRouter.post("/dev/proposals/test", async (req, res) => {
  const body = parseBody(req, z.object({ offerAmount: z.number().positive().default(10) }));
  const proposal = await createProposal({
    merchantId: currentMerchant(res).id,
    type: "winback_offer",
    customerId: null,
    payload: { offer_amount: body.offerAmount, message: `TEST: ₹${body.offerAmount} की छूट (smoke test)`, test: true },
    reason: "Smoke test proposal (dev only)",
    priority: 0,
  });
  ok(res, proposal, 201);
});

/** Run a detection job now for this merchant: udhaarScan | regularsScan. */
devRouter.post("/dev/jobs/:name/run", async (req, res) => {
  const name = String(req.params.name);
  if (!JOB_NAMES.includes(name as JobName)) {
    throw new AppError(404, "UNKNOWN_JOB", `Unknown job ${name}; use one of ${JOB_NAMES.join(", ")}`);
  }
  ok(res, await runJob(name as JobName, currentMerchant(res)));
});

/** Send every due queued WhatsApp message now (normally every 5 s). */
devRouter.post("/dev/messages/dispatch", async (_req, res) => {
  ok(res, { handled: await dispatchDue() });
});

/** A customer walks in and pays (SUCCESS transaction, source "mock") → triggers onTransactionCreated. */
devRouter.post("/dev/simulate-visit", async (req, res) => {
  const merchantId = currentMerchant(res).id;
  const body = parseBody(req, z.object({ customerId: z.uuid(), amount: z.number().positive().max(100_000).default(150) }));
  const db = getDb();
  const txn = await db.begin(async (tx) => {
    const [customer] = await tx<{ name: string }[]>`select name from customers where merchant_id = ${merchantId} and id = ${body.customerId}`;
    if (!customer) throw notFound("Customer");
    const [row] = await tx<TransactionDbRow[]>`
      insert into transactions (merchant_id, customer_id, payer_name, amount, status, source, payment_mode, paid_at)
      values (${merchantId}, ${body.customerId}, ${customer.name}, ${body.amount}, 'SUCCESS', 'mock', 'UPI', now())
      returning id, customer_id, payer_name, amount, paid_at, payment_mode, source, status, paytm_order_id, ${customer.name}::text as customer_name`;
    await logAudit(merchantId, "system", "payment_received", "transaction", row!.id, {
      amount: body.amount, customer_name: customer.name, simulated: true,
    }, tx);
    return row!;
  });
  const view = toPaymentView(txn);
  emitToMerchant(merchantId, "payment:new", { transaction: view, displayName: view.name, minutesAgo: minutesAgo(txn.paid_at), verified: false, purpose: "visit" });
  scheduleRagReindex(merchantId, { date: istDate(txn.paid_at), customerId: body.customerId });
  const wonBack = await onTransactionCreated(merchantId, { id: txn.id, customerId: body.customerId, status: "SUCCESS", amount: body.amount });
  ok(res, { transaction: view, wonBack }, 201);
});
