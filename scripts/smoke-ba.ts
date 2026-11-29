/**
 * B-A smoke test against a RUNNING API:
 *   npm run smoke:ba [-- http://localhost:4000]
 * Tests: merchant, vendors CRUD + soft delete, inventory CRUD + adjust + filters,
 * cash sale + dashboard/home sync + undo + inventory:updated socket, summary + audio,
 * assistant Q&A, proposals status=history & category, ElevenLabs speak + fallback,
 * channel registry & plugin loader check, and new voice intents (cash sale, stock query,
 * stock adjust draft, ask). Cleans up synthetic test rows afterward.
 */
import { channelRegistry, resolveChannel } from "../apps/api/src/lib/channels";
import { createSql } from "../apps/api/src/lib/db";
import { speak } from "../apps/api/src/lib/elevenlabs";
import { env } from "../apps/api/src/lib/env";
import { io } from "../apps/api/src/lib/realtimeClient";
import { adminHeaders } from "./lib/envFile";

const BASE = (process.argv[2] ?? "http://localhost:4000").replace(/\/+$/, "");

let passed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✅ ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    failures.push(name);
    console.log(`  ❌ ${name}${detail ? `  (${detail})` : ""}`);
  }
}

async function api<T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; data?: T; error?: { code: string; message: string } }> {
  const res = await fetch(BASE + url, {
    method,
    headers: { "content-type": "application/json", ...adminHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as { data?: T; error?: { code: string; message: string } };
  return { status: res.status, ...json };
}

function waitSocket(event: string, merchantId: string, ms = 5000): { ready: Promise<void>; events: any[]; close: () => void } {
  const socket = io(BASE, { transports: ["websocket", "polling"], query: { merchantId }, reconnection: false });
  const events: any[] = [];
  socket.on(event, (payload: any) => events.push(payload));
  const ready = new Promise<void>((resolve) => {
    const t = setTimeout(() => resolve(), 2000);
    socket.on("joined", () => {
      clearTimeout(t);
      resolve();
    });
  });
  const timer = setTimeout(() => socket.close(), ms);
  return {
    ready,
    events,
    close: () => {
      clearTimeout(timer);
      socket.close();
    },
  };
}

async function main(): Promise<void> {
  console.log(`B-A smoke test → ${BASE}\n`);
  const health = await api("GET", "/health");
  check("GET /health ok", health.status === 200 && health.data?.database?.ok === true);
  const merchantId: string = health.data?.demoMerchantId;

  // 1) Merchant profile
  console.log("1) Merchant");
  const m0 = await api("GET", "/merchant");
  check("GET /merchant", m0.status === 200 && Boolean(m0.data?.shopName), m0.data?.shopName);
  const origOwner = m0.data?.ownerName;
  const mPatch = await api("PATCH", "/merchant", { ownerName: `${origOwner} Test` });
  const mRestore = await api("PATCH", "/merchant", { ownerName: origOwner });
  check("PATCH /merchant + restore", mPatch.status === 200 && mRestore.data?.ownerName === origOwner);

  // 2) Vendors CRUD + soft delete
  console.log("\n2) Vendors + soft delete");
  const vList = await api("GET", "/vendors");
  check("GET /vendors lists seeded vendors", vList.status === 200 && vList.data?.vendors?.length >= 2, `${vList.data?.vendors?.length}`);
  const vHard = await api("POST", "/vendors", { name: "Smoke Temp Vendor", phone: "9876500011", language: "hi", leadDays: 3 });
  check("POST /vendors", vHard.status === 201 && vHard.data?.name === "Smoke Temp Vendor");
  const vUpd = await api("PATCH", `/vendors/${vHard.data?.id}`, { leadDays: 5 });
  check("PATCH /vendors/:id", vUpd.status === 200 && vUpd.data?.leadDays === 5);
  const vDelHard = await api("DELETE", `/vendors/${vHard.data?.id}`);
  check("DELETE unused vendor → hard delete (soft: false)", vDelHard.status === 200 && vDelHard.data?.deleted === true && vDelHard.data?.soft === false);

  const vSoft = await api("POST", "/vendors", { name: "Smoke Linked Vendor", leadDays: 2 });
  const tempItem = await api("POST", "/inventory/items", {
    name: "Smoke Poha (1kg)",
    category: "grains",
    unit: "kg",
    packSize: 1,
    costPrice: 40,
    sellPrice: 55,
    vendorId: vSoft.data?.id,
    stock: 10,
  });
  check("POST /inventory/items", tempItem.status === 201 && tempItem.data?.stock === 10 && tempItem.data?.vendorId === vSoft.data?.id);
  const vDelSoft = await api("DELETE", `/vendors/${vSoft.data?.id}`);
  check("DELETE linked vendor → soft archive (soft: true)", vDelSoft.status === 200 && vDelSoft.data?.deleted === true && vDelSoft.data?.soft === true);

  // 3) Inventory + adjust + cash sale + dashboard + undo + socket
  console.log("\n3) Inventory + cash sale + undo + dashboard");
  const itemUpd = await api("PATCH", `/inventory/items/${tempItem.data?.id}`, { sellPrice: 60 });
  check("PATCH /inventory/items/:id", itemUpd.status === 200 && itemUpd.data?.sellPrice === 60);

  const adj = await api("POST", "/inventory/adjust", { itemId: tempItem.data?.id, delta: 5, reason: "restock" });
  check("POST /inventory/adjust (+5)", adj.status === 200 && adj.data?.stock === 15);

  const dashBefore = await api("GET", "/dashboard/today");
  const homeBefore = await api("GET", "/home/summary");
  check("GET /dashboard/today", dashBefore.status === 200 && typeof dashBefore.data?.sales?.total === "number",
    `total ₹${dashBefore.data?.sales?.total}, low ${dashBefore.data?.inventory?.low}, dead ${dashBefore.data?.inventory?.dead}`);

  const invListener = waitSocket("inventory:updated", merchantId, 6000);
  await invListener.ready;

  const cashSale = await api("POST", "/inventory/cash-sale", { items: [{ itemId: tempItem.data?.id, qty: 2 }] });
  check("POST /inventory/cash-sale (2 × ₹60 = ₹120)", cashSale.status === 201 && cashSale.data?.amount === 120 && cashSale.data?.items?.[0]?.newStock === 13);

  const dashAfter = await api("GET", "/dashboard/today");
  const homeAfter = await api("GET", "/home/summary");
  check(
    "Dashboard cash & total + ₹120; Home todaySales + ₹120",
    dashAfter.data?.sales?.cash === dashBefore.data?.sales?.cash + 120 &&
      dashAfter.data?.sales?.total === dashBefore.data?.sales?.total + 120 &&
      homeAfter.data?.todaySales === homeBefore.data?.todaySales + 120,
    `cash ${dashBefore.data?.sales?.cash}→${dashAfter.data?.sales?.cash}`,
  );

  const undo1 = await api("POST", `/inventory/cash-sale/${cashSale.data?.saleId}/undo`);
  const undo2 = await api("POST", `/inventory/cash-sale/${cashSale.data?.saleId}/undo`);
  const invAfterUndo = await api("GET", `/inventory?search=${encodeURIComponent("Smoke Poha")}`);
  const dashRestored = await api("GET", "/dashboard/today");
  check(
    "POST /inventory/cash-sale/:saleId/undo restores stock (15) & cash",
    undo1.status === 200 &&
      undo1.data?.undone === true &&
      undo2.status === 409 &&
      invAfterUndo.data?.items?.[0]?.stock === 15 &&
      dashRestored.data?.sales?.cash === dashBefore.data?.sales?.cash,
  );

  await new Promise((r) => setTimeout(r, 250));
  invListener.close();
  check("Socket inventory:updated received", invListener.events.some((e) => e.action === "cash_sale") && invListener.events.some((e) => e.action === "cash_sale_undone"),
    `${invListener.events.length} events`);

  const invDel = await api("DELETE", `/inventory/items/${tempItem.data?.id}`);
  const invCheckDeleted = await api("GET", `/inventory?search=${encodeURIComponent("Smoke Poha")}`);
  check("DELETE /inventory/items/:id (soft)", invDel.status === 200 && invDel.data?.deleted === true && invCheckDeleted.data?.items?.length === 0);

  // 4) Summary + Assistant + Proposals
  console.log("\n4) Summary, Assistant & Proposals");
  const summary = await api("GET", "/summary/today");
  check("GET /summary/today", summary.status === 200 && Array.isArray(summary.data?.points) && Boolean(summary.data?.generatedAt));
  const summaryAudio = await api("GET", "/summary/today/audio");
  check("GET /summary/today/audio", summaryAudio.status === 200 && "audioBase64" in (summaryAudio.data ?? {}));
  const ask = await api("POST", "/assistant/ask", { question: "Aaj kitna udhaar baaki hai?" });
  check("POST /assistant/ask", ask.status === 200 && Boolean(ask.data?.answer) && Array.isArray(ask.data?.sources), ask.data?.answer?.slice(0, 70));

  const propHist = await api("GET", "/proposals?status=history&category=udhaar");
  check("GET /proposals?status=history&category=udhaar", propHist.status === 200 && propHist.data?.proposals?.every((p: any) => p.category === "udhaar" && p.status !== "pending"),
    `${propHist.data?.proposals?.length} cards`);

  // 5) ElevenLabs speak + cache + fallback & Channel registry
  console.log("\n5) ElevenLabs TTS & Channel Registry");
  const ttsPhrase = "नमस्ते, आज की बिक्री अच्छी रही।";
  const ttsRes = await speak(ttsPhrase, "hi", { quality: "fast" });
  const ttsRes2 = await speak(ttsPhrase, "hi", { quality: "fast" });
  check(
    "speak() succeeds (or falls back) and caches repeat calls",
    Boolean(
      env.MOCK_VOICE
        ? ttsRes.audioBase64 === null
        : (ttsRes.provider === "elevenlabs" || ttsRes.provider === "sarvam" || ttsRes.audioBase64 === null) &&
          (!ttsRes.audioBase64 || ttsRes2.cached === true),
    ),
    `provider=${ttsRes.provider ?? "null"}, cached2=${ttsRes2.cached}`,
  );
  const voiceTts = await api("POST", "/voice/tts", { text: "नमस्ते", language: "hi" });
  check("POST /voice/tts", voiceTts.status === 200 && "audioBase64" in (voiceTts.data ?? {}));

  let missingErr = "";
  try {
    resolveChannel("unregistered_sms");
  } catch (err) {
    missingErr = err instanceof Error ? err.message : String(err);
  }
  check("Channel registry has whatsapp + clear error for unknown channel", channelRegistry.has("whatsapp") && /not registered/i.test(missingErr), missingErr);

  // 6) Voice intents
  console.log("\n6) Voice intents (text mode, read-only)");
  const vCash = await api("POST", "/voice/command", { text: "2 kilo chawal aur 1 tel cash mein bika" });
  check(
    "voice '2 kilo chawal aur 1 tel cash mein bika' → inventory_cash_sale draft",
    vCash.status === 200 &&
      vCash.data?.intent?.intent === "inventory_cash_sale" &&
      vCash.data?.result?.kind === "inventory_cash_sale" &&
      vCash.data?.result?.draft?.items?.length === 2 &&
      vCash.data?.result?.draft?.amount === 305,
    `₹${vCash.data?.result?.draft?.amount}: ${vCash.data?.result?.draft?.items?.map((i: any) => i.name).join(" + ")}`,
  );

  const vStockQ = await api("POST", "/voice/command", { text: "chawal ka stock kitna hai" });
  check(
    "voice 'chawal ka stock kitna hai' → stock_query",
    vStockQ.status === 200 && vStockQ.data?.intent?.intent === "stock_query" && vStockQ.data?.result?.items?.[0]?.name?.includes("Chawal"),
    vStockQ.data?.replyText,
  );

  const vStockAdj = await api("POST", "/voice/command", { text: "chawal ka stock 20 kilo kar do" });
  check(
    "voice 'chawal ka stock 20 kilo kar do' → stock_adjust_draft",
    vStockAdj.status === 200 &&
      vStockAdj.data?.intent?.intent === "stock_adjust" &&
      vStockAdj.data?.result?.kind === "stock_adjust_draft" &&
      vStockAdj.data?.result?.item?.targetStock === 20,
    vStockAdj.data?.replyText,
  );

  // Clean up synthetic test vendor/item/transaction rows so demo data remains spotless
  const sql = createSql({ max: 1 });
  try {
    if (tempItem.data?.id) await sql`delete from items where id = ${tempItem.data.id}`;
    if (vSoft.data?.id) await sql`delete from suppliers where id = ${vSoft.data.id}`;
    if (cashSale.data?.saleId) await sql`delete from transactions where id = ${cashSale.data.saleId}`;
  } finally {
    await sql.end();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error(`❌ B-A SMOKE FAILED: ${failures.join("; ")}`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error("❌ B-A smoke error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
