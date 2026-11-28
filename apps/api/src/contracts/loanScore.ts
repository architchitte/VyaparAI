import { z } from "zod";
import { isoMonth, level, money } from "./common";

export const loanScoreResponse = z.object({
  /** 0–100. */
  score: z.number().int().min(0).max(100),
  label: z.enum(["Excellent", "Good", "Fair", "Weak"]),
  labelHi: z.string(),
  eligibleAmount: money,
  factors: z.array(z.object({
    name: z.string(),
    nameHi: z.string(),
    value: z.string(),
    level,
    explanation: z.string(),
  })),
  /** Last 12 IST calendar months, oldest first; the current month is month-to-date. */
  monthlyIncome: z.array(z.object({ month: isoMonth, amount: money })),
  tip: z.string(),
});

export type LoanScoreResponse = z.infer<typeof loanScoreResponse>;
