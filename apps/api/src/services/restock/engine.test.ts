/** Unit tests for the restock engine (node:test via tsx): npm --prefix apps/api test */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays, boostWindows, ceilToPack, computeRestock, diffDays, groupBySupplier, learnedBoost, nextFestival,
  normalDailyAvg, proposalReason, salesByDay, type BoostRow, type DailySale, type EngineInput, type EngineItem, type FestivalRow,
} from "./engine";

const TODAY = "2026-11-28";
const FESTIVALS: FestivalRow[] = [
  { name: "Makar Sankranti", date: "2026-01-14" },
  { name: "Diwali", date: "2026-11-08" },
  { name: "Makar Sankranti", date: "2027-01-14" },
];
const BOOSTS: BoostRow[] = [
  { festival: "Makar Sankranti", category: "til", multiplier: 3, daysBefore: 7 },
  { festival: "Makar Sankranti", category: "kite_thread", multiplier: 4, daysBefore: 10 },
  { festival: "Diwali", category: "oil", multiplier: 2, daysBefore: 7 },
];

function item(over: Partial<EngineItem> & { itemId: string; category: string }): EngineItem {
  return {
    name: over.itemId, unit: "kg", packSize: 1, unitCost: 100, currentStock: 0, onOrder: 0,
    supplierId: "s1", supplierName: "Gupta Traders", leadDays: 2, lastSaleDate: addDays(TODAY, -1), createdDate: "2025-01-01",
    ...over,
  };
}

/** `qty` per day for every day in [from, to]. */
function daily(itemId: string, from: string, to: string, qty: number): DailySale[] {
  const out: DailySale[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ itemId, date: d, qty });
  return out;
}

const input = (over: Partial<EngineInput>): EngineInput => ({
  today: TODAY, items: [], sales: [], festivals: FESTIVALS, boosts: BOOSTS, safetyBuffer: 0.2, ...over,
});

describe("date helpers", () => {
  it("adds and diffs calendar days across months and years", () => {
    assert.equal(addDays("2026-12-30", 3), "2027-01-02");
    assert.equal(diffDays("2026-11-28", "2027-01-14"), 47);
  });
});

describe("ceilToPack", () => {
  it("rounds up to the pack size", () => {
    assert.equal(ceilToPack(12.6, 1), 13);
    assert.equal(ceilToPack(11, 5), 15);
    assert.equal(ceilToPack(15, 5), 15);
    assert.equal(ceilToPack(88, 6), 90);
    assert.equal(ceilToPack(1, 12), 12);
  });
  it("ignores float noise and never goes negative", () => {
    assert.equal(ceilToPack(12.000000001, 1), 12);
    assert.equal(ceilToPack(0.1 + 0.2, 0.1), 0.3);
    assert.equal(ceilToPack(0, 1), 0);
    assert.equal(ceilToPack(-4, 1), 0);
  });
});

describe("daily average", () => {
  it("excludes days inside festival boost windows", () => {
    // 2 / day normally, 20 / day in the Diwali window (Nov 1–7). Last 28 days = Oct 31 – Nov 27.
    const sales = [...daily("oil", "2026-10-01", "2026-11-27", 2), ...daily("oil", "2026-11-01", "2026-11-07", 18)];
    const byDay = salesByDay(sales, "oil");
    const windows = boostWindows(FESTIVALS, BOOSTS);
    assert.equal(normalDailyAvg(byDay, TODAY, windows), 2);
    assert.ok(normalDailyAvg(byDay, TODAY, []) > 6, "without the exclusion the spike inflates the average");
  });
  it("counts days without sales as zero", () => {
    const byDay = salesByDay(daily("x", "2026-11-14", "2026-11-27", 2), "x"); // 14 of the 28 days
    assert.equal(normalDailyAvg(byDay, TODAY, []), 1);
  });
});

describe("next festival", () => {
  it("picks the nearest festival within 60 days with a boost for a stocked category", () => {
    assert.deepEqual(nextFestival(TODAY, FESTIVALS, BOOSTS, new Set(["til"])), { name: "Makar Sankranti", date: "2027-01-14" });
    assert.equal(nextFestival(TODAY, FESTIVALS, BOOSTS, new Set(["oil"])), null, "Sankranti boosts nothing we stock");
    assert.equal(nextFestival("2026-11-01", FESTIVALS, BOOSTS, new Set(["til"])), null, "75 days away is past the horizon");
  });
});

describe("learned boost", () => {
  const windows = boostWindows(FESTIVALS, BOOSTS);
  const last = { name: "Makar Sankranti", date: "2026-01-14" };
  it("uses last year's window ÷ the 28 normal days before it, rounded to 1 decimal", () => {
    const sales = [...daily("til", "2025-12-01", "2026-01-06", 0.5), ...daily("til", "2026-01-07", "2026-01-13", 1.55)];
    const learned = learnedBoost(salesByDay(sales, "til"), last, 7, windows);
    assert.equal(learned?.boost, 3.1);
    assert.equal(learned?.saleDays, 7);
  });
  it("is null with fewer than 3 sale days in the window", () => {
    const sales = [...daily("til", "2025-12-01", "2026-01-06", 0.5), { itemId: "til", date: "2026-01-10", qty: 9 }, { itemId: "til", date: "2026-01-12", qty: 9 }];
    assert.equal(learnedBoost(salesByDay(sales, "til"), last, 7, windows), null);
  });
});

describe("computeRestock", () => {
  // til: 0.5/day normally, ×3.1 last Sankranti; kite thread: no sales last year → default ×4.
  const sales: DailySale[] = [
    ...daily("til", "2025-12-01", "2026-01-06", 0.5),
    ...daily("til", "2026-01-07", "2026-01-13", 1.55),
    ...daily("til", "2026-10-31", "2026-11-27", 0.5),
    ...daily("thread", "2026-10-31", "2026-11-27", 0.2),
    ...daily("tea", "2026-10-31", "2026-11-27", 3),
    ...daily("rice", "2026-10-31", "2026-11-27", 3),
  ];
  const items = [
    item({ itemId: "til", category: "til", currentStock: 3 }),
    item({ itemId: "thread", category: "kite_thread", unit: "roll", currentStock: 4, supplierId: "s2", supplierName: "Shree Patang Bhandar", leadDays: 1 }),
    item({ itemId: "tea", category: "tea", unit: "pack", currentStock: 20 }), // 20 < 3 × 9 → low
    item({ itemId: "rice", category: "rice", currentStock: 40 }), // 40 ≥ 27 → fine
    item({ itemId: "oats", category: "breakfast", currentStock: 18, lastSaleDate: "2026-10-24" }),
    item({ itemId: "milk", category: "dairy", currentStock: 5, supplierId: null, supplierName: null }),
  ];
  const result = computeRestock(input({ items, sales }));
  const line = (id: string) => result.lines.find((l) => l.itemId === id);

  it("finds Sankranti with orderBy = window start − lead days", () => {
    // thread window starts Jan 4 (10 days before), lead 1 → Jan 3; til Jan 7 − 2 → Jan 5
    assert.deepEqual(result.festival, { name: "Makar Sankranti", date: "2027-01-14", daysLeft: 47, orderBy: "2027-01-03" });
    assert.equal(line("til")?.orderBy, "2027-01-05");
  });

  it("festival qty = ceil(dailyAvg × boost × window × (1 + buffer) − stock left − on order)", () => {
    const til = line("til")!;
    assert.equal(til.boost, 3.1);
    assert.equal(til.boostSource, "learned");
    // 0.5 × 3.1 × 7 = 10.85 × 1.2 = 13.02; stock left after 40 days = 0 → 14
    assert.equal(til.suggestedQty, 14);
    assert.equal(til.lineTotal, 1400);
    assert.match(til.reason, /pichhli Sankranti/);
  });

  it("falls back to festival_boosts.multiplier without last-year data", () => {
    const thread = line("thread")!;
    assert.equal(thread.boost, 4);
    assert.equal(thread.boostSource, "default");
    assert.equal(thread.suggestedQty, 10); // 0.2 × 4 × 10 = 8 × 1.2 = 9.6 → 10
  });

  it("subtracts on-order qty", () => {
    const r = computeRestock(input({ items: [item({ itemId: "til", category: "til", currentStock: 3, onOrder: 10 })], sales }));
    assert.equal(r.lines[0]?.suggestedQty, 4); // 13.02 − 10 → 4
  });

  it("regular low stock: 14 days of demand − stock, rounded to the pack", () => {
    const tea = line("tea")!;
    assert.equal(tea.kind, "regular");
    assert.equal(tea.suggestedQty, 22); // 3 × 14 − 20
    assert.match(tea.reason, /Roz 3 pack bikta hai, sirf 6 din ka stock bacha/);
    assert.equal(line("rice"), undefined);
    const atta = computeRestock(input({
      items: [item({ itemId: "atta", category: "atta", packSize: 5, currentStock: 15 })],
      sales: daily("atta", "2026-10-31", "2026-11-27", 2),
    }));
    assert.equal(atta.lines[0]?.suggestedQty, 15); // 28 − 15 = 13 → 15
  });

  it("dead stock: stock > 0 and no sale in 30 days; never ordered", () => {
    assert.deepEqual(result.deadStock, [{ itemId: "oats", name: "oats", stock: 18, daysSinceLastSale: 35 }]);
    assert.equal(line("oats"), undefined);
  });

  it("skips items without a supplier and keeps only qty > 0, all multiples of the pack", () => {
    assert.equal(line("milk"), undefined);
    for (const l of result.lines) assert.ok(l.suggestedQty > 0 && Number.isInteger(l.suggestedQty / l.packSize));
  });

  it("groups per supplier with exact subtotals", () => {
    const groups = groupBySupplier(result.lines);
    assert.deepEqual(groups.map((g) => g.name), ["Gupta Traders", "Shree Patang Bhandar"]);
    for (const g of groups) assert.equal(g.subtotal, g.items.reduce((s, l) => s + l.lineTotal, 0));
    assert.equal(proposalReason(result.festival, 4, 8400), "Sankranti 47 din mein — 4 items, ₹8,400");
  });

  it("no festival within 60 days → regular restock only", () => {
    const r = computeRestock(input({ today: "2026-02-20", items: [item({ itemId: "til", category: "til", currentStock: 0 })], sales: daily("til", "2026-01-20", "2026-02-19", 1) }));
    assert.equal(r.festival, null);
    assert.equal(r.lines[0]?.kind, "regular");
  });
});
