import type { BriefingResponse } from "../../contracts/briefing";

export type NavigateTarget = BriefingResponse["tomorrowAction"]["navigateTo"];

export type TomorrowAction = BriefingResponse["tomorrowAction"] & {
  /** Devanagari for TTS ("2,100 रुपये" instead of "₹2,100"); fills {{action}}. */
  speech: string;
};

/** Code-computed facts behind one briefing (stored in briefings.facts). */
export type BriefingFacts = {
  date: string;
  todaySales: number;
  /** % vs the same weekday last week up to the same time (home summary); null = no baseline. */
  changePct: number | null;
  paymentsCount: number;
  pendingSuggestions: number;
  topItem: { name: string; short: { text: string; speech: string }; revenue: number; period: "today" | "last7Days" } | null;
  /** Sum of balances with daysOverdue > 15 ("Purana udhaar"), NOT the total due. */
  udhaarToCollect: number;
  udhaarCustomers: number;
  udhaarNames: string[];
  /** Item names on today's restock list (the action may only name one of these). */
  restockItems: string[];
  /** Recent purchase-price / selling-price shifts (computed from SQL price_history). */
  priceChanges?: Array<{
    itemName: string;
    oldCost: number;
    newCost: number;
    changePct: number;
    marginAfterPct: number | null;
  }>;
  tomorrowAction: TomorrowAction;
};

/** What briefings.facts holds: the facts plus the rendered card. */
export type StoredBriefing = {
  facts: BriefingFacts;
  points: BriefingResponse["points"];
  tomorrowAction: BriefingResponse["tomorrowAction"];
};
