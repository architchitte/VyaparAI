import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { PROPOSAL_STATUSES, PROPOSAL_TYPES } from "../services/executors/types";
import { editsSchema } from "../services/proposalPayloads";
import { approveProposal, getProposal, listProposals, rejectProposal, undoProposal } from "../services/proposals";

// Routes only ask the proposals service to approve / reject / undo.
// They never call executors (see services/executors/index.ts).
export const proposalsRouter = Router();

const listQuery = z.object({
  status: z.enum([...PROPOSAL_STATUSES, "history"] as [string, ...string[]]).optional() as z.ZodType<
    (typeof PROPOSAL_STATUSES)[number] | "history" | undefined
  >,
  type: z.enum(PROPOSAL_TYPES).optional(),
  category: z.enum(["stock_order", "festive_restock", "udhaar", "payment", "clearance"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

proposalsRouter.get("/proposals", async (req, res) => {
  ok(res, { proposals: await listProposals(currentMerchant(res).id, parseQuery(req, listQuery)) });
});

proposalsRouter.get("/proposals/:id", async (req, res) => {
  ok(res, await getProposal(currentMerchant(res).id, uuidParam(req, "id")));
});

proposalsRouter.post("/proposals/:id/approve", async (req, res) => {
  const body = parseBody(req, z.object({ edits: editsSchema.optional() }));
  ok(res, await approveProposal(currentMerchant(res), uuidParam(req, "id"), body.edits));
});

proposalsRouter.post("/proposals/:id/reject", async (req, res) => {
  const body = parseBody(req, z.object({ reason: z.string().trim().max(300).optional() }));
  ok(res, await rejectProposal(currentMerchant(res).id, uuidParam(req, "id"), body.reason));
});

proposalsRouter.post("/proposals/:id/undo", async (req, res) => {
  ok(res, await undoProposal(currentMerchant(res).id, uuidParam(req, "id")));
});
