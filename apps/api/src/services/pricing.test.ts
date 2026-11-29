/** Unit tests for purchase pricing helpers (node:test via tsx). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzeReceivePricing,
  costChangePct,
  marginPct,
  suggestSellPrice,
  weightedAvgCost,
} from "./pricing";

describe("pricing helpers", () => {
  it("matches the Chawal example (5kg @ 48 + 10kg @ 54 -> avg 52, margin 20% -> 13.3%, suggest 65)", () => {
    const preview = analyzeReceivePricing({
      currentQty: 5,
      lastCost: 48,
      avgCost: 48,
      sellPrice: 60,
      mrp: null,
      priceRoundTo: 1,
      addedQty: 10,
      addedUnitCost: 54,
    });
    assert.equal(preview.changePct, 12.5);
    assert.equal(preview.oldAvgCost, 48);
    assert.equal(preview.newAvgCost, 52);
    assert.equal(preview.oldMarginPct, 20);
    assert.equal(preview.newMarginPct, 13.3);
    assert.equal(preview.suggestedSellPrice, 65);
    assert.equal(preview.capped, false);
    assert.equal(preview.flags.bigJump, false);
    assert.equal(preview.flags.marginDrop, true);
    assert.equal(preview.flags.priceDown, false);
  });

  it("handles zero or negative current stock cleanly", () => {
    assert.equal(weightedAvgCost(0, 48, 10, 54), 54);
    assert.equal(weightedAvgCost(-3, 48, 10, 54), 54);
  });

  it("sets priceDown flag when purchase cost decreases", () => {
    const preview = analyzeReceivePricing({
      currentQty: 10,
      lastCost: 60,
      avgCost: 60,
      sellPrice: 75,
      mrp: null,
      priceRoundTo: 1,
      addedQty: 10,
      addedUnitCost: 50,
    });
    assert.equal(preview.newAvgCost, 55);
    assert.equal(preview.changePct, -16.7);
    assert.equal(preview.flags.priceDown, true);
    assert.equal(preview.flags.marginDrop, false);
    assert.ok((preview.suggestedSellPrice ?? 0) < 75);
  });

  it("never suggests a selling price above MRP", () => {
    const res = suggestSellPrice(52, 20, 1, 62);
    assert.equal(res.suggestedSellPrice, 62);
    assert.equal(res.capped, true);
    assert.equal(res.resultingMarginPct, marginPct(62, 52));
  });

  it("rounds suggested price to ₹5 when configured", () => {
    // 53 / (1 - 0.2) = 66.25 -> nearest ₹5 = 65; 55 / (1 - 0.2) = 68.75 -> nearest ₹5 = 70
    assert.equal(suggestSellPrice(53, 20, 5).suggestedSellPrice, 65);
    assert.equal(suggestSellPrice(55, 20, 5).suggestedSellPrice, 70);
  });

  it("flags bigJump (> 25% up or down) as typo guard", () => {
    const jumpUp = analyzeReceivePricing({
      currentQty: 5,
      lastCost: 48,
      avgCost: 48,
      sellPrice: 60,
      addedQty: 10,
      addedUnitCost: 540,
    });
    assert.equal(jumpUp.flags.bigJump, true);
    assert.equal(costChangePct(48, 540), 1025);

    const dropBig = analyzeReceivePricing({
      currentQty: 5,
      lastCost: 100,
      avgCost: 100,
      sellPrice: 120,
      addedQty: 10,
      addedUnitCost: 60,
    });
    assert.equal(dropBig.flags.bigJump, true);
    assert.equal(dropBig.flags.priceDown, true);
  });
});
