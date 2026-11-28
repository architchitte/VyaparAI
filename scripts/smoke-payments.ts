/**
 * Payments smoke test (MOCK_PAYTM=true) against a RUNNING API on seeded data.
 *   npm run smoke:payments [-- http://host:4000] [--keep]
 * Drives the whole pipeline: link → mock cashier → signed webhook → status check → DB → Socket.IO.
 * Afterwards it deletes the rows it created (unless --keep), so the demo numbers stay intact.
 */
import { createSql } from "../apps/api/src/lib/db";
import { env } from "../apps/api/src/lib/env";
import { io, type Socket } from "../apps/api/src/lib/realtimeClient";
import { adminHeaders } from "./lib/envFile";

const args = process.argv.slice(2);
// Default: this machine (pass the tunnel URL as an argument to test through cloudflared).
const BASE = (args.find((a) => !a.startsWith("--")) ?? `http://localhost:${env.PORT}`).replace(/\/+$/, "");
const KEEP = args.includes("--keep");

type Api<T = any> = { status: number; data?: T; error?: { code: string; message: string } };
const rows: Array<{ n: string; check: string; ok: boolean; detail: string }> = [];
const created = { orderIds: [] as string[], linkPaytmIds: [] as string[], proposalIds: [] as string[] };

async function call<T = any>(method: string, path: string, body?: unknown, form = false): Promise<Api<T>> {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...adminHeaders(), ...(body === undefined ? {} : { "content-type": form ? "application/x-www-form-urlencoded" : "application/json" }) },
    body: body === undefined ? undefined : form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as object;
  return { status: res.status, ...json };
}

function check(n: string, name: string, ok: boolean, detail = ""): void {
  rows.push({ n, check: name, ok, detail });
}

/**
 * Resolves with the first matching socket event, or null after `ms`. Generous default: an udhaar
 * webhook makes ~10 DB round trips through the Supabase pooler (~0.2 s each) before it emits.
 */
function waitFor(socket: Socket, event: string, match: (p: any) => boolean, ms = 10_000): Promise<any | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { socket.off(event, handler); resolve(null); }, ms);
    function handler(p: any) {
      if (!match(p)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(p);
    }
    socket.on(event, handler);
  });
}

async function payLink(linkPaytmId: string, outcome: "success" | "failure", payerName?: string) {
  const res = await call(`POST`, `/mock-paytm/pay/${linkPaytmId}/complete`, { outcome, payerName });
  if (res.data?.orderId) created.orderIds.push(res.data.orderId);
  return res;
}

async function main(): Promise<void> {
  console.log(`Payments smoke test → ${BASE}\n`);
  const health = await call("GET", "/health");
  if (!health.data?.mocks?.MOCK_PAYTM) {
    console.error("❌ The API is not in MOCK_PAYTM mode. Start it with MOCK_PAYTM=true (npm run dev:api) and retry.");
    process.exit(1);
  }
  const merchantId = health.data.demoMerchantId as string;
  const sql = createSql({ max: 1 });

  const socket = io(BASE, { query: { merchantId }, transports: ["websocket"] });
  await new Promise<void>((resolve, reject) => {
    socket.on("joined", () => resolve());
    socket.on("connect_error", (e) => reject(e));
    setTimeout(() => reject(new Error("socket did not connect")), 5000);
  });
  check("S0", "Socket.IO client joined room merchant:<id>", true, `merchant:${merchantId.slice(0, 8)}…`);

  try {
    // ── 1. ₹50 demo link → Pay (Success)
    const demo = await call("POST", "/payments/demo-link", { amount: 50 });
    const link50 = demo.data;
    if (link50) created.linkPaytmIds.push(link50.paytmLinkId);
    check("P1", "POST /payments/demo-link ₹50 → mock URL + QR",
      demo.status === 201 && /\/mock-paytm\/pay\//.test(link50?.shortUrl ?? "") && /^data:image\/png;base64,/.test(link50?.qrDataUrl ?? ""),
      link50?.shortUrl ?? demo.error?.message ?? "");

    const page = await fetch(`${BASE}/mock-paytm/pay/${link50?.paytmLinkId}`).then((r) => r.text());
    check("P2", "mock cashier page has Pay (Success) / Fail", page.includes("Pay (Success)") && page.includes(">Fail<"), "");

    const paymentEvent = waitFor(socket, "payment:new", (p) => p.transaction?.amount === 50);
    const paid = await payLink(link50.paytmLinkId, "success", "Smoke Tester");
    const orderId: string = paid.data?.orderId;
    check("P3", "Pay (Success) → signed webhook accepted", paid.status === 200 && paid.data?.webhookResponse?.data?.status === "SUCCESS",
      `order ${orderId}`);

    const [txnRow] = await sql<{ n: number; source: string; status: string; has_raw: boolean }[]>`
      select count(*)::int as n, max(source) as source, max(status) as status, bool_and(raw is not null) as has_raw
      from transactions where paytm_order_id = ${orderId}`;
    check("P4", "exactly 1 transaction (source payment_link, raw saved)",
      txnRow?.n === 1 && txnRow.source === "payment_link" && txnRow.status === "SUCCESS" && txnRow.has_raw === true,
      `rows=${txnRow?.n} source=${txnRow?.source} status=${txnRow?.status}`);

    const evt = await paymentEvent;
    check("P5", "socket 'payment:new' received", !!evt && evt.verified === true && evt.displayName === "Smoke Tester",
      evt ? `${evt.displayName} ₹${evt.transaction.amount}, verified=${evt.verified}, ${evt.minutesAgo} min` : "no event in 4 s");

    const check50 = await call("GET", "/payments/check?amount=50");
    check("P6", "/payments/check?amount=50 → received + verified", check50.data?.status === "received" && check50.data?.verified === true,
      `status=${check50.data?.status} verified=${check50.data?.verified}`);

    // ── 2. same webhook again
    const dupEvent = waitFor(socket, "payment:new", (p) => p.transaction?.paytmOrderId === orderId, 1500);
    const dup = await call("POST", "/paytm/webhook/link", paid.data?.webhookPayload, true);
    const [dupCount] = await sql<{ n: number }[]>`select count(*)::int as n from transactions where paytm_order_id = ${orderId}`;
    const afterDup = dupCount?.n;
    const dupEvt = await dupEvent;
    check("P7", "duplicate webhook → still exactly 1 transaction", dup.status === 200 && dup.data?.duplicate === true && afterDup === 1 && !dupEvt,
      `duplicate=${dup.data?.duplicate} rows=${afterDup} extraEvent=${!!dupEvt}`);

    // ── 3. tampered checksum
    const tampered = { ...paid.data?.webhookPayload, TXNAMOUNT: "5000.00" };
    const bad = await call("POST", "/paytm/webhook/link", tampered, true);
    check("P8", "tampered payload (TXNAMOUNT changed) → 400", bad.status === 400 && bad.error?.code === "INVALID_CHECKSUM", `${bad.status} ${bad.error?.code}`);

    // ── 4. ₹70 → Fail
    const link70 = (await call("POST", "/payments/demo-link", { amount: 70 })).data;
    if (link70) created.linkPaytmIds.push(link70.paytmLinkId);
    const failEvent = waitFor(socket, "payment:failed", (p) => p.transaction?.amount === 70);
    const failed = await payLink(link70.paytmLinkId, "failure");
    const check70 = await call("GET", "/payments/check?amount=70");
    const failEvt = await failEvent;
    check("P9", "₹70 Fail → check says failed + 'payment:failed' event",
      failed.status === 200 && check70.data?.status === "failed" && !!failEvt, `status=${check70.data?.status} event=${!!failEvt}`);

    // ── 5. udhaar link for Sunita Devi ₹1,200
    const sunita = (await call("GET", "/customers/search?name=Sunita")).data?.candidates?.[0];
    const before = (await call("GET", `/khata/${sunita?.customerId}`)).data;
    const udhaarLink = (await call("POST", "/payments/links", { amount: 1200, purpose: "udhaar", customerId: sunita?.customerId, description: "Udhaar Sunita Devi" })).data;
    if (udhaarLink) created.linkPaytmIds.push(udhaarLink.paytmLinkId);
    const khataEvent = waitFor(socket, "khata:updated", (p) => p.customerId === sunita?.customerId);
    const sunitaPaid = await payLink(udhaarLink.paytmLinkId, "success");
    const after = (await call("GET", `/khata/${sunita?.customerId}`)).data;
    const autoEntry = after?.entries?.find((e: any) => e.type === "payment" && e.source === "auto" && e.amount === 1200 && !e.undone);
    const kEvt = await khataEvent;
    check("P10", "Sunita Devi ₹1,200 udhaar link paid → balance 0 + auto khata payment",
      sunitaPaid.status === 200 && before?.balance === 1200 && after?.balance === 0 && !!autoEntry && kEvt?.balance === 0,
      `balance ${before?.balance} → ${after?.balance}, auto entry=${!!autoEntry}, khata:updated=${kEvt?.balance}`);

    // ── 6. link from a proposal → won_back
    const prop = (await call("POST", "/dev/proposals/test", { offerAmount: 10 })).data;
    if (prop?.id) created.proposalIds.push(prop.id);
    await call("POST", `/proposals/${prop?.id}/approve`);
    const offerLink = (await call("POST", "/payments/links", { amount: 99, purpose: "offer", proposalId: prop?.id, description: "Win back offer" })).data;
    if (offerLink) created.linkPaytmIds.push(offerLink.paytmLinkId);
    const propEvent = waitFor(socket, "proposal:updated", (p) => p.proposalId === prop?.id);
    await payLink(offerLink.paytmLinkId, "success", "Smoke Offer");
    const propAfter = (await call("GET", `/proposals/${prop?.id}`)).data;
    const pEvt = await propEvent;
    check("P11", "offer link from a proposal paid → proposal won_back", propAfter?.status === "won_back" && pEvt?.status === "won_back",
      `status=${propAfter?.status} event=${pEvt?.status}`);

    // ── 7. voice + projector page
    const voice = await call("POST", "/voice/command", { text: "50 aaya kya", tts: false });
    check("P12", "voice '50 aaya kya' → verified reply", voice.data?.replyText === "Haan, ₹50 aaya, Paytm se confirm hai.", voice.data?.replyText ?? voice.error?.message ?? "");
    const live = await fetch(`${BASE}/demo/live`).then(async (r) => ({ status: r.status, html: await r.text() }));
    const sio = await fetch(`${BASE}/socket.io/socket.io.js`).then((r) => r.status);
    check("P13", "GET /demo/live page + socket.io client served", live.status === 200 && live.html.includes("/socket.io/socket.io.js") && sio === 200,
      `page ${live.status}, socket.io.js ${sio}`);
  } finally {
    socket.close();
    if (!KEEP) await cleanup(sql);
    await sql.end();
  }

  console.log(`   ${"#".padEnd(4)}${"check".padEnd(66)}detail`);
  for (const r of rows) console.log(`${r.ok ? "✅" : "❌"} ${r.n.padEnd(4)}${r.check.padEnd(66)}${r.detail}`);
  const failedRows = rows.filter((r) => !r.ok);
  console.log(`\n${rows.length - failedRows.length} passed, ${failedRows.length} failed${KEEP ? " (rows kept: --keep)" : " (test rows cleaned up)"}`);
  if (failedRows.length) {
    console.error(`❌ PAYMENTS SMOKE FAILED: ${failedRows.map((r) => r.n).join(", ")}`);
    process.exit(1);
  }
  console.log("✅ Payments smoke test passed");
}

/** Remove what this run created (transactions, links, auto khata entries, the test proposal, their audit rows). */
async function cleanup(sql: ReturnType<typeof createSql>): Promise<void> {
  await sql.begin(async (tx) => {
    const txns = await tx<{ id: string }[]>`select id from transactions where paytm_order_id in ${tx(created.orderIds.length ? created.orderIds : ["-"])}`;
    const txnIds = txns.map((t) => t.id);
    const links = await tx<{ id: string }[]>`select id from payment_links where paytm_link_id in ${tx(created.linkPaytmIds.length ? created.linkPaytmIds : ["-"])}`;
    const linkIds = links.map((l) => l.id);
    const entries = txnIds.length ? await tx<{ id: string }[]>`select id from khata_entries where transaction_id in ${tx(txnIds)}` : [];
    const entityIds = [...txnIds, ...linkIds, ...entries.map((e) => e.id), ...created.proposalIds];
    if (entityIds.length) await tx`delete from audit_log where entity_id in ${tx(entityIds)}`;
    if (entries.length) await tx`delete from khata_entries where id in ${tx(entries.map((e) => e.id))}`;
    if (linkIds.length) await tx`delete from payment_links where id in ${tx(linkIds)}`;
    if (txnIds.length) await tx`delete from transactions where id in ${tx(txnIds)}`;
    if (created.proposalIds.length) await tx`delete from proposals where id in ${tx(created.proposalIds)}`;
  });
}

main().catch((err: unknown) => {
  console.error(`\n❌ Payments smoke test crashed: ${err instanceof Error ? err.message : err}`);
  console.error(`   Is the API running at ${BASE} with MOCK_PAYTM=true? (npm run dev:api)`);
  process.exit(1);
});
