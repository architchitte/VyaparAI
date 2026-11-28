/** STUB for the loan readiness score (feature 7). Replace the body, keep contracts/loanScore.ts. */
import type { LoanScoreResponse } from "../../contracts/loanScore";
import { istParts } from "../../lib/time";

// Oldest → current month (month-to-date). October is high: Diwali.
const MONTHLY_AMOUNTS = [268400, 259700, 281300, 276800, 318600, 271250];

function lastMonths(count: number): string[] {
  const { year, month } = istParts();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(year, month - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

export function stubLoanScore(): LoanScoreResponse {
  return {
    score: 72,
    label: "Good",
    labelHi: "अच्छा",
    eligibleAmount: 75000,
    factors: [
      { name: "Regular UPI income", nameHi: "नियमित UPI आमदनी", value: "29/30 days", level: "high",
        explanation: "पिछले 30 में से 29 दिन Paytm पर पैसा आया" },
      { name: "Sales growth", nameHi: "बिक्री में बढ़त", value: "+12%", level: "medium",
        explanation: "बिक्री पिछले हफ़्ते से 12% ज़्यादा, पिछले 6 महीने स्थिर" },
      { name: "Udhaar recovery", nameHi: "उधार वसूली", value: "₹6,800 this month", level: "medium",
        explanation: "₹14,050 अभी बाकी है; 3 ग्राहकों का उधार 15 दिन से पुराना" },
      { name: "Business history", nameHi: "कारोबार का रिकॉर्ड", value: "13 months", level: "high",
        explanation: "13 महीने का लगातार Paytm रिकॉर्ड" },
      { name: "Dead stock", nameHi: "फँसा हुआ माल", value: "₹9,180", level: "low",
        explanation: "Oats और Olive Oil 35 दिन से नहीं बिके" },
    ],
    monthlyIncome: lastMonths(MONTHLY_AMOUNTS.length).map((month, i) => ({ month, amount: MONTHLY_AMOUNTS[i]! })),
    tip: "Deepak Tiwari, Sunita Devi और Mohanlal Yadav का पुराना उधार वसूल करें: स्कोर लगभग 5 अंक बढ़ सकता है",
  };
}
