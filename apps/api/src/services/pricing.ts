/**
 * Pure pricing math for purchase price changes on stock receive.
 * Every number (weighted average cost, margin, suggested price, MRP cap, flags)
 * comes strictly from deterministic code here — never from the LLM.
 */

const roundToDecimals = (n: number, decimals = 2): number => {
  const f = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * f) / f;
};

export const BIG_JUMP_PCT = 25;
export const MARGIN_DROP_PTS = 3;

export type PricingFlags = {
  bigJump: boolean;
  marginDrop: boolean;
  priceDown: boolean;
};

export type ReceivePricingPreview = {
  oldCost: number;
  newCost: number;
  changePct: number;
  oldAvgCost: number;
  newAvgCost: number;
  oldSellPrice: number | null;
  oldMarginPct: number;
  newMarginPct: number;
  suggestedSellPrice: number | null;
  suggestedMarginPct: number | null;
  capped: boolean;
  mrp: number | null;
  roundTo: number;
  flags: PricingFlags;
};

/**
 * Weighted average cost across existing inventory and newly received stock.
 * If currentQty <= 0 (empty/negative stock) or currentAvgCost <= 0, addedUnitCost becomes the new average.
 */
export function weightedAvgCost(
  currentQty: number,
  currentAvgCost: number,
  addedQty: number,
  addedUnitCost: number,
): number {
  if (!(addedQty > 0)) return roundToDecimals(Math.max(0, currentAvgCost), 2);
  if (currentQty <= 0 || currentAvgCost <= 0) return roundToDecimals(addedUnitCost, 2);
  const totalQty = currentQty + addedQty;
  return roundToDecimals((currentQty * currentAvgCost + addedQty * addedUnitCost) / totalQty, 2);
}

/** Percentage change from lastCost to newCost (1 decimal place). */
export function costChangePct(lastCost: number | null | undefined, newCost: number): number {
  if (!lastCost || lastCost <= 0) return 0;
  return roundToDecimals(((newCost - lastCost) / lastCost) * 100, 1);
}

/** Gross margin percentage: (sell - cost) / sell * 100 (1 decimal place). */
export function marginPct(sellPrice: number | null | undefined, cost: number | null | undefined): number {
  if (!sellPrice || sellPrice <= 0 || cost === null || cost === undefined) return 0;
  return roundToDecimals(((sellPrice - cost) / sellPrice) * 100, 1);
}

export type SuggestSellPriceResult = {
  suggestedSellPrice: number;
  capped: boolean;
  resultingMarginPct: number;
};

/**
 * Suggest a new selling price keeping the previous margin percentage, rounded to `roundTo`
 * (e.g. ₹1 or ₹5), and NEVER above MRP (caps at MRP if exceeded).
 */
export function suggestSellPrice(
  newAvgCost: number,
  oldMarginPct: number,
  roundTo = 1,
  mrp?: number | null,
): SuggestSellPriceResult {
  const step = Number.isFinite(roundTo) && roundTo >= 1 ? Math.round(roundTo) : 1;
  const clampedMargin = Math.max(0, Math.min(95, oldMarginPct)) / 100;
  const rawTarget = clampedMargin > 0 ? newAvgCost / (1 - clampedMargin) : newAvgCost;
  let rounded = Math.round(rawTarget / step) * step;
  if (rounded < newAvgCost) rounded = Math.ceil(newAvgCost / step) * step;

  let capped = false;
  if (mrp !== null && mrp !== undefined && mrp > 0 && rounded > mrp) {
    rounded = mrp;
    capped = true;
  }

  const finalPrice = roundToDecimals(rounded, 2);
  return {
    suggestedSellPrice: finalPrice,
    capped,
    resultingMarginPct: marginPct(finalPrice, newAvgCost),
  };
}

/**
 * Computes full cost, margin, selling price suggestion, and safety flags for one stock receive.
 */
export function analyzeReceivePricing(input: {
  currentQty: number;
  lastCost: number | null;
  avgCost: number | null;
  sellPrice: number | null;
  mrp?: number | null;
  priceRoundTo?: number | null;
  addedQty: number;
  addedUnitCost: number;
}): ReceivePricingPreview {
  const baseLastCost = input.lastCost ?? input.avgCost ?? input.addedUnitCost;
  const baseAvgCost = input.avgCost ?? input.lastCost ?? input.addedUnitCost;
  const roundTo = input.priceRoundTo && input.priceRoundTo >= 1 ? Math.round(input.priceRoundTo) : 1;
  const mrp = input.mrp !== null && input.mrp !== undefined && input.mrp > 0 ? roundToDecimals(input.mrp, 2) : null;

  const newAvg = weightedAvgCost(input.currentQty, baseAvgCost, input.addedQty, input.addedUnitCost);
  const chPct = costChangePct(input.lastCost ?? input.avgCost, input.addedUnitCost);
  const oldSell = input.sellPrice !== null && input.sellPrice > 0 ? roundToDecimals(input.sellPrice, 2) : null;
  const oldMargin = oldSell ? marginPct(oldSell, baseAvgCost) : 0;
  const newMargin = oldSell ? marginPct(oldSell, newAvg) : 0;

  let suggestedSellPrice: number | null = null;
  let suggestedMarginPct: number | null = null;
  let capped = false;
  if (oldSell) {
    const sug = suggestSellPrice(newAvg, oldMargin, roundTo, mrp);
    suggestedSellPrice = sug.suggestedSellPrice;
    suggestedMarginPct = sug.resultingMarginPct;
    capped = sug.capped;
  }

  const bigJump = Boolean((input.lastCost ?? input.avgCost) && Math.abs(chPct) > BIG_JUMP_PCT);
  const marginDrop = Boolean(oldSell && oldMargin - newMargin > MARGIN_DROP_PTS);
  const priceDown = Boolean((input.lastCost ?? input.avgCost) && input.addedUnitCost < baseLastCost);

  return {
    oldCost: roundToDecimals(baseLastCost, 2),
    newCost: roundToDecimals(input.addedUnitCost, 2),
    changePct: chPct,
    oldAvgCost: roundToDecimals(baseAvgCost, 2),
    newAvgCost: newAvg,
    oldSellPrice: oldSell,
    oldMarginPct: oldMargin,
    newMarginPct: newMargin,
    suggestedSellPrice,
    suggestedMarginPct,
    capped,
    mrp,
    roundTo,
    flags: { bigJump, marginDrop, priceDown },
  };
}
