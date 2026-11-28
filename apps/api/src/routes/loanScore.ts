import { Router } from "express";
import { loanScoreResponse } from "../contracts/loanScore";
import { okStub } from "../lib/http";
import { stubLoanScore } from "../services/stubs/loanScore";

/** Loan readiness score. STUB: fixture data in the final shape (docs/api.md), meta.stub = true. */
export const loanScoreRouter = Router();

loanScoreRouter.get("/loan-score", (_req, res) => {
  okStub(res, loanScoreResponse.parse(stubLoanScore()));
});
