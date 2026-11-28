/** Assemble one loan score (pure): scorecard + what-if + wording. Saved as loan_scores.features. */
import type { LoanScoreResponse } from "../../contracts/loanScore";
import { factorRows, tipText } from "./explain";
import type { LoanFeatures } from "./features";
import { eligibleAmount, scoreFeatures, whatIf, type ScoreResult, type WhatIf } from "./scorecard";

export const LOAN_DISCLAIMER = "Indicative estimate, not a loan offer.";

/** What loan_scores.features holds (smoke-p4 re-runs the scorecard on it). */
export type StoredLoanScore = {
  version: 1;
  features: LoanFeatures;
  points: ScoreResult["factors"];
  whatIf: Pick<WhatIf, "key" | "improved" | "newScore" | "delta"> | null;
  eligibleAmount: number;
  disclaimer: string;
  response: LoanScoreResponse;
};

export function buildLoanScore(features: LoanFeatures): StoredLoanScore {
  const result = scoreFeatures(features);
  const tip = whatIf(features, result);
  const amount = eligibleAmount(features.avgMonthlyIncome, result.score);
  return {
    version: 1,
    features,
    points: result.factors,
    whatIf: tip,
    eligibleAmount: amount,
    disclaimer: LOAN_DISCLAIMER,
    response: {
      score: result.score,
      label: result.label,
      labelHi: result.labelHi,
      eligibleAmount: amount,
      factors: factorRows(result.factors, features),
      monthlyIncome: features.monthlyIncome,
      tip: tipText(tip, features),
    },
  };
}
