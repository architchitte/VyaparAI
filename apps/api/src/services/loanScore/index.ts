/**
 * Loan readiness score (feature 7). Inputs: the shop's own SUCCESS payments (per IST day) and its
 * overdue udhaar from the khata service. Pure features.ts + scorecard.ts do the math; each
 * computation is saved to loan_scores (features + points + what-if) and reused for 1 hour.
 * FAIRNESS: only cash-flow data, never name, gender, religion, caste, location or personal attributes.
 */
import type { LoanScoreResponse } from "../../contracts/loanScore";
import { logAudit } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { istDate, startOfDay } from "../../lib/time";
import { getKhataOverview } from "../khata";
import { buildLoanScore, type StoredLoanScore } from "./build";
import { computeFeatures } from "./features";

export { LOAN_DISCLAIMER, type StoredLoanScore } from "./build";

export const LOAN_SCORE_CACHE_MINUTES = 60;
/** Enough history for 12 calendar months and 26 weeks. */
const HISTORY_DAYS = 400;

async function loadInputs(merchantId: string, now: Date) {
  const db = getDb();
  const [rows, khata] = await Promise.all([
    db<{ d: string; amount: number }[]>`
      select to_char((paid_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d, sum(amount) as amount
      from transactions
      where merchant_id = ${merchantId} and status = 'SUCCESS' and not undone and source <> 'cash' and paid_at >= ${startOfDay(HISTORY_DAYS, now)} and paid_at <= ${now}
      group by 1`,
    getKhataOverview(merchantId, { sort: "oldest" }),
  ]);
  const daily = new Map(rows.map((r) => [r.d, Number(r.amount)]));
  // same rule as the khata screen's "purana" flag (daysOverdue > 15)
  const overdueUdhaar = khata.customers.filter((c) => c.isOld).reduce((s, c) => s + c.balance, 0);
  return { daily, overdueUdhaar };
}

/** GET /loan-score: the latest computation if < 1 hour old (unless refresh), else compute + save. */
export async function getLoanScore(merchantId: string, opts: { refresh?: boolean } = {}): Promise<LoanScoreResponse> {
  const db = getDb();
  if (!opts.refresh) {
    const [cached] = await db<{ features: StoredLoanScore }[]>`
      select features from loan_scores
      where merchant_id = ${merchantId} and computed_at > now() - make_interval(mins => ${LOAN_SCORE_CACHE_MINUTES})
      order by computed_at desc limit 1`;
    if (cached?.features?.version === 1) return cached.features.response;
  }

  const now = new Date();
  const { daily, overdueUdhaar } = await loadInputs(merchantId, now);
  const stored = buildLoanScore(computeFeatures({ today: istDate(now), daily, overdueUdhaar }));
  const explanation = `${stored.response.score}/100 ${stored.response.label}: ${stored.points.map((p) => `${p.key} ${p.points}/${p.max}`).join(", ")}. ${stored.response.tip}`;

  await db.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into loan_scores (merchant_id, score, features, explanation)
      values (${merchantId}, ${stored.response.score}, ${tx.json(stored as never)}, ${explanation})
      returning id`;
    await logAudit(merchantId, "system", "loan_score_computed", "loan_score", row!.id, {
      score: stored.response.score, eligible_amount: stored.eligibleAmount,
    }, tx);
  });
  return stored.response;
}
