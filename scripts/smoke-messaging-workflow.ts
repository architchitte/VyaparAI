/** Isolated messaging workflow test. Real WhatsApp is used only with --live-probe, and only for DEMO_PHONES. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getDb } from "../apps/api/src/lib/db";
import { logAudit } from "../apps/api/src/lib/audit";
import { env } from "../apps/api/src/lib/env";
import { installConsoleRedaction, maskPhone } from "../apps/api/src/lib/redact";
import { io } from "../apps/api/src/lib/realtimeClient";
import { getExpectedTwilioSignature, whatsappCallbackUrl } from "../apps/api/src/lib/twilioWhatsapp";
import { isAllowlisted } from "../apps/api/src/lib/whatsapp";
import { createProposal } from "../apps/api/src/services/proposals";
import { adminHeaders } from "./lib/envFile";
import { localApi, localBase } from "./lib/runner";

installConsoleRedaction();
const db = getDb();
const merchantId = randomUUID(), customerId = randomUUID(), supplierId = randomUUID(), itemId = randomUUID();
const live = process.argv.includes("--live-probe");
let retainFixture = false;
const tester = env.DEMO_PHONES?.split(",")[0]?.trim() ?? "";
const uniquePhone = `919${Date.now().toString().slice(-9)}`;
const results: Array<{ Check: string; Result: string; Detail: string }> = [];
const record = (Check: string, ok: boolean, Detail = "") => {
  results.push({ Check, Result: ok ? "PASS" : "FAIL", Detail });
  console.log(`${ok ? "PASS" : "FAIL"}: ${Check}${Detail ? ` (${Detail})` : ""}`);
  assert.ok(ok, Check);
};
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(localBase() + path, { method, headers: { "content-type": "application/json", "x-merchant-id": merchantId, ...adminHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30000) });
  const j = await r.json() as { data?: any; error?: { code: string; message: string } };
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j.error?.code ?? ""}`);
  return j.data;
}
async function message(proposalId: string) {
  const [m] = await db`select id, status, mock, wa_message_id, error_code from messages
    where merchant_id = ${merchantId} and proposal_id = ${proposalId} order by created_at desc limit 1`;
  return m;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function wait(check: () => Promise<boolean>, seconds = 45) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) { if (await check()) return true; await sleep(1000); }
  return false;
}
async function proposal(type: "udhaar_reminder" | "winback_offer" | "restock_order", extra = "") {
  return createProposal({ merchantId, type, customerId: type === "restock_order" ? undefined : customerId,
    supplierId: type === "restock_order" ? supplierId : undefined, createdBy: "merchant", allowResend: true,
    reason: "Isolated messaging workflow test " + extra,
    payload: type === "restock_order" ? { items: [{ item_id: itemId, name: "Test item", qty: 2, cost: 10 }], message: "VyaparAI workflow test supplier order; no real order.", estimated_cost: 10 }
      : type === "udhaar_reminder" ? { amount: 10, message: "VyaparAI workflow test reminder for test ledger. [Paytm link]" }
      : { offer_amount: 1, message: "VyaparAI workflow test offer. Please ignore this test." } });
}
async function main() {
  const snapshot = await localApi("GET", "/dev/mode");
  if (snapshot.status !== 200) throw new Error("API/admin access required");
  const events: Array<{ event: string; data: any }> = [];
  const socket = io(localBase(), { query: { merchantId }, transports: ["websocket", "polling"] });
  for (const name of ["proposal:updated", "message:status", "payment:new", "khata:updated"]) socket.on(name, (data: any) => events.push({ event: name, data }));
  let flagsChanged = false;
  try {
    const [queued] = await db`select count(*)::int as n from messages where status = 'queued' and send_at is not null`;
    record("No existing queued messages affected", queued!.n === 0);
    if (live) record("Live tester is allowlisted", Boolean(tester) && isAllowlisted(tester), maskPhone(tester));
    const mode = await localApi("POST", "/dev/mode", { mockWhatsapp: true, mockPaytm: true, mockLlm: true, pauseJobs: true });
    assert.equal(mode.status, 200); flagsChanged = true;
    await db.begin(async (tx) => {
      await tx`insert into merchants (id, shop_name, owner_name) values (${merchantId}, 'VyaparAI Messaging Test', 'Workflow Test')`;
      await tx`insert into customers (id, merchant_id, name, phone, opted_in) values (${customerId}, ${merchantId}, 'Workflow Tester', ${live ? tester : uniquePhone}, true)`;
      await tx`insert into suppliers (id, merchant_id, name, phone) values (${supplierId}, ${merchantId}, 'Workflow Supplier', ${uniquePhone})`;
      await tx`insert into items (id, merchant_id, supplier_id, name, category, cost_price, sell_price) values
        (${itemId}, ${merchantId}, ${supplierId}, 'Test item', 'test', 5, 6)`;
      await tx`insert into stock (merchant_id, item_id, current_qty) values (${merchantId}, ${itemId}, 10)`;
      await tx`insert into khata_entries (merchant_id, customer_id, type, amount, entry_source) values (${merchantId}, ${customerId}, 'credit', 10, 'manual')`;
      await logAudit(merchantId, "system", "workflow_fixture_created", "merchant", merchantId, { isolated: true }, tx);
    });
    if (!process.argv.includes("--live-only")) {
    const cancelled = await proposal("udhaar_reminder", "cancel");
    record("Proposal creation sends nothing", !(await message(cancelled.id)));
    await api("POST", `/proposals/${cancelled.id}/approve`, {});
    record("Approval queues message before send", (await message(cancelled.id))?.status === "queued");
    await api("POST", `/proposals/${cancelled.id}/undo`, {});
    record("Undo cancels queued message and payment link", (await message(cancelled.id))?.status === "cancelled" &&
      (await db`select status from payment_links where merchant_id = ${merchantId} and proposal_id = ${cancelled.id}`)[0]?.status === "cancelled");
    const p = await proposal("udhaar_reminder", "send");
    const approvedAt = Date.now();
    await api("POST", `/proposals/${p.id}/approve`, {});
    record("Dispatcher sends after grace period (mock)", await wait(async () => (await message(p.id))?.status === "sent"));
    record("Message uses mock transport", (await message(p.id))?.mock === true, `${Math.round((Date.now() - approvedAt) / 1000)}s including approval`);
    const [link] = await db`select paytm_link_id from payment_links where merchant_id = ${merchantId} and proposal_id = ${p.id}`;
    await api("POST", `/mock-paytm/pay/${link!.paytm_link_id}/complete`, { outcome: "success", payerName: "Workflow Tester" });
    record("Test link payment settles khata and completes proposal", (await api("GET", `/khata/${customerId}`)).balance === 0 && (await api("GET", `/proposals/${p.id}`)).status === "done");
    record("Payment and ledger socket events", events.some((e) => e.event === "payment:new") && events.some((e) => e.event === "khata:updated"));
    const offer = await proposal("winback_offer");
    await api("POST", `/proposals/${offer.id}/approve`, {});
    record("Offer queues through approval layer", (await message(offer.id))?.status === "queued");
    await api("POST", `/proposals/${offer.id}/undo`, {});
    const order = await proposal("restock_order");
    await api("POST", `/proposals/${order.id}/approve`, {});
    record("Supplier order queues and increases on-order stock", (await message(order.id))?.status === "queued" &&
      Number((await db`select on_order_qty from stock where merchant_id = ${merchantId} and item_id = ${itemId}`)[0]?.on_order_qty) === 2);
    await api("POST", `/proposals/${order.id}/undo`, {});
    record("Supplier undo cancels and reverts stock", (await message(order.id))?.status === "cancelled" &&
      Number((await db`select on_order_qty from stock where merchant_id = ${merchantId} and item_id = ${itemId}`)[0]?.on_order_qty) === 0);
    const sid = "SM" + randomUUID().replace(/-/g, "");
    const [callbackMessage] = await db.begin(async (tx) => {
      const result = await tx`insert into messages (merchant_id, to_phone, body, status, mock, wa_message_id)
        values (${merchantId}, ${uniquePhone}, 'Synthetic callback fixture', 'sent', false, ${sid}) returning id`;
      await logAudit(merchantId, "system", "workflow_callback_fixture", "message", result[0]!.id, { synthetic: true }, tx);
      return result;
    });
    const params = { AccountSid: env.TWILIO_ACCOUNT_SID!, MessageSid: sid, MessageStatus: "delivered" };
    const endpoint = whatsappCallbackUrl();
    const signature = getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN!, endpoint, params);
    const sendCallback = () => fetch(endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature }, body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(10000) });
    assert.equal((await sendCallback()).status, 200);
    record("Signed public delivery callback persisted (synthetic)", await wait(async () =>
      (await db`select status from messages where merchant_id = ${merchantId} and id = ${callbackMessage!.id}`)[0]?.status === "delivered", 15));
    await sendCallback(); await sleep(1500);
    const [audits] = await db`select count(*)::int as n from audit_log where merchant_id = ${merchantId} and entity_id = ${callbackMessage!.id} and action = 'whatsapp_status'`;
    record("Duplicate callbacks are idempotent", audits!.n === 1);
    record("Merchant receives message:status socket event", events.some((e) => e.event === "message:status" && e.data.providerMessageId === sid));
    record("Cancelled reminder never sent", (await message(cancelled.id))?.status === "cancelled");
    }
    if (live) {
      const probe = await proposal("winback_offer", "live probe");
      assert.equal((await localApi("POST", "/dev/mode", { mockWhatsapp: false })).status, 200);
      assert.equal((await localApi("GET", "/dev/mode")).data.flags.mockWhatsapp, false);
      await api("POST", `/proposals/${probe.id}/approve`, {});
      record("Live queue dispatch completed", await wait(async () => (await message(probe.id))?.status !== "queued"));
      const dispatched = await message(probe.id);
      console.log("Live queue transport:", { mock: dispatched?.mock, providerMessageId: dispatched?.wa_message_id, code: dispatched?.error_code });
      record("Live queue used Twilio transport", dispatched?.mock === false && /^(SM|MM)[a-f0-9]{32}$/i.test(dispatched?.wa_message_id ?? ""),
        dispatched?.wa_message_id?.startsWith("wamid.") ? "Legacy Meta worker consumed this shared queue message" : "");
      const finished = await wait(async () => { const m = await message(probe.id); return Boolean(m && ["failed", "delivered", "read"].includes(m.status)); }, 60);
      const m = await message(probe.id);
      retainFixture = Boolean(m?.wa_message_id && /^(SM|MM)/.test(m.wa_message_id) && !finished);
      const [audit] = await db`select count(*)::int as n from audit_log where merchant_id = ${merchantId} and entity_id = ${m!.id}`;
      record("Live dispatch outcome audited", finished && Number(audit!.n) > 0, `${m?.status}; code=${m?.error_code ?? "none"}`);
      results.push({ Check: "Live WhatsApp delivery", Result: ["delivered", "read"].includes(m?.status) ? "PASS" : "BLOCKED", Detail: `${m?.status}; code=${m?.error_code ?? "none"}` });
      if (!["delivered", "read"].includes(m?.status)) process.exitCode = 1;
    }
  } finally {
    if (flagsChanged) await localApi("POST", "/dev/mode", { ...snapshot.data.flags, pauseJobs: snapshot.data.pauseJobs });
    socket.disconnect();
    if (!retainFixture) await db`delete from merchants where id = ${merchantId}`;
    await db.end();
    console.table(results);
    console.log(retainFixture ? "Pending real delivery fixture retained for callback correlation; original runtime flags restored."
      : "Removed only the isolated workflow fixture; original runtime flags restored.");
  }
}
main().catch((err: unknown) => { console.error(err instanceof Error ? err.message : "Messaging workflow failed"); process.exitCode = 1; });
