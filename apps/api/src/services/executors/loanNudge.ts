import type { Executor } from "./types";

/**
 * Loan readiness nudge (e.g. "your score qualifies, apply?").
 * STUB — a later task starts the loan application flow.
 * Do not import this file outside services/executors (see index.ts).
 */
export const loanNudgeExecutor: Executor = {
  async execute() {
    return { status: "done", details: { stub: true } };
  },
  async undo() {
    return { details: { stub: true } };
  },
};
