import type { Queryable } from "../../lib/db";

export const PROPOSAL_TYPES = ["udhaar_reminder", "winback_offer", "restock_order", "loan_nudge", "payment_followup", "clearance_offer"] as const;
export type ProposalType = (typeof PROPOSAL_TYPES)[number];

export const PROPOSAL_STATUSES = [
  "pending", "approved", "rejected", "sent", "done", "failed", "undone", "won_back",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** A proposal as executors see it (already approved, payload includes merchant edits). */
export type ProposalRecord = {
  id: string;
  merchantId: string;
  type: ProposalType;
  customerId: string | null;
  supplierId: string | null;
  payload: Record<string, unknown>;
  reason: string;
  status: ProposalStatus;
  approvedAt: Date | null;
  executedAt: Date | null;
};

export type ExecutionResult = {
  /** Final status after a successful run. */
  status: "sent" | "done";
  /** Saved into the audit row (and merged into payload.execution). */
  details: Record<string, unknown>;
  /** Merged into proposals.payload (e.g. the final message text, the real offer amount). */
  payloadPatch?: Record<string, unknown>;
};

export type UndoResult = { details: Record<string, unknown> };

export interface Executor {
  execute(proposal: ProposalRecord): Promise<ExecutionResult>;
  /** Runs inside the undo transaction: use `db` so the undo commits together with status "undone". */
  undo(proposal: ProposalRecord, db: Queryable): Promise<UndoResult>;
}
