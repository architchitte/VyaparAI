import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import express from "express";
import { getExpectedTwilioSignature } from "twilio";
import { env } from "../lib/env";
import { validSignature, whatsappRouter } from "./whatsapp";

test("Twilio signature binds exact public URL, query and all form parameters", () => {
  const url = "https://example.test/whatsapp/status?tag=a%20b";
  const params = { AccountSid: "AC" + "a".repeat(32), ExtraFutureField: "preserve + spaces", MessageStatus: "delivered" };
  const signature = getExpectedTwilioSignature("test-token", url, params);
  assert.equal(validSignature(url, params, signature, "test-token"), true);
  assert.equal(validSignature(url.replace("https:", "http:"), params, signature, "test-token"), false);
  assert.equal(validSignature(url.replace("a%20b", "different"), params, signature, "test-token"), false);
  assert.equal(validSignature(url, { ...params, ExtraFutureField: "changed" }, signature, "test-token"), false);
  assert.equal(validSignature(url, params, signature, "wrong-token"), false);
  assert.equal(validSignature(url, params, undefined, "test-token"), false);
});

test("Twilio routes reject unsigned/cross-account callbacks, use configured URL and return empty TwiML", async () => {
  const previous = { TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN,
    TWILIO_WHATSAPP_FROM: env.TWILIO_WHATSAPP_FROM, API_BASE_URL: env.API_BASE_URL };
  Object.assign(env, { TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "test-token",
    TWILIO_WHATSAPP_FROM: "whatsapp:+14155238886", API_BASE_URL: "https://public.example.test" });
  const app = express(); app.use(whatsappRouter); app.use(express.json());
  app.use((_req, res) => { res.sendStatus(418); });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (path: string, params: Record<string, string>, signed = true) => fetch(base + path, {
    method: "POST", body: new URLSearchParams(params).toString(), headers: { "content-type": "application/x-www-form-urlencoded",
      ...(signed ? { "x-twilio-signature": getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN!, env.API_BASE_URL + path, params) } : {}) },
  });
  try {
    const descriptor = await fetch(base + "/whatsapp/webhook").then((r) => r.json()) as { data: { provider: string } };
    assert.equal(descriptor.data.provider, "twilio");
    const params = { AccountSid: env.TWILIO_ACCOUNT_SID! }; // No MessageSid: safe empty probe, no DB calls.
    assert.equal((await post("/whatsapp/status", params, false)).status, 403);
    assert.equal((await post("/whatsapp/status?extra=1", params)).status, 200);
    assert.equal((await post("/whatsapp/status", { AccountSid: "AC" + "b".repeat(32) })).status, 403);
    assert.equal((await post("/whatsapp/webhook", { ...params, To: "whatsapp:+14155550000" })).status, 403);
    const incoming = await post("/whatsapp/webhook", { ...params, To: env.TWILIO_WHATSAPP_FROM! });
    assert.equal(incoming.status, 200); assert.match(incoming.headers.get("content-type") ?? "", /xml/);
    assert.match(await incoming.text(), /<Response><\/Response>/);
    env.TWILIO_AUTH_TOKEN = undefined;
    assert.equal((await post("/whatsapp/status", params, false)).status, 503);
  } finally {
    Object.assign(env, previous); server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
