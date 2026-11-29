import assert from "node:assert/strict";
import test from "node:test";
import { env } from "./env";
import { sendText, reasonFor, pingWhatsapp } from "./whatsapp";
import { redact } from "./redact";
import { parseTwilioContentVariables, sendTwilioMessage, whatsappAddress } from "./twilioWhatsapp";

test("WhatsApp address and template variable validation", () => {
  assert.equal(whatsappAddress("9876543210"), "whatsapp:+919876543210");
  assert.equal(whatsappAddress("whatsapp:+14155238886"), "whatsapp:+14155238886");
  assert.throws(() => whatsappAddress(""));
  assert.deepEqual(parseTwilioContentVariables('{"1":"hello"}'), { "1": "hello" });
  for (const value of ["invalid", "[]", "null", '{"1":42}']) assert.throws(() => parseTwilioContentVariables(value));
  assert.match(reasonFor("63015", ""), /Sandbox join/);
  assert.match(reasonFor("63016", ""), /24 ghante/);
  assert.equal(redact("from whatsapp:+14155238886 to +919876543210"), "from whatsapp:41xxxxxx86 to 98xxxxxx10");
});

test("Twilio transport enforces mocks/allowlist, sends form + callback, templates and maps failures", async () => {
  const previous = { TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN,
    TWILIO_WHATSAPP_FROM: env.TWILIO_WHATSAPP_FROM, API_BASE_URL: env.API_BASE_URL,
    MOCK_WHATSAPP: env.MOCK_WHATSAPP, DEMO_PHONES: env.DEMO_PHONES };
  const originalFetch = globalThis.fetch;
  Object.assign(env, { TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "test-token",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886", API_BASE_URL: "https://public.example.test", DEMO_PHONES: "919876543210", MOCK_WHATSAPP: true });
  let calls = 0; let responseCode = 201;
  let captured: RequestInit | undefined;
  globalThis.fetch = async (url, init) => {
    calls++; captured = init;
    assert.match(String(url), /^https:\/\/api.twilio.com\/2010-04-01\/Accounts\/AC[a-f0-9]{32}\/Messages.json$/);
    return new Response(JSON.stringify(responseCode === 201 ? { sid: "SM" + "b".repeat(32), status: "queued" }
      : { code: 63016, message: "Outside window" }), { status: responseCode });
  };
  try {
    assert.equal((await sendText("919876543210", "approved text")).status, "sent");
    assert.equal(calls, 0);
    env.MOCK_WHATSAPP = false;
    const blocked = await sendText("919999999999", "approved text");
    assert.equal(blocked.status === "sent" && blocked.mock, true); assert.equal(calls, 0);
    const sent = await sendText("919876543210", "approved text");
    assert.equal(sent.status, "sent");
    assert.equal(sent.status === "sent" && sent.mock, false);
    assert.equal(calls, 1);
    let form = new URLSearchParams(captured?.body as string);
    assert.equal((captured?.headers as Record<string, string>).authorization,
      `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64")}`);
    assert.equal(form.get("To"), "whatsapp:+919876543210");
    assert.equal(form.get("Body"), "approved text");
    assert.equal(form.get("StatusCallback"), "https://public.example.test/whatsapp/status");
    await sendTwilioMessage("919876543210", { contentSid: "HX" + "c".repeat(32), variables: { "1": "example" } });
    form = new URLSearchParams(captured?.body as string);
    assert.equal(form.has("Body"), false); assert.equal(form.get("ContentSid"), "HX" + "c".repeat(32));
    assert.deepEqual(JSON.parse(form.get("ContentVariables")!), { "1": "example" });
    responseCode = 400;
    const failed = await sendText("919876543210", "approved text");
    assert.equal(failed.status, "failed");
    if (failed.status === "failed") { assert.equal(failed.code, "63016"); assert.match(failed.reason, /24 ghante/); }
    env.TWILIO_AUTH_TOKEN = undefined;
    const before = calls;
    assert.equal((await sendText("919876543210", "approved text")).status, "failed"); assert.equal(calls, before);
    assert.equal((await pingWhatsapp()).ok, false); assert.equal(calls, before);
    env.TWILIO_AUTH_TOKEN = "test-token";
    assert.equal(redact(`credentials ${env.TWILIO_ACCOUNT_SID} test-token`), "credentials [redacted] [redacted]");
  } finally { Object.assign(env, previous); globalThis.fetch = originalFetch; }
});
