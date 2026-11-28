/** Plain-Hinglish factor rows and the what-if tip. Wording only: every number comes from the scorecard. */
import type { LoanScoreResponse } from "../../contracts/loanScore";
import type { LoanFeatures } from "./features";
import { SCORECARD, type FactorScore, type WhatIf } from "./scorecard";

export const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

function valueText(key: FactorScore["key"], f: LoanFeatures): string {
  switch (key) {
    case "avgMonthlyIncome": return `${rupees(f.avgMonthlyIncome)}/mahina`;
    case "steadiness": return pct(f.steadiness);
    case "growth": return signed(f.growthPct);
    case "activeDays": return `${f.activeDayCount}/90 din`;
    case "udhaarRisk": return f.overdueUdhaar > 0 ? `${rupees(f.overdueUdhaar)} (${pct(f.udhaarRisk)} aamdani)` : "₹0";
  }
}

function explanationText(x: FactorScore, f: LoanFeatures): string {
  const pts = ` (${x.points}/${x.max} ank)`;
  switch (x.key) {
    case "avgMonthlyIncome":
      return `Pichhle 6 mahine mein ausat ${rupees(f.avgMonthlyIncome)} mahina Paytm/UPI par aaya${pts}`;
    case "steadiness":
      return (x.level === "high" ? "6 mahine se UPI bikri steady hai"
        : x.level === "medium" ? "Hafte-dar-hafte bikri thodi upar-neeche hoti hai"
        : "Bikri hafte-dar-hafte bahut badalti hai") + pts;
    case "growth":
      return (f.growthPct >= 0
        ? `Pichhle 3 mahine ki bikri usse pehle ke 3 mahine se ${f.growthPct}% zyada`
        : `Pichhle 3 mahine ki bikri usse pehle ke 3 mahine se ${Math.abs(f.growthPct)}% kam`) + pts;
    case "activeDays":
      return `Pichhle 90 mein se ${f.activeDayCount} din payment aaya${pts}`;
    case "udhaarRisk":
      return (f.overdueUdhaar > 0
        ? `${rupees(f.overdueUdhaar)} udhaar 15 din se purana hai, mahine ki aamdani ka ${pct(f.udhaarRisk)}`
        : "Koi purana udhaar (15+ din) baaki nahi") + pts;
  }
}

export function factorRows(factors: FactorScore[], f: LoanFeatures): LoanScoreResponse["factors"] {
  return factors.map((x) => {
    const cfg = SCORECARD.find((c) => c.key === x.key)!;
    return { name: cfg.name, nameHi: cfg.nameHi, value: valueText(x.key, f), level: x.level, explanation: explanationText(x, f) };
  });
}

/** "₹6,750 purana udhaar vasool karein — score +3 ho sakta hai." (+N = re-computed difference). */
export function tipText(w: WhatIf | null, f: LoanFeatures): string {
  if (!w) return "Score accha chal raha hai — aise hi roz Paytm par payment lete rahein aur udhaar samay par vasool karein.";
  const gain = `score +${w.delta} ho sakta hai.`;
  switch (w.key) {
    case "udhaarRisk": return `${rupees(f.overdueUdhaar)} purana udhaar vasool karein — ${gain}`;
    case "steadiness": return `Har hafte ki bikri ek jaisi rakhein (steadiness ${pct(f.steadiness)} → ${pct(w.improved.steadiness)}) — ${gain}`;
    case "activeDays": return `Roz Paytm par payment lein (${f.activeDayCount} → ${Math.round(w.improved.activeDays * 90)} din in 90) — ${gain}`;
    case "growth": return `Bikri 5% aur badhaayein (${signed(f.growthPct)} → ${signed(w.improved.growthPct)}) — ${gain}`;
    case "avgMonthlyIncome": return `Har payment Paytm/UPI par lein, aamdani 10% badhe (${rupees(w.improved.avgMonthlyIncome)}/mahina) — ${gain}`;
  }
}
