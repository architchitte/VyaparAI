/** Compatibility entry point: Twilio callbacks are set in its Console, never Meta Graph. */
import { whatsappCallbackUrl } from "../apps/api/src/lib/twilioWhatsapp";
console.log("WhatsApp provider: Twilio. Meta webhook registration is retired.");
console.log("Twilio Console > WhatsApp sender/Sandbox > When a message comes in (POST):", whatsappCallbackUrl("/whatsapp/webhook"));
console.log("Status callback (POST, also included automatically with every send):", whatsappCallbackUrl());
