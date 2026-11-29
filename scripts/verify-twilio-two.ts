/** Read-only by default. --send explicitly attempts at most two POSTs, Harsh first; no config changes. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { env, ENV_FILE } from "../apps/api/src/lib/env";
import { getDb } from "../apps/api/src/lib/db";
import { logAudit } from "../apps/api/src/lib/audit";
import { installConsoleRedaction, maskPhone } from "../apps/api/src/lib/redact";
import { channelRegistry } from "../apps/api/src/lib/channels";
import { sendText } from "../apps/api/src/lib/whatsapp";
import { twilioConfigProblem, twilioRequest, whatsappAddress } from "../apps/api/src/lib/twilioWhatsapp";
import { remindCustomer } from "../apps/api/src/services/reminders";
import { readEnvFile } from "./lib/envFile";

installConsoleRedaction();
const HARSH = "917028607967", VEDANT = "919987614157";
const TEXT = "VyaparAI test - payment reminder test, Rs 500 due today";
const originalEnvFile = fs.readFileSync(ENV_FILE);
const originalFetch = globalThis.fetch;
const originalFlags = { MOCK_WHATSAPP: env.MOCK_WHATSAPP, MOCK_LLM: env.MOCK_LLM, MOCK_PAYTM: env.MOCK_PAYTM, DEMO_PHONES: env.DEMO_PHONES, TWILIO_WHATSAPP_FROM: env.TWILIO_WHATSAPP_FROM };
let workflowOnly = false, workflowRequests = 0, sends = 0;
const responses: Array<{ sid?: string; status?: string; code?: number; message?: string; error_code?: number; error_message?: string }> = [];
const db = getDb();
const merchantId = randomUUID(), customerId = randomUUID();
const report: Record<string, unknown> = {};

// Hard gate every network send, including calls made deeper in application functions.
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("https://api.twilio.com/") && init?.method === "POST") {
    assert.match(url, /\/Messages\.json$/);
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get("From"), "whatsapp:+17372212163");
    if (workflowOnly) {
      assert.equal(form.get("To"), whatsappAddress(HARSH)); workflowRequests++;
      return new Response(JSON.stringify({ sid: "SM" + "0".repeat(32), status: "queued" }), { status: 201 });
    }
    assert.ok(sends < 2, "Two-message cap exceeded");
    assert.equal(form.get("To"), whatsappAddress(sends === 0 ? HARSH : VEDANT));
    assert.equal(form.get("Body"), TEXT);
    sends++; // Count attempts before the network call. Never retry a send.
    const r = await originalFetch(input, init);
    responses.push(await r.clone().json());
    return r;
  }
  return originalFetch(input, init);
};

async function testReminderPath() {
  const handler = channelRegistry.get("whatsapp")!;
  const previous = { MOCK_LLM: env.MOCK_LLM, MOCK_PAYTM: env.MOCK_PAYTM };
  env.MOCK_LLM = true; env.MOCK_PAYTM = true; workflowOnly = true;
  try {
    await db.begin(async (tx) => {
      await tx`insert into merchants (id, shop_name, owner_name) values (${merchantId}, 'Isolated Reminder Verification', 'Test')`;
      await tx`insert into customers (id, merchant_id, name, phone, opted_in) values (${customerId}, ${merchantId}, 'Harsh test', ${HARSH}, true)`;
      await tx`insert into khata_entries (merchant_id, customer_id, type, amount, entry_source) values (${merchantId}, ${customerId}, 'credit', 500, 'manual')`;
      await logAudit(merchantId, "system", "verification_fixture", "merchant", merchantId, { isolated: true }, tx);
    });
    // Keep the live shared queue untouched: an old worker cannot consume this fixture and exceed the cap.
    channelRegistry.register("whatsapp", { async send(input) {
      assert.equal(input.merchantId, merchantId);
      const result = await sendText(input.toPhone, input.body);
      assert.equal(result.status, "sent");
      return { channel: "whatsapp", status: "sent", details: { verificationTransportIntercepted: true } };
    } });
    await remindCustomer({ id: merchantId, shopName: "Isolated Reminder Verification", ownerName: "Test", maxOfferAmount: 30, language: "en" }, customerId);
    assert.equal(workflowRequests, 1);
    const [p] = await db`select status from proposals where merchant_id = ${merchantId}`;
    assert.equal(p!.status, "sent");
    report.reminderPath = "PASS: remindCustomer -> approval -> udhaar reminder executor -> WhatsApp channel -> sendText -> Twilio POST reached (transport intercepted; no extra message; shared queue not exercised)";
    console.log(report.reminderPath);
  } finally {
    channelRegistry.register("whatsapp", handler); workflowOnly = false; Object.assign(env, previous);
    await db`delete from merchants where id = ${merchantId}`;
  }
}

async function sendOnce(name: string, phone: string): Promise<boolean> {
  const result = await db.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`insert into messages (merchant_id, to_phone, body, template_name, status, mock, note)
      values (${env.DEMO_MERCHANT_ID!}, ${phone}, ${TEXT}, 'strict_two_message_test', 'queued', false, 'Explicit capped verification; no retry') returning id`;
    // No send_at is set, so other dispatchers cannot send this row.
    const outcome = await sendText(phone, TEXT);
    if (outcome.status === "sent") {
      assert.equal(outcome.mock, false);
      await tx`update messages set status = 'sent', wa_message_id = ${outcome.waMessageId}, sent_at = now()
        where merchant_id = ${env.DEMO_MERCHANT_ID!} and id = ${row!.id}`;
    } else await tx`update messages set status = 'failed', error = ${outcome.reason}, error_code = ${outcome.code ?? null}
      where merchant_id = ${env.DEMO_MERCHANT_ID!} and id = ${row!.id}`;
    await logAudit(env.DEMO_MERCHANT_ID!, "merchant", "strict_whatsapp_verification", "message", row!.id,
      { provider: "twilio", result: outcome }, tx);
    return outcome;
  });
  const raw = responses[responses.length - 1];
  const initial = { sid: result.status === "sent" ? result.waMessageId : null,
    status: result.status === "failed" ? "failed" : raw?.status ?? "accepted", errorCode: raw?.error_code ?? raw?.code ?? (result.status === "failed" ? result.code : null),
    errorMessage: raw?.error_message ?? raw?.message ?? (result.status === "failed" ? result.reason : null) };
  console.log(`${name} initial (${maskPhone(phone)}):`, initial);
  if (result.status !== "sent") { report[name] = { ...initial, passed: false }; return false; }
  console.log(`${name}: waiting 20 seconds before the single status fetch`);
  await new Promise((resolve) => setTimeout(resolve, 20000));
  const final = await twilioRequest<{ sid: string; status: string; error_code: number | null; error_message: string | null }>(`/Messages/${result.waMessageId}.json`);
  const outcome = { sid: final.sid, status: final.status, errorCode: final.error_code, errorMessage: final.error_message,
    passed: final.status === "delivered" || final.status === "read" };
  console.log(`${name} after 20 seconds:`, outcome);
  report[name] = outcome;
  return outcome.passed;
}

async function main() {
  const file = readEnvFile();
  const keys = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM"] as const;
  const credentialsLoaded = !twilioConfigProblem() && keys.every((key) => env[key] === file[key]);
  const senderMatches = credentialsLoaded && whatsappAddress(env.TWILIO_WHATSAPP_FROM!) === "whatsapp:+17372212163";
  const valid = credentialsLoaded && senderMatches;
  console.log("Env:", { passed: valid, sid: env.TWILIO_ACCOUNT_SID ? `AC...${env.TWILIO_ACCOUNT_SID.slice(-4)}` : "missing",
    authTokenPresent: Boolean(env.TWILIO_AUTH_TOKEN), sender: maskPhone(env.TWILIO_WHATSAPP_FROM ?? "") });
  report.env = { passed: valid, credentialsLoaded, senderMatches }; assert.ok(credentialsLoaded, "Credentials must load correctly from apps/api/.env");
  if (!senderMatches) console.log("Saved sender differs from requested trial sender; using the requested sender in this process only");
  env.TWILIO_WHATSAPP_FROM = "whatsapp:+17372212163";
  const account = await twilioRequest<{ status: string; type: string }>(".json");
  report.client = account.status === "active"; console.log("Twilio client:", { passed: report.client, accountStatus: account.status, accountType: account.type });
  assert.ok(report.client, "Twilio account must be active");
  assert.ok(env.DEMO_MERCHANT_ID && env.DATABASE_URL, "Database required to track callback results");
  env.MOCK_WHATSAPP = false; env.DEMO_PHONES = `${HARSH},${VEDANT}`; // In this process only; .env and API runtime flags unchanged.
  await testReminderPath();
  const harshSucceeded = await sendOnce("Harsh", HARSH);
  if (harshSucceeded) await sendOnce("Vedant", VEDANT);
  else { report.Vedant = { passed: false, status: "NOT_SENT", reason: "Harsh delivery did not succeed; second send prohibited" }; console.log("Vedant: NOT SENT because Harsh test did not succeed"); }
}
async function reportOnly() {
  const rows = await db`select id, wa_message_id, status, error_code, error, sent_at, created_at
    from messages where merchant_id = ${env.DEMO_MERCHANT_ID!} and template_name = 'strict_two_message_test'
    order by created_at desc limit 4`;
  console.log("Recorded capped verification:", rows);
  const recent = await twilioRequest<{ messages: Array<{ sid: string; status: string; body: string; to: string; error_code: number | null; error_message: string | null; date_created: string }> }>("/Messages.json?PageSize=10");
  console.log("Matching provider records:", recent.messages.filter((m) => m.body === TEXT).map(({ body, to, ...m }) => ({ ...m, to: maskPhone(to) })));
}
(process.argv.includes("--send") ? main() : reportOnly()).catch((err: unknown) => { report.failure = err instanceof Error ? err.message : "Verification failed"; console.error(report.failure); process.exitCode = 1; })
  .finally(async () => {
    globalThis.fetch = originalFetch; Object.assign(env, originalFlags);
    await db.end();
    assert.ok(originalEnvFile.equals(fs.readFileSync(ENV_FILE)), ".env was changed during verification");
    console.log("FINAL REPORT", JSON.stringify({ ...report, realSendAttempts: sends, envFileUnchanged: true }));
  });
