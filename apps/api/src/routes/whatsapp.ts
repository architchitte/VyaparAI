import express, { Router } from "express";
import { validateRequest } from "twilio";
import { z } from "zod";
import { env } from "../lib/env";
import { apiBaseUrl } from "../lib/publicUrl";
import { redact } from "../lib/redact";
import { twilioConfigProblem, whatsappAddress, whatsappCallbackUrl } from "../lib/twilioWhatsapp";
import { enqueueWhatsappWebhook } from "../services/whatsappInbox";

export const whatsappRouter = Router();
export function validSignature(url: string, params: Record<string, string>, signature: string | undefined, token: string): boolean {
  return Boolean(signature && token && validateRequest(token, signature, url, params));
}
whatsappRouter.get("/whatsapp/webhook", (_req, res) => {
  res.json({ data: { provider: "twilio", incomingWebhook: whatsappCallbackUrl("/whatsapp/webhook"), statusCallback: whatsappCallbackUrl() } });
});
whatsappRouter.post(["/whatsapp/webhook", "/whatsapp/status"], express.urlencoded({ extended: false, limit: "100kb" }), async (req, res) => {
  if (twilioConfigProblem()) { res.sendStatus(503); return; }
  const parsed = z.record(z.string(), z.string()).safeParse(req.body);
  if (!parsed.success) { res.sendStatus(400); return; }
  const params = parsed.data;
  // Use configured public origin, never untrusted Host/X-Forwarded-* headers behind a tunnel.
  const url = `${apiBaseUrl()}${req.originalUrl}`;
  if (!validSignature(url, params, req.header("x-twilio-signature"), env.TWILIO_AUTH_TOKEN!) || params.AccountSid !== env.TWILIO_ACCOUNT_SID) {
    console.warn("[whatsapp] rejected Twilio callback: invalid signature/account (check API_BASE_URL and Auth Token)");
    res.sendStatus(403); return;
  }
  const kind = req.path === "/whatsapp/status" ? "status" : "incoming";
  if (kind === "incoming" && params.To !== whatsappAddress(env.TWILIO_WHATSAPP_FROM!)) { res.sendStatus(403); return; }
  try {
    await enqueueWhatsappWebhook(Buffer.from(JSON.stringify({ provider: "twilio", kind, params })));
    // Empty TwiML acknowledges incoming messages without automatically sending a reply.
    if (kind === "incoming") res.type("text/xml").send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response></Response>");
    else res.sendStatus(200);
  } catch (err) {
    console.error(redact(`[whatsapp] callback enqueue failed: ${err instanceof Error ? err.message : String(err)}`));
    res.sendStatus(503);
  }
});
