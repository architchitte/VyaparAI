/**
 * Executor registry.
 *
 * SAFETY RULE: executors are the only code that spends money or messages a customer, so
 * they may run ONLY after the merchant approved a proposal, and only through
 * services/proposals.ts (approveProposal / undoProposal), which also writes the audit trail.
 * Routes, jobs and AI code must never call an executor; they call createProposal() instead.
 *
 * Enforced in code: claimExecutors() hands out the registry exactly once, and
 * services/proposals.ts claims it when it loads. Any second caller throws at startup.
 * `npm run smoke` also fails if any file outside services/executors and
 * services/proposals.ts imports from services/executors.
 */
import { clearanceOfferExecutor } from "./clearanceOffer";
import { loanNudgeExecutor } from "./loanNudge";
import { paymentFollowupExecutor } from "./paymentFollowup";
import { restockOrderExecutor } from "./restockOrder";
import type { Executor, ProposalType } from "./types";
import { udhaarReminderExecutor } from "./udhaarReminder";
import { winbackOfferExecutor } from "./winbackOffer";

const registry: Readonly<Record<ProposalType, Executor>> = Object.freeze({
  udhaar_reminder: udhaarReminderExecutor,
  winback_offer: winbackOfferExecutor,
  restock_order: restockOrderExecutor,
  loan_nudge: loanNudgeExecutor,
  payment_followup: paymentFollowupExecutor,
  clearance_offer: clearanceOfferExecutor,
});

let claimedBy: string | undefined;

/** Called once, by services/proposals.ts. */
export function claimExecutors(owner: string): Readonly<Record<ProposalType, Executor>> {
  if (claimedBy) {
    throw new Error(`Executors already claimed by ${claimedBy}; ${owner} may not run executors directly`);
  }
  claimedBy = owner;
  return registry;
}
