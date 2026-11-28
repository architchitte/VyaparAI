/**
 * Loan readiness SCORECARD, pure and transparent: each factor earns points from fixed bands
 * (SCORECARD below), score = sum of points (0–100). No LLM, no personal attributes.
 * The what-if tip re-runs this same scorecard on an improved copy of the features.
 */
import { clamp01, udhaarRiskOf, type LoanFeatures } from "./features";

export type FactorKey = "avgMonthlyIncome" | "steadiness" | "growth" | "activeDays" | "udhaarRisk";
type Band = { threshold: number; points: number };

export type FactorConfig = {
  key: FactorKey;
  name: string;
  nameHi: string;
  max: number;
  /** "higher": value ≥ threshold earns the points; "lower": value ≤ threshold. First match wins. */
  better: "higher" | "lower";
  bands: Band[];
};

/** The whole scorecard. Max points add up to 100. */
export const SCORECARD: FactorConfig[] = [
  { key: "avgMonthlyIncome", name: "Monthly UPI income", nameHi: "महीने की UPI आमदनी", max: 25, better: "higher",
    bands: [{ threshold: 300_000, points: 25 }, { threshold: 200_000, points: 20 }, { threshold: 100_000, points: 15 },
      { threshold: 50_000, points: 10 }, { threshold: 20_000, points: 5 }] },
  { key: "steadiness", name: "Steady sales", nameHi: "स्थिर बिक्री", max: 25, better: "higher",
    bands: [{ threshold: 0.9, points: 25 }, { threshold: 0.8, points: 20 }, { threshold: 0.7, points: 15 },
      { threshold: 0.55, points: 10 }, { threshold: 0.4, points: 5 }] },
  { key: "growth", name: "Sales growth", nameHi: "बिक्री में बढ़त", max: 15, better: "higher",
    bands: [{ threshold: 10, points: 15 }, { threshold: 5, points: 12 }, { threshold: 0, points: 9 },
      { threshold: -5, points: 6 }, { threshold: -15, points: 3 }] },
  { key: "activeDays", name: "Active days", nameHi: "रोज़ का कारोबार", max: 20, better: "higher",
    bands: [{ threshold: 0.95, points: 20 }, { threshold: 0.85, points: 16 }, { threshold: 0.7, points: 12 },
      { threshold: 0.5, points: 8 }, { threshold: 0.3, points: 4 }] },
  { key: "udhaarRisk", name: "Old udhaar", nameHi: "पुराना उधार", max: 15, better: "lower",
    bands: [{ threshold: 0.01, points: 15 }, { threshold: 0.03, points: 12 }, { threshold: 0.05, points: 9 },
      { threshold: 0.1, points: 6 }, { threshold: 0.2, points: 3 }] },
];

/** Labels by score (contract enum + Hindi). */
export const LABELS = [
  { min: 75, label: "Excellent", labelHi: "बहुत अच्छा", hinglish: "Bahut accha" },
  { min: 60, label: "Good", labelHi: "अच्छा", hinglish: "Accha" },
  { min: 45, label: "Fair", labelHi: "ठीक", hinglish: "Theek" },
  { min: 0, label: "Weak", labelHi: "सुधार चाहिए", hinglish: "Sudhaar chahiye" },
] as const;

export const ELIGIBILITY = { factor: 0.8, roundTo: 5_000, cap: 500_000 } as const;

/** Level by share of the factor's max points. */
export const levelOf = (share: number): "high" | "medium" | "low" => (share >= 0.75 ? "high" : share >= 0.4 ? "medium" : "low");

export function factorValue(key: FactorKey, f: LoanFeatures): number {
  switch (key) {
    case "avgMonthlyIncome": return f.avgMonthlyIncome;
    case "steadiness": return f.steadiness;
    case "growth": return f.growthPct;
    case "activeDays": return f.activeDays;
    case "udhaarRisk": return f.udhaarRisk;
  }
}

export function pointsFor(cfg: FactorConfig, value: number): number {
  const band = cfg.bands.find((b) => (cfg.better === "higher" ? value >= b.threshold : value <= b.threshold));
  return band?.points ?? 0;
}

export type FactorScore = { key: FactorKey; value: number; points: number; max: number; share: number; level: "high" | "medium" | "low" };
export type ScoreResult = { score: number; label: (typeof LABELS)[number]["label"]; labelHi: string; factors: FactorScore[] };

export function scoreFeatures(f: LoanFeatures): ScoreResult {
  const factors = SCORECARD.map((cfg) => {
    const value = factorValue(cfg.key, f);
    const points = pointsFor(cfg, value);
    const share = points / cfg.max;
    return { key: cfg.key, value, points, max: cfg.max, share, level: levelOf(share) };
  });
  const score = Math.max(0, Math.min(100, factors.reduce((s, x) => s + x.points, 0)));
  const label = LABELS.find((l) => score >= l.min)!;
  return { score, label: label.label, labelHi: label.labelHi, factors };
}

/** INDICATIVE only: avg income × score% × 0.8, rounded down to ₹5,000, capped at ₹5,00,000. */
export function eligibleAmount(avgMonthlyIncome: number, score: number): number {
  const raw = avgMonthlyIncome * (score / 100) * ELIGIBILITY.factor;
  return Math.max(0, Math.min(ELIGIBILITY.cap, Math.floor(raw / ELIGIBILITY.roundTo) * ELIGIBILITY.roundTo));
}

/** A realistic improvement of one factor (null when nothing can improve, e.g. no overdue udhaar). */
export function improve(key: FactorKey, f: LoanFeatures): LoanFeatures | null {
  const next = { ...f };
  switch (key) {
    case "udhaarRisk":
      if (f.overdueUdhaar <= 0) return null;
      next.overdueUdhaar = 0;
      break;
    case "steadiness":
      if (f.steadiness >= 1) return null;
      next.steadiness = Math.round(clamp01(f.steadiness + 0.1) * 1000) / 1000;
      break;
    case "activeDays":
      if (f.activeDays >= 1) return null;
      next.activeDays = Math.round(clamp01(f.activeDays + 0.1) * 1000) / 1000;
      break;
    case "growth":
      next.growthPct = Math.round((f.growthPct + 5) * 10) / 10;
      break;
    case "avgMonthlyIncome":
      next.avgMonthlyIncome = Math.round(f.avgMonthlyIncome * 1.1 * 100) / 100;
      break;
  }
  next.udhaarRisk = udhaarRiskOf(next.overdueUdhaar, next.avgMonthlyIncome);
  return next;
}

/** Tie-break between equally weak factors: what the merchant can change most directly comes first. */
export const ACTIONABLE: FactorKey[] = ["udhaarRisk", "activeDays", "steadiness", "growth", "avgMonthlyIncome"];

export type WhatIf = { key: FactorKey; improved: LoanFeatures; newScore: number; delta: number };

/**
 * Weakest factor first (lowest share of its max points; ties → ACTIONABLE order); the first one whose realistic improvement
 * raises the re-computed score is the tip. null when no single improvement changes the score.
 */
export function whatIf(f: LoanFeatures, base: ScoreResult = scoreFeatures(f)): WhatIf | null {
  const order = [...base.factors].sort((a, b) => a.share - b.share || ACTIONABLE.indexOf(a.key) - ACTIONABLE.indexOf(b.key));
  for (const factor of order) {
    const improved = improve(factor.key, f);
    if (!improved) continue;
    const newScore = scoreFeatures(improved).score;
    if (newScore > base.score) return { key: factor.key, improved, newScore, delta: newScore - base.score };
  }
  return null;
}
