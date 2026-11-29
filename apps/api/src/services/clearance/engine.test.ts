import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateFifo, clearanceOffer, discountForAge } from "./engine";

const now = new Date("2026-11-29T06:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
const opening = { receivedAt: daysAgo(50), unitCost: 40, batchCode: "OPEN-OATS" };

test("FIFO: live stock is made of the newest batches", () => {
  const shelf = allocateFifo(12, [
    { id: "a", batchCode: "B-1", qty: 10, unitCost: 40, receivedAt: daysAgo(40) },
    { id: "b", batchCode: "B-2", qty: 8, unitCost: 44, receivedAt: daysAgo(5) },
  ], now, opening);
  assert.deepEqual(shelf.map((b) => [b.batchCode, b.remaining]), [["B-1", 4], ["B-2", 8]]);
  assert.equal(shelf[0]!.ageDays, 40);
});

test("FIFO: stock no batch explains becomes an older opening batch", () => {
  const shelf = allocateFifo(15, [{ id: "b", batchCode: "B-2", qty: 5, unitCost: 44, receivedAt: daysAgo(5) }], now, opening);
  assert.equal(shelf[0]!.opening, true);
  assert.equal(shelf[0]!.remaining, 10);
  assert.equal(shelf[0]!.ageDays, 50);
  assert.equal(shelf[1]!.remaining, 5);
});

test("FIFO: zero stock → nothing on the shelf", () => {
  assert.deepEqual(allocateFifo(0, [], now, opening), []);
});

test("discount tiers by age", () => {
  assert.equal(discountForAge(29), 0);
  assert.equal(discountForAge(30), 10);
  assert.equal(discountForAge(45), 15);
  assert.equal(discountForAge(90), 20);
});

test("offer: 20% off old stock, rounded down to the shop's price step", () => {
  const batches = allocateFifo(18, [], now, { receivedAt: daysAgo(70), unitCost: 70, batchCode: "OPEN" });
  const d = clearanceOffer({ sellPrice: 99, mrp: 105, priceRoundTo: 1, dailyAvg: 0, batches });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.equal(d.offer.offerPrice, 79); // 99 × 0.8 = 79.2 → 79
  assert.equal(d.offer.agedQty, 18);
  assert.equal(d.offer.stockValueAtCost, 1260);
  assert.equal(d.offer.daysToSellAtCurrentPace, null);
});

test("offer never goes below cost + 2%", () => {
  const batches = allocateFifo(10, [], now, { receivedAt: daysAgo(70), unitCost: 90, batchCode: "OPEN" });
  const d = clearanceOffer({ sellPrice: 100, mrp: null, priceRoundTo: 1, dailyAvg: 1, batches });
  assert.ok(d.ok);
  if (d.ok) assert.equal(d.offer.offerPrice, 92); // 80 would be a loss → 90 × 1.02 = 91.8 → 92
});

test("no offer when margin is too thin, no selling price, or stock is fresh", () => {
  const old = allocateFifo(10, [], now, { receivedAt: daysAgo(70), unitCost: 99, batchCode: "OPEN" });
  assert.equal(clearanceOffer({ sellPrice: 100, mrp: null, priceRoundTo: 1, dailyAvg: 1, batches: old }).ok, false);
  assert.equal(clearanceOffer({ sellPrice: null, mrp: null, priceRoundTo: 1, dailyAvg: 1, batches: old }).ok, false);
  const fresh = allocateFifo(10, [{ id: "x", batchCode: "B", qty: 10, unitCost: 10, receivedAt: daysAgo(3) }], now, opening);
  assert.equal(clearanceOffer({ sellPrice: 20, mrp: null, priceRoundTo: 1, dailyAvg: 1, batches: fresh }).ok, false);
});

test("only the aged part of the stock is discounted", () => {
  const shelf = allocateFifo(14, [
    { id: "a", batchCode: "B-1", qty: 6, unitCost: 30, receivedAt: daysAgo(48) },
    { id: "b", batchCode: "B-2", qty: 10, unitCost: 32, receivedAt: daysAgo(4) },
  ], now, opening);
  const d = clearanceOffer({ sellPrice: 50, mrp: null, priceRoundTo: 1, dailyAvg: 2, batches: shelf });
  assert.ok(d.ok);
  if (!d.ok) return;
  assert.equal(d.offer.agedQty, 4); // 14 on shelf: 10 from B-2 (fresh) + 4 left of B-1 (48 d)
  assert.equal(d.offer.discountPct, 16); // 15% tier → 42.5 → 42
  assert.equal(d.offer.unitCost, 30);
});
