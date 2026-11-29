/**
 * Clearance engine (pure, unit-tested in engine.test.ts): which units are still on the shelf, how old
 * they are, and what discount to offer. No DB, no LLM: every number in a clearance offer comes from here.
 *
 * FIFO: the oldest units are sold first, so the live stock is made of the NEWEST batches. Stock that
 * no batch explains (it was there before batch tracking) is an "opening" batch older than all of them.
 */

export type BatchIn = { id: string | null; batchCode: string; qty: number; unitCost: number; receivedAt: Date };
export type BatchOnShelf = BatchIn & { remaining: number; ageDays: number; opening: boolean };

export const CLEARANCE_RULES = {
  /** Stock on the shelf at least this long is "aged". */
  minAgeDays: 30,
  /** Discount by age of the oldest units still on the shelf. */
  tiers: [
    { minAge: 60, pct: 20 },
    { minAge: 45, pct: 15 },
    { minAge: 30, pct: 10 },
  ],
  /** The offer price never goes below cost × (1 + this). */
  minMarginPct: 2,
  /** Ignore tiny leftovers (less than this many units). */
  minQty: 1,
} as const;

const DAY_MS = 86_400_000;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Live stock → remaining qty per batch (oldest first). */
export function allocateFifo(
  stock: number,
  batches: BatchIn[],
  now: Date,
  opening: { receivedAt: Date; unitCost: number; batchCode: string },
): BatchOnShelf[] {
  let left = Math.max(0, stock);
  const newestFirst = [...batches].sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  const onShelf: BatchOnShelf[] = [];
  for (const b of newestFirst) {
    if (left <= 0) break;
    const take = round2(Math.min(b.qty, left));
    left = round2(left - take);
    onShelf.push({ ...b, remaining: take, ageDays: ageDays(b.receivedAt, now), opening: false });
  }
  if (left > 0) {
    const oldest = newestFirst[newestFirst.length - 1];
    // Opening stock is older than every recorded batch.
    const at = oldest && oldest.receivedAt < opening.receivedAt ? new Date(oldest.receivedAt.getTime() - DAY_MS) : opening.receivedAt;
    onShelf.push({
      id: null,
      batchCode: opening.batchCode,
      qty: left,
      unitCost: opening.unitCost,
      receivedAt: at,
      remaining: left,
      ageDays: ageDays(at, now),
      opening: true,
    });
  }
  return onShelf.reverse();
}

export function ageDays(from: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / DAY_MS));
}

export type ClearanceItemIn = {
  sellPrice: number | null;
  mrp: number | null;
  priceRoundTo: number;
  dailyAvg: number;
  batches: BatchOnShelf[];
};

export type ClearanceOffer = {
  agedQty: number;
  oldestAgeDays: number;
  /** Weighted cost of the aged units. */
  unitCost: number;
  sellPrice: number;
  offerPrice: number;
  discountPct: number;
  minPrice: number;
  /** Cash tied up in the aged units at cost. */
  stockValueAtCost: number;
  /** What selling the aged units at the offer price brings in. */
  recoverAtOffer: number;
  marginPerUnitAtOffer: number;
  /** Days the aged stock would last at the current sales speed (null = no sales). */
  daysToSellAtCurrentPace: number | null;
  agedBatches: BatchOnShelf[];
};

export type ClearanceDecision = { ok: true; offer: ClearanceOffer } | { ok: false; reason: string };

/** Discount tier for an age, or 0 if not aged yet. */
export function discountForAge(age: number): number {
  return CLEARANCE_RULES.tiers.find((t) => age >= t.minAge)?.pct ?? 0;
}

const floorTo = (n: number, step: number) => Math.floor(n / step) * step;
const ceilTo = (n: number, step: number) => Math.ceil(n / step) * step;

export function clearanceOffer(item: ClearanceItemIn): ClearanceDecision {
  const aged = item.batches.filter((b) => b.ageDays >= CLEARANCE_RULES.minAgeDays && b.remaining > 0);
  const agedQty = round2(aged.reduce((s, b) => s + b.remaining, 0));
  if (agedQty < CLEARANCE_RULES.minQty) return { ok: false, reason: "no aged stock" };
  if (item.sellPrice === null || item.sellPrice <= 0) return { ok: false, reason: "no selling price" };

  const oldestAgeDays = Math.max(...aged.map((b) => b.ageDays));
  const unitCost = round2(aged.reduce((s, b) => s + b.remaining * b.unitCost, 0) / agedQty);
  const step = Math.max(1, item.priceRoundTo || 1);
  const sell = item.mrp !== null && item.mrp > 0 ? Math.min(item.sellPrice, item.mrp) : item.sellPrice;

  const minPrice = round2(ceilTo(unitCost * (1 + CLEARANCE_RULES.minMarginPct / 100), step === 1 ? 1 : step));
  const pct = discountForAge(oldestAgeDays);
  let offerPrice = round2(floorTo(sell * (1 - pct / 100), step));
  if (offerPrice < minPrice) offerPrice = minPrice;
  if (offerPrice >= sell) return { ok: false, reason: "no room to discount above cost" };

  return {
    ok: true,
    offer: {
      agedQty,
      oldestAgeDays,
      unitCost,
      sellPrice: sell,
      offerPrice,
      discountPct: round2(((sell - offerPrice) / sell) * 100),
      minPrice,
      stockValueAtCost: round2(agedQty * unitCost),
      recoverAtOffer: round2(agedQty * offerPrice),
      marginPerUnitAtOffer: round2(offerPrice - unitCost),
      daysToSellAtCurrentPace: item.dailyAvg > 0 ? Math.round(agedQty / item.dailyAvg) : null,
      agedBatches: aged,
    },
  };
}
