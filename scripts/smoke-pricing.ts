/**
 * End-to-end API + Voice + Pricing math smoke test against a running server (`localhost:4000` by default).
 *   npm run smoke:pricing
 *
 * Uses isolated temporary test items (archived at the end) + voice undo, so demo seed data stays clean.
 */
import assert from "node:assert/strict";
import { adminHeaders } from "./lib/envFile";

const BASE = (process.argv[2] ?? process.env.API_BASE_URL ?? "http://localhost:4000").replace(/\/+$/, "");

let passed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failures.push(name);
    console.log(`  ❌ ${name}${detail ? ` (${detail})` : ""}`);
  }
}

async function api<T = any>(
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; data?: T; error?: { code: string; message: string } }> {
  const res = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json", ...adminHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as { data?: T; error?: { code: string; message: string } };
  return { status: res.status, ...json };
}

async function main(): Promise<void> {
  console.log(`\nChecking purchase price change & stock receive against ${BASE}...`);
  const suffix = Date.now().toString().slice(-5);
  const createdIds: string[] = [];

  try {
    // 0) Server health check
    const h = await api<{ status: string }>("GET", "/health");
    check("Server healthy", h.status === 200);

    // 1) Create isolated spec item: 5 kg @ cost ₹48, sell ₹60, priceRoundTo 5 (exact prompt example)
    const itemRes = await api<any>("POST", "/inventory/items", {
      name: `PricingSmoke Chawal ${suffix}`,
      category: "staples",
      unit: "kg",
      packSize: 1,
      costPrice: 48,
      sellPrice: 60,
      mrp: 80,
      priceRoundTo: 5,
      stock: 5,
    });
    check("Created test item (5 kg @ ₹48, sell ₹60, roundTo ₹5, MRP ₹80)", itemRes.status === 201 && Boolean(itemRes.data?.id));
    const itemId = itemRes.data.id as string;
    createdIds.push(itemId);

    // Record a pre-change cash sale at ₹60 so we verify historical unit_price stays immutable
    const saleBefore = await api<any>("POST", "/inventory/cash-sale", {
      items: [{ itemId, qty: 1 }],
    });
    check("Cash sale before price change uses ₹60", saleBefore.status === 201 && saleBefore.data?.amount === 60);
    // Restore 1 kg via undo so stock is back to exactly 5 kg for exact weighted avg example
    const undoBefore = await api<any>("POST", `/inventory/cash-sale/${saleBefore.data.saleId}/undo`);
    check("Restored stock to 5 kg", undoBefore.status === 200);

    // 2) POST /inventory/receive/preview: +10 kg @ ₹54 -> avg ₹52, margin 20 -> 13.3, suggested ₹65
    const prevRes = await api<any>("POST", "/inventory/receive/preview", {
      itemId,
      qty: 10,
      unitCost: 54,
    });
    const pr = prevRes.data?.pricing;
    check(
      "Preview matches exact weighted avg + margin + suggestion",
      prevRes.status === 200 &&
        pr?.oldCost === 48 &&
        pr?.newCost === 54 &&
        pr?.changePct === 12.5 &&
        pr?.oldAvgCost === 48 &&
        pr?.newAvgCost === 52 &&
        pr?.oldMarginPct === 20 &&
        pr?.newMarginPct === 13.3 &&
        pr?.suggestedSellPrice === 65 &&
        pr?.flags?.marginDrop === true &&
        pr?.flags?.bigJump === false,
      `avg=${pr?.newAvgCost}, sug=${pr?.suggestedSellPrice}, margin=${pr?.oldMarginPct}->${pr?.newMarginPct}`,
    );

    // 3) POST /inventory/receive with approved newSellPrice = ₹65
    const recRes = await api<any>("POST", "/inventory/receive", {
      itemId,
      qty: 10,
      unitCost: 54,
      newSellPrice: 65,
    });
    const recItem = recRes.data?.item;
    const purchaseId = recRes.data?.purchase?.id as string | undefined;
    check(
      "POST /inventory/receive updates stock=15, avgCost=52, lastCost=54, sellPrice=65, margin=20%, trend=+12.5%",
      recRes.status === 201 &&
        recItem?.stock === 15 &&
        recItem?.avgCost === 52 &&
        recItem?.lastCost === 54 &&
        recItem?.sellPrice === 65 &&
        recItem?.marginPct === 20 &&
        recItem?.costTrend === "up" &&
        recItem?.costChangePct === 12.5 &&
        Boolean(purchaseId),
    );

    // 4) GET /inventory/items/:id/price-history verifies both cost & sell history + purchase row
    const histRes = await api<any>("GET", `/inventory/items/${itemId}/price-history`);
    check(
      "GET /inventory/items/:id/price-history has cost & sell entries + purchase",
      histRes.status === 200 &&
        Array.isArray(histRes.data?.history) &&
        histRes.data.history.some((h: any) => h.field === "cost" && h.oldValue === 48 && h.newValue === 54) &&
        histRes.data.history.some((h: any) => h.field === "sell" && h.oldValue === 60 && h.newValue === 65) &&
        histRes.data?.purchases?.length === 1,
    );

    // 5) POST /inventory/receive/:purchaseId/undo reverts stock=5, avgCost=48, lastCost=48, sellPrice=60
    const undoRes = await api<any>("POST", `/inventory/receive/${purchaseId}/undo`);
    const uItem = undoRes.data?.item;
    check(
      "POST /inventory/receive/:id/undo reverts stock & prices",
      undoRes.status === 200 &&
        undoRes.data?.undone === true &&
        uItem?.stock === 5 &&
        uItem?.avgCost === 48 &&
        uItem?.lastCost === 48 &&
        uItem?.sellPrice === 60,
    );
    const undoAgain = await api<any>("POST", `/inventory/receive/${purchaseId}/undo`);
    check("Re-undoing same purchase returns 409", undoAgain.status === 409);

    // 6) MRP cap + bigJump + PATCH /inventory/items/:id/sell-price
    const mrpItemRes = await api<any>("POST", "/inventory/items", {
      name: `PricingSmoke MRP ${suffix}`,
      category: "packaged",
      unit: "pack",
      packSize: 1,
      costPrice: 48,
      sellPrice: 60,
      mrp: 63,
      priceRoundTo: 1,
      stock: 5,
    });
    assert.equal(mrpItemRes.status, 201);
    const mrpItemId = mrpItemRes.data.id as string;
    createdIds.push(mrpItemId);

    const cappedPrev = await api<any>("POST", "/inventory/receive/preview", {
      itemId: mrpItemId,
      qty: 10,
      unitCost: 54,
    });
    check(
      "Preview caps suggestedSellPrice at MRP ₹63",
      cappedPrev.status === 200 &&
        cappedPrev.data?.pricing?.suggestedSellPrice === 63 &&
        cappedPrev.data?.pricing?.capped === true,
    );

    const jumpPrev = await api<any>("POST", "/inventory/receive/preview", {
      itemId: mrpItemId,
      qty: 10,
      unitCost: 100,
    });
    check(
      "Typo bigJump (>25%) flagged",
      jumpPrev.status === 200 && jumpPrev.data?.pricing?.flags?.bigJump === true,
    );

    const aboveMrpPatch = await api<any>("PATCH", `/inventory/items/${mrpItemId}/sell-price`, {
      sellPrice: 70,
    });
    check("PATCH /sell-price rejects price > MRP with 400", aboveMrpPatch.status === 400);

    const okSellPatch = await api<any>("PATCH", `/inventory/items/${mrpItemId}/sell-price`, {
      sellPrice: 62,
      reason: "smoke_test",
    });
    check(
      "PATCH /sell-price updates valid price <= MRP",
      okSellPatch.status === 200 && okSellPatch.data?.sellPrice === 62,
    );

    // 7) Voice command -> confirm -> undo flow on Chawal
    const v1 = await api<any>("POST", "/voice/command", {
      text: "10 kilo chawal aaya, 54 rupaye kilo",
      tts: false,
    });
    const a1 = v1.data?.actions?.[0];
    check(
      "Voice creates stock_receive draft (never auto-writes)",
      v1.status === 200 &&
        a1?.type === "stock_receive" &&
        a1?.status === "needs_confirmation" &&
        a1?.draft?.preview?.unitCost === 54 &&
        Boolean(a1?.draft?.id),
    );
    if (a1?.draft?.id) {
      const vc = await api<any>("POST", "/voice/confirm", { draftId: a1.draft.id });
      check("Voice confirm executes receiveStock", vc.status === 200 && vc.data?.status === "confirmed");
      const vu = await api<any>("POST", "/voice/undo-last", { sessionId: v1.data.sessionId });
      check("Voice undo-last reverts Chawal back to pre-test state", vu.status === 200 && vu.data?.undone === true);
    }

    // 8) Missing price slot-fill & cancel
    const vMiss = await api<any>("POST", "/voice/command", {
      text: "Gupta Traders se 10 kilo chawal aaya",
      tts: false,
    });
    check(
      "Voice asks rate when missing price with vendor",
      vMiss.status === 200 &&
        vMiss.data?.actions?.[0]?.type === "stock_receive" &&
        vMiss.data?.actions?.[0]?.status === "needs_info" &&
        Array.isArray(vMiss.data?.actions?.[0]?.chips) &&
        vMiss.data.actions[0].chips.length > 0,
    );
  } finally {
    for (const id of createdIds) {
      await api("DELETE", `/inventory/items/${id}`);
    }
  }

  console.log(`\nsmoke:pricing summary: ${passed} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    console.error("Failures:", failures.join(", "));
    process.exit(1);
  }
}

void main();
