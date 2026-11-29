/** Add Twilio placeholders to apps/api/.env without replacing values or changing its line endings. */
import { readEnvFile, setEnvValue } from "./lib/envFile";
const config = readEnvFile();
for (const key of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM", "TWILIO_WHATSAPP_CONTENT_SID"] as const) {
  if (!(key in config)) setEnvValue(key, "", "Twilio WhatsApp configuration (backend only)");
}
if (!("TWILIO_WHATSAPP_CONTENT_VARIABLES" in config)) setEnvValue("TWILIO_WHATSAPP_CONTENT_VARIABLES", "{}");
console.log("Twilio placeholders are ready in apps/api/.env. Existing values preserved; no credentials displayed.");
console.log("Fill Account SID, Auth Token and WhatsApp sender. Keep MOCK_WHATSAPP=true until ready for real sends.");
