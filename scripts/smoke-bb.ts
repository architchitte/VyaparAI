/**
 * B-B smoke test against a RUNNING API:
 *   npm run smoke:bb [-- http://localhost:4000]
 * Tests:
 *  - scan-all produces all 4 categories: stock_order, festive_restock, udhaar, payment
 *  - winback_offer is hidden from GET /proposals
 *  - dedup while pending / sent
 *  - approve (with edits.items on restock, pay link in udhaar/payment, vendor phone & numbered list + total) & undo for all 4
 *  - POST /payments/followup & GET /payments/counter-qr
 *  - socket payment:new emitted with { transaction: { id, amount, payerName, source, paidAt }, displayName } for both Paytm webhook and cash sale
 */
import { randomUUID } from "node:crypto";
import { createSql } from "../apps/api/src/lib/db";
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

async function main(): Promise<void> {
  console.log(`B-B smoke test → ${BASE}\n`);
  const health = await api("GET", "/health");
  check("GET /health ok", health.status === 200 && health.data?.database?.ok === true);
  const merchantId: string = health.data?.demoMerchantId;

  const mode0 = await api("GET", "/dev/mode");
  const origFlags = mode0.data?.flags;
  // Switch Paytm, WhatsApp & LLM to mock during the automated smoke run (keeps approve→undo fast
  // inside the 20 s grace window and offline-safe), then restore exact original flags in finally.
  await api("POST", "/dev/mode", { mockPaytm: true, mockWhatsapp: true, mockLlm: true });

  const sql = createSql({ max: 1 });
  const tempTxnIds: string[] = [];
  const tempProposalIds: string[] = [];
  const createdLinkIds: string[] = [];
  const tempSupplierId = randomUUID();
  const tempItemId = randomUUID();
  let createdTempRestockFixtures = false;
  let savedDeepakLastContacted: Date | null = null;
  let deepakId: string | null = null;

  const socket = io(BASE, { transports: ["websocket", "polling"], query: { merchantId }, reconnection: false });
  const paymentEvents: any[] = [];
  socket.on("payment:new", (payload: any) => paymentEvents.push(payload));
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, 2000);
    socket.on("joined", () => {
      clearTimeout(t);
      resolve();
    });
  });

  try {
    // Prepare clean test conditions for all 4 categories:
    // Clear existing pending test proposals for the demo shop? Only handle failures cleanly:
    const [deepak] = await sql<{ id: string; last_contacted_at: Date | null }[]>`
      select id, last_contacted_at from customers where merchant_id = ${merchantId} and name = 'Deepak Tiwari'`;
    if (deepak) {
      deepakId = deepak.id;
      savedDeepakLastContacted = deepak.last_contacted_at;
      await sql`update customers set last_contacted_at = null where id = ${deepak.id}`;
      await sql`delete from proposals where merchant_id = ${merchantId} and customer_id = ${deepak.id} and type = 'udhaar_reminder' and status in ('pending','approved','sent')`;
    }

    // Ensure at least one eligible FAILED transaction exists so paymentScan triggers payment_followup
    const [priya] = await sql<{ id: string }[]>`
      select id from customers where merchant_id = ${merchantId} and name = 'Priya Nair'`;
    const failedTxnId = randomUUID();
    await sql`
      insert into transactions (id, merchant_id, customer_id, payer_name, amount, status, source, payment_mode, paid_at)
      values (${failedTxnId}, ${merchantId}, ${priya?.id ?? null}, 'Priya Nair', 420, 'FAILED', 'payment_link', 'UPI', now() - interval '5 minutes')`;
    tempTxnIds.push(failedTxnId);
    if (priya?.id) {
      await sql`delete from proposals where merchant_id = ${merchantId} and customer_id = ${priya.id} and type = 'payment_followup' and status in ('pending','approved','sent')`;
    }

    // Ensure a regular non-festival low-stock item with a supplier exists so scan-all produces stock_order
    await sql`
      insert into suppliers (id, merchant_id, name, phone, lead_days)
      values (${tempSupplierId}, ${merchantId}, 'Smoke Regular Vendor', '+919999900001', 2)`;
    await sql`
      insert into items (id, merchant_id, supplier_id, name, category, unit, pack_size, cost_price, sell_price)
      values (${tempItemId}, ${merchantId}, ${tempSupplierId}, 'Smoke Regular Biscuit (Box)', 'smoke_regular', 'box', 2, 120, 140)`;
    await sql`
      insert into stock (merchant_id, item_id, current_qty, on_order_qty)
      values (${merchantId}, ${tempItemId}, 1, 0)`;
    for (let d = 1; d <= 5; d++) {
      await sql`
        insert into item_sales (merchant_id, item_id, qty, sold_at)
        values (${merchantId}, ${tempItemId}, 4, now() - (${d} || ' days')::interval)`;
    }
    createdTempRestockFixtures = true;

    // 1) scan-all produces all 4 categories + winback_offer hidden + dedup
    console.log("1) scan-all, 4 categories, hide winback_offer & dedup");
    const scan1 = await api("POST", "/dev/jobs/scan-all/run");
    check("POST /dev/jobs/scan-all/run ok", scan1.status === 200 && scan1.data?.job === "scan-all");

    const pendingRes = await api("GET", "/proposals?status=pending");
    const pending: any[] = pendingRes.data?.proposals ?? [];
    const cats = new Set(pending.map((p) => p.category));
    check(
      "All 4 categories appear after scan-all",
      cats.has("stock_order") && cats.has("festive_restock") && cats.has("udhaar") && cats.has("payment"),
      `categories: ${[...cats].sort().join(", ")}`,
    );
    const paymentCatRes = await api("GET", "/proposals?status=pending&category=payment");
    check(
      "GET /proposals?category=payment returns payment_followup",
      (paymentCatRes.data?.proposals ?? []).some((p: any) => p.type === "payment_followup"),
    );
    check(
      "winback_offer hidden from GET /proposals",
      pending.every((p) => p.type !== "winback_offer") && pending.every((p) => Boolean(p.category)),
    );

    const scan2 = await api("POST", "/dev/jobs/scan-all/run");
    check(
      "repeat scan-all creates no duplicates while pending",
      scan2.data?.restock?.created === 0 &&
        scan2.data?.udhaar?.created === 0 &&
        scan2.data?.payment?.created === 0,
      `restock=${scan2.data?.restock?.created}, udhaar=${scan2.data?.udhaar?.created}, payment=${scan2.data?.payment?.created}`,
    );

    // 2) Approve + undo for each of the 4 categories + WhatsApp payload checks
    console.log("\n2) Approve & undo across all 4 categories");
    const picked = new Map<string, any>();
    for (const cat of ["stock_order", "festive_restock", "udhaar", "payment"]) {
      const p = pending.find((x) => x.category === cat);
      if (p) picked.set(cat, p);
    }

    const sentDedupChecks: string[] = [];
    for (const [cat, prop] of picked) {
      let edits: Record<string, unknown> | undefined;
      let expectedQty: number | undefined;
      if (cat === "stock_order" && Array.isArray(prop.payload?.items) && prop.payload.items.length > 0) {
        const firstItem = prop.payload.items[0];
        const pack = Number(firstItem.pack_size ?? 1);
        expectedQty = Number(firstItem.qty) + pack;
        edits = { items: [{ itemId: firstItem.item_id, qty: expectedQty }] };
      }

      const appr = await api("POST", `/proposals/${prop.id}/approve`, edits ? { edits } : undefined);
      const [msg] = await sql<{ to_phone: string; body: string; status: string }[]>`
        select to_phone, body, status from messages where proposal_id = ${prop.id} order by created_at desc limit 1`;

      let msgOk = Boolean(msg && msg.status === "queued");
      if (cat === "stock_order" || cat === "festive_restock") {
        const [sup] = await sql<{ phone: string | null }[]>`select phone from suppliers where id = ${prop.supplier?.id}`;
        msgOk &&=
          Boolean(sup?.phone && msg?.to_phone === sup.phone) &&
          /1\.\s+.+\s+—\s+\d+/.test(msg?.body ?? "") &&
          /Total:\s*₹/i.test(msg?.body ?? "");
        if (expectedQty !== undefined) {
          msgOk &&= appr.data?.proposal?.payload?.items?.[0]?.qty === expectedQty;
        }
      } else {
        msgOk &&= /http/i.test(msg?.body ?? "");
      }
      check(
        `approve ${cat} (${prop.type}) → queued WhatsApp verified`,
        appr.status === 200 && appr.data?.proposal?.status === "sent" && msgOk,
        msg?.body?.split("\n")[0]?.slice(0, 60),
      );

      // Check dedup while status=sent before undoing (keeps approve→undo well under the 20 s grace window)
      const jobForCat = cat === "stock_order" ? "restockScan" : cat === "udhaar" ? "udhaarScan" : cat === "payment" ? "paymentScan" : null;
      if (jobForCat) {
        const scanSent = await api("POST", `/dev/jobs/${jobForCat}/run`);
        if (scanSent.status === 200 && scanSent.data?.created === 0) {
          sentDedupChecks.push(cat);
        }
      }

      const undo = await api("POST", `/proposals/${prop.id}/undo`);
      const [msgU] = await sql<{ status: string }[]>`select status from messages where proposal_id = ${prop.id} order by created_at desc limit 1`;
      check(
        `undo ${cat} → status undone & message cancelled`,
        undo.status === 200 && undo.data?.proposal?.status === "undone" && msgU?.status === "cancelled",
      );
    }

    check(
      "scans skip proposals while status=sent (stock_order, udhaar, payment)",
      sentDedupChecks.length === 3,
      sentDedupChecks.join(", "),
    );

    // 3) POST /payments/followup + GET /payments/counter-qr + payment:new socket
    console.log("\n3) Follow-up endpoint, Counter QR & Socket payment:new");
    const fu = await api("POST", "/payments/followup", { amount: 500, customerName: "Sunita Devi" });
    if (fu.data?.id) tempProposalIds.push(fu.data.id);
    check(
      "POST /payments/followup creates payment_followup proposal",
      fu.status === 201 && fu.data?.type === "payment_followup" && fu.data?.category === "payment" && fu.data?.status === "pending",
      fu.data?.title,
    );

    const qr = await api("GET", "/payments/counter-qr?amount=50");
    const linkMatch = /mock-paytm\/pay\/(\d+)/.exec(qr.data?.url ?? "");
    check(
      "GET /payments/counter-qr?amount=50 → { qrDataUrl, url }",
      qr.status === 200 && String(qr.data?.qrDataUrl ?? "").startsWith("data:image/png;base64,") && Boolean(qr.data?.url),
      qr.data?.url,
    );

    if (linkMatch) {
      createdLinkIds.push(linkMatch[1]!);
      const pay = await api("POST", `/mock-paytm/pay/${linkMatch[1]}/complete`, { outcome: "success", payerName: "Phone Tester" });
      await new Promise((r) => setTimeout(r, 300));
      const webhookEv = paymentEvents.find((e) => e.transaction?.amount === 50 && e.transaction?.source === "payment_link");
      check(
        "Paytm webhook emits socket payment:new with payerName & displayName",
        pay.status === 200 &&
          Boolean(webhookEv?.transaction?.id) &&
          webhookEv?.transaction?.payerName === "Phone Tester" &&
          Boolean(webhookEv?.displayName),
        `displayName=${webhookEv?.displayName}`,
      );
    }

    const [cashItem] = await sql<{ id: string; sell_price: number }[]>`
      select i.id, i.sell_price from items i
      join stock s on s.item_id = i.id
      where i.merchant_id = ${merchantId} and not i.archived and i.sell_price > 0 and s.current_qty >= 2
      order by i.name limit 1`;
    if (cashItem) {
      const cashRes = await api("POST", "/inventory/cash-sale", { items: [{ itemId: cashItem.id, qty: 1 }] });
      await new Promise((r) => setTimeout(r, 300));
      const cashEv = paymentEvents.find((e) => e.transaction?.id === cashRes.data?.saleId && e.transaction?.source === "cash");
      check(
        "Cash sale emits socket payment:new with transaction & displayName",
        cashRes.status === 201 &&
          Boolean(cashEv?.transaction?.id) &&
          cashEv?.transaction?.payerName === "Cash Sale" &&
          Boolean(cashEv?.displayName),
        `amount=₹${cashEv?.transaction?.amount}`,
      );
      if (cashRes.data?.saleId) {
        await api("POST", `/inventory/cash-sale/${cashRes.data.saleId}/undo`);
        tempTxnIds.push(cashRes.data.saleId);
      }
    }
  } finally {
    socket.close();
    if (createdTempRestockFixtures) {
      await sql`delete from messages where proposal_id in (select id from proposals where supplier_id = ${tempSupplierId})`;
      await sql`delete from proposals where supplier_id = ${tempSupplierId}`;
      await sql`delete from item_sales where item_id = ${tempItemId}`;
      await sql`delete from stock where item_id = ${tempItemId}`;
      await sql`delete from items where id = ${tempItemId}`;
      await sql`delete from suppliers where id = ${tempSupplierId}`;
    }
    for (const id of tempProposalIds) {
      await sql`delete from proposals where id = ${id}`;
    }
    for (const tid of tempTxnIds) {
      await sql`delete from transactions where id = ${tid}`;
    }
    for (const lid of createdLinkIds) {
      await sql`delete from transactions where id in (select transaction_id from payment_links where paytm_link_id = ${lid} and transaction_id is not null)`;
      await sql`delete from payment_links where paytm_link_id = ${lid}`;
    }
    if (deepakId) {
      await sql`update customers set last_contacted_at = ${savedDeepakLastContacted} where id = ${deepakId}`;
    }
    await sql.end();
    if (origFlags) {
      await api("POST", "/dev/mode", origFlags).catch(() => {});
    }
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.error(`❌ B-B SMOKE FAILED: ${failures.join("; ")}`);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error("❌ B-B smoke error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
