import { Router } from "express";
import { z } from "zod";
import { ok, parseQuery } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { getLoanScore } from "../services/loanScore";

/** Loan readiness score (docs/api.md, contracts/loanScore.ts). Cached 1 hour; ?refresh=true recomputes. */
export const loanScoreRouter = Router();

const query = z.object({ refresh: z.enum(["true", "false"]).optional() });

loanScoreRouter.get("/loan-score", async (req, res) => {
  const { refresh } = parseQuery(req, query);
  ok(res, await getLoanScore(currentMerchant(res).id, { refresh: refresh === "true" }));
});
