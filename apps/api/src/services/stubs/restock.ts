/** STUB for festival-aware restock (feature 5). Replace the bodies, keep contracts/restock.ts. */
import type { RestockItem, RestockProposeResponse, RestockResponse } from "../../contracts/restock";
import { badRequest } from "../../lib/errors";
import { daysUntil, stubId, stubProposalId } from "./util";

const FESTIVAL = { name: "मकर संक्रांति (Makar Sankranti)", date: "2027-01-14", orderBy: "2027-01-04" };

type Line = Omit<RestockItem, "lineTotal">;

// Stock, daily rate, pack and cost as in scripts/seed/config.ts. suggestedQty ≈ dailyAvg × boost × 14 days − stock.
const SUPPLIERS: Array<{ n: number; name: string; items: Line[] }> = [
  {
    n: 1,
    name: "Gupta Traders",
    items: [
      { itemId: stubId("a", 1), name: "Safed Til (1kg)", unit: "kg", currentStock: 3, dailyAvg: 0.5, boost: 3, suggestedQty: 18, packSize: 1, unitCost: 160,
        reason: "संक्रांति पर तिल की बिक्री 3 गुना होती है; सिर्फ़ 3 kg बचा है" },
      { itemId: stubId("a", 2), name: "Gud (Jaggery, 1kg)", unit: "kg", currentStock: 5, dailyAvg: 1, boost: 2.5, suggestedQty: 30, packSize: 1, unitCost: 55,
        reason: "तिल-गुड़ के लड्डू: गुड़ की माँग 2.5 गुना; 5 kg बचा है" },
      { itemId: stubId("a", 3), name: "Moongfali (Peanuts, 1kg)", unit: "kg", currentStock: 2, dailyAvg: 0.8, boost: 2, suggestedQty: 20, packSize: 1, unitCost: 120,
        reason: "चिक्की के लिए मूंगफली की माँग दोगुनी; सिर्फ़ 2 kg बचा है" },
    ],
  },
  {
    n: 2,
    name: "Shree Patang Bhandar",
    items: [
      { itemId: stubId("a", 4), name: "Manja Kite Thread (roll)", unit: "roll", currentStock: 4, dailyAvg: 0.15, boost: 6, suggestedQty: 9, packSize: 1, unitCost: 90,
        reason: "संक्रांति पर मांजा 6 गुना बिकता है; 4 रोल बचे हैं" },
      { itemId: stubId("a", 5), name: "Patang (Kite)", unit: "pcs", currentStock: 40, dailyAvg: 0.4, boost: 10, suggestedQty: 16, packSize: 1, unitCost: 6,
        reason: "पतंग की बिक्री 10 गुना; 40 बची हैं, त्योहार के हफ़्ते में कम पड़ेंगी" },
    ],
  },
];

export function stubRestock(): RestockResponse {
  const suppliers = SUPPLIERS.map((s) => {
    const items = s.items.map((i) => ({ ...i, lineTotal: i.suggestedQty * i.unitCost }));
    return { supplierId: stubId("b", s.n), name: s.name, items, subtotal: items.reduce((sum, i) => sum + i.lineTotal, 0) };
  });
  return {
    festival: { ...FESTIVAL, daysLeft: daysUntil(FESTIVAL.date) },
    suppliers,
    deadStock: [
      { itemId: stubId("a", 101), name: "Oats (500g)", stock: 18, daysSinceLastSale: 35 },
      { itemId: stubId("a", 102), name: "Olive Oil (1L)", stock: 9, daysSinceLastSale: 35 },
    ],
    total: suppliers.reduce((sum, s) => sum + s.subtotal, 0),
    cashAvailable: 8450,
  };
}

/** One proposal per supplier that has at least one of the requested items. */
export function stubProposeRestock(items: Array<{ itemId: string; qty: number }>): RestockProposeResponse {
  const supplierOf = new Map(SUPPLIERS.flatMap((s) => s.items.map((i) => [i.itemId, s.n] as const)));
  const unknown = items.filter((i) => !supplierOf.has(i.itemId)).map((i) => i.itemId);
  if (unknown.length) throw badRequest("UNKNOWN_ITEM", "Item is not on the restock list", { itemIds: unknown });
  const suppliers = new Set(items.map((i) => supplierOf.get(i.itemId)));
  return { proposalIds: [...suppliers].map(stubProposalId) };
}
