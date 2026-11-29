/** Read saved Twilio delivery status; optional empty signed callback probe creates no delivery event. */
import { getDb } from "../apps/api/src/lib/db";
import { env } from "../apps/api/src/lib/env";
import { installConsoleRedaction, maskPhone } from "../apps/api/src/lib/redact";
import { getExpectedTwilioSignature, whatsappCallbackUrl } from "../apps/api/src/lib/twilioWhatsapp";
import { latestWhatsappDelivery } from "../apps/api/src/services/whatsappStatus";
installConsoleRedaction();
async function main() {
  try {
    console.log("WhatsApp config:", { provider: "twilio", accountSidSet: Boolean(env.TWILIO_ACCOUNT_SID),
      authTokenSet: Boolean(env.TWILIO_AUTH_TOKEN), senderSet: Boolean(env.TWILIO_WHATSAPP_FROM),
      statusCallback: whatsappCallbackUrl(), incomingWebhook: whatsappCallbackUrl("/whatsapp/webhook"),
      allowlist: (env.DEMO_PHONES ?? "").split(",").filter(Boolean).map(maskPhone) });
    if (process.argv.includes("--check-signature") && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) {
      const endpoint = whatsappCallbackUrl();
      const params = { AccountSid: env.TWILIO_ACCOUNT_SID }; // Deliberately no MessageSid/status: no event.
      const signature = getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, endpoint, params);
      const headers = { "content-type": "application/x-www-form-urlencoded" };
      const body = new URLSearchParams(params).toString();
      const unsigned = await fetch(endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
      const signed = await fetch(endpoint, { method: "POST", headers: { ...headers, "x-twilio-signature": signature }, body, signal: AbortSignal.timeout(10000) });
      console.log("Synthetic Twilio signature check:", { unsigned: unsigned.status, signed: signed.status,
        passed: unsigned.status === 403 && signed.status === 200 });
    }
    if (env.DATABASE_URL) console.log("Latest Twilio delivery:", await latestWhatsappDelivery());
  } finally { if (env.DATABASE_URL) await getDb().end(); }
}
main().catch(() => { console.error("WhatsApp report failed (network / database); credentials not displayed"); process.exitCode = 1; });
