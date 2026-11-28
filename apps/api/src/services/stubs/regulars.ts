/** STUB for Regulars Radar (feature 4). Replace the bodies, keep contracts/regulars.ts. */
import type { RegularCustomer, RegularsProposeResponse, RegularsResponse } from "../../contracts/regulars";
import { badRequest } from "../../lib/errors";
import { istDateDaysAgo, stubId, stubProposalId } from "./util";

type Lapsed = { n: number; name: string; gap: number; last: number; spend: number; priority: RegularCustomer["priority"]; offer: number };

// Same people, gaps and last visits as scripts/seed/config.ts (lapsed regulars).
const LAPSED: Lapsed[] = [
  { n: 1, name: "Mehta ji", gap: 3, last: 12, spend: 1400, priority: "high", offer: 20 },
  { n: 2, name: "Rohit Pawar", gap: 3, last: 20, spend: 1800, priority: "high", offer: 20 },
  { n: 3, name: "Anjali Deshmukh", gap: 2, last: 10, spend: 2300, priority: "medium", offer: 15 },
  { n: 4, name: "Farhan Shaikh", gap: 4, last: 15, spend: 2250, priority: "medium", offer: 25 },
  { n: 5, name: "Lakshmi Iyer", gap: 5, last: 18, spend: 2300, priority: "low", offer: 25 },
];

/** Days ago of each visit within the window, oldest first. */
function visitsWithin(windowDays: number, gap: number, last: number): number[] {
  const out: number[] = [];
  for (let d = last; d <= windowDays; d += gap) out.unshift(d);
  return out;
}

function toCustomer(c: Lapsed, shopName: string): RegularCustomer {
  return {
    customerId: stubId("c", c.n),
    name: c.name,
    visitDays: visitsWithin(90, c.gap, c.last).length,
    usualGapDays: c.gap,
    daysSince: c.last,
    monthlySpend: c.spend,
    priority: c.priority,
    suggestedOffer: {
      amount: c.offer,
      message: `नमस्ते ${c.name}, काफ़ी दिन से ${shopName} नहीं आए! अगली ख़रीद पर ₹${c.offer} की छूट आपके लिए।`,
    },
    visitTimeline: visitsWithin(60, c.gap, c.last).map(istDateDaysAgo),
    status: "new",
  };
}

export function stubRegulars(shopName: string): RegularsResponse {
  const customers = LAPSED.map((c) => toCustomer(c, shopName));
  return {
    summary: {
      regulars: 30, // seed: 40 customers, 10 occasional
      missing: customers.length,
      moneyAtRisk: customers.reduce((s, c) => s + c.monthlySpend, 0),
      winbackRate: 57, // seed: 4 of 7 win-back offers won back
    },
    customers,
  };
}

export function stubProposeRegulars(customerIds: string[]): RegularsProposeResponse {
  const known = new Set(LAPSED.map((c) => stubId("c", c.n)));
  const unknown = customerIds.filter((id) => !known.has(id));
  if (unknown.length) throw badRequest("UNKNOWN_CUSTOMER", "Not a lapsed regular", { customerIds: unknown });
  return { proposalIds: [...new Set(customerIds)].map(stubProposalId) };
}
