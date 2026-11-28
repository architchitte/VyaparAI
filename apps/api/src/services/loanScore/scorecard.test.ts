import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tipText } from "./explain";
import { computeFeatures, type LoanFeatures } from "./features";
import { eligibleAmount, improve, pointsFor, SCORECARD, scoreFeatures, whatIf } from "./scorecard";
import { buildLoanScore } from "./build";

const base: LoanFeatures = {
  monthlyIncome: [], avgMonthlyIncome: 250_000, steadiness: 0.82, growthPct: 3, activeDays: 0.97, activeDayCount: 87,
  overdueUdhaar: 6_750, udhaarRisk: 0.027,
};
const cfg = (key: string) => SCORECARD.find((c) => c.key === key)!;

describe("scorecard config", () => {
  it("max points add up to 100", () => {
    assert.equal(SCORECARD.reduce((s, c) => s + c.max, 0), 100);
  });
  it("bands never exceed the factor max and are ordered best first", () => {
    for (const c of SCORECARD) {
      assert.ok(c.bands.every((b) => b.points <= c.max), c.key);
      assert.equal(c.bands[0]!.points, c.max, c.key);
      for (let i = 1; i < c.bands.length; i++) assert.ok(c.bands[i]!.points < c.bands[i - 1]!.points, c.key);
    }
  });
});

describe("bands", () => {
  it("higher-is-better thresholds are inclusive", () => {
    assert.equal(pointsFor(cfg("avgMonthlyIncome"), 300_000), 25);
    assert.equal(pointsFor(cfg("avgMonthlyIncome"), 299_999), 20);
    assert.equal(pointsFor(cfg("avgMonthlyIncome"), 10_000), 0);
    assert.equal(pointsFor(cfg("steadiness"), 0.8), 20);
    assert.equal(pointsFor(cfg("growth"), -5), 6);
    assert.equal(pointsFor(cfg("growth"), -40), 0);
    assert.equal(pointsFor(cfg("activeDays"), 1), 20);
  });
  it("udhaarRisk: less risk = more points", () => {
    assert.equal(pointsFor(cfg("udhaarRisk"), 0), 15);
    assert.equal(pointsFor(cfg("udhaarRisk"), 0.027), 12);
    assert.equal(pointsFor(cfg("udhaarRisk"), 0.5), 0);
  });
});

describe("scoreFeatures", () => {
  it("score = sum of factor points, 0–100, label by score", () => {
    const r = scoreFeatures(base);
    assert.equal(r.score, r.factors.reduce((s, f) => s + f.points, 0));
    assert.equal(r.score, 20 + 20 + 9 + 20 + 12);
    assert.equal(r.label, "Excellent"); // 81 ≥ 75
    assert.equal(scoreFeatures({ ...base, avgMonthlyIncome: 0, steadiness: 0, growthPct: -50, activeDays: 0, overdueUdhaar: 1, udhaarRisk: 1 }).score, 0);
  });
  it("labels: ≥75 Excellent, 60–74 Good, 45–59 Fair, <45 Weak", () => {
    const at = (steadiness: number, activeDays: number) => scoreFeatures({ ...base, steadiness, activeDays }).label;
    assert.equal(at(0.82, 0.97), "Excellent");
    assert.equal(at(0.5, 0.97), "Good"); // 20+5+9+20+12 = 66
    assert.equal(at(0.5, 0.5), "Fair"); // 20+5+9+8+12 = 54
    assert.equal(at(0, 0), "Weak"); // 41
  });
  it("level by share of max points", () => {
    const r = scoreFeatures(base);
    assert.equal(r.factors.find((f) => f.key === "growth")!.level, "medium"); // 9/15
    assert.equal(r.factors.find((f) => f.key === "activeDays")!.level, "high");
  });
});

describe("eligibleAmount", () => {
  it("rounds down to ₹5,000 and caps at ₹5,00,000", () => {
    assert.equal(eligibleAmount(250_000, 81), 160_000); // 162,000 → 160,000
    assert.equal(eligibleAmount(10_000_000, 100), 500_000);
    assert.equal(eligibleAmount(4_000, 50), 0);
    assert.equal(eligibleAmount(250_000, 81) % 5_000, 0);
  });
});

describe("what-if", () => {
  it("improves the score and the delta is the re-computed difference", () => {
    const w = whatIf(base)!;
    assert.ok(w);
    assert.ok(w.delta > 0);
    assert.equal(w.newScore, scoreFeatures(w.improved).score);
    assert.equal(w.delta, scoreFeatures(w.improved).score - scoreFeatures(base).score);
  });
  it("starts with the weakest factor (growth 9/15 here)", () => {
    assert.equal(whatIf(base)!.key, "growth");
  });
  it("collecting all overdue udhaar removes the risk", () => {
    const f = improve("udhaarRisk", base)!;
    assert.equal(f.overdueUdhaar, 0);
    assert.equal(f.udhaarRisk, 0);
    assert.equal(improve("udhaarRisk", { ...base, overdueUdhaar: 0, udhaarRisk: 0 }), null);
  });
  it("udhaar tip names the amount and the computed gain", () => {
    // income, steadiness, growth full → udhaar (12/15) is the weakest factor
    const f = { ...base, avgMonthlyIncome: 350_000, steadiness: 0.95, growthPct: 12, udhaarRisk: 0.0193 };
    const w = whatIf(f)!;
    assert.equal(w.key, "udhaarRisk");
    assert.equal(tipText(w, f), `₹6,750 purana udhaar vasool karein — score +${w.delta} ho sakta hai.`);
    assert.equal(w.delta, 3);
  });
  it("ties between equally weak factors prefer collecting udhaar", () => {
    const f = { ...base, growthPct: 12 }; // income, steadiness, udhaar all at 80 %
    const w = whatIf(f)!;
    assert.equal(w.key, "udhaarRisk");
    assert.equal(w.delta, 3);
  });
  it("null when nothing can raise the score", () => {
    const perfect = { ...base, avgMonthlyIncome: 400_000, steadiness: 1, growthPct: 20, activeDays: 1, overdueUdhaar: 0, udhaarRisk: 0 };
    assert.equal(whatIf(perfect), null);
  });
});

describe("computeFeatures", () => {
  // 400 days of ₹10,000/day, every day, ending 2026-11-28
  const today = "2026-11-28";
  const daily = new Map<string, number>();
  for (let i = 0; i < 400; i++) daily.set(new Date(Date.UTC(2026, 10, 28 - i)).toISOString().slice(0, 10), 10_000);
  const f = computeFeatures({ today, daily, overdueUdhaar: 6_750 });

  it("12 months, oldest first, current month-to-date", () => {
    assert.equal(f.monthlyIncome.length, 12);
    assert.equal(f.monthlyIncome[0]!.month, "2025-12");
    assert.equal(f.monthlyIncome[11]!.month, "2026-11");
    assert.equal(f.monthlyIncome[11]!.amount, 280_000); // 28 days
  });
  it("avg of the last 6 full months, flat sales are perfectly steady, all days active", () => {
    assert.equal(f.avgMonthlyIncome, Math.round(((31 + 31 + 30 + 31 + 31 + 30) * 10_000) / 6 * 100) / 100); // May–Oct
    assert.equal(f.steadiness, 1);
    assert.equal(f.activeDays, 1);
    assert.equal(f.activeDayCount, 90);
    assert.equal(f.udhaarRisk, Math.round((6_750 / f.avgMonthlyIncome) * 10_000) / 10_000);
  });
  it("buildLoanScore: factor points add up, monthlyIncome passes through", () => {
    const s = buildLoanScore(f);
    assert.equal(s.response.score, s.points.reduce((a, p) => a + p.points, 0));
    assert.equal(s.response.monthlyIncome.length, 12);
    assert.equal(s.response.eligibleAmount % 5_000, 0);
  });
});
