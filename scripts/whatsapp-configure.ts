/** Add Twilio placeholders to apps/api/.env without replacing values or changing its line endings. */
import fs from "node:fs";
import { API_ENV_FILE, readEnvFile, setEnvValue } from "./lib/envFile";

// Editors may add filled keys above the original blank placeholders; dotenv uses the last one.
// Keep the single unambiguous filled occurrence, without ever logging credential values.
const original = fs.readFileSync(API_ENV_FILE, "utf8");
const eol = original.includes("\r\n") ? "\r\n" : "\n";
let lines = original.split(/\r?\n/);
for (const key of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM",
  "TWILIO_WHATSAPP_CONTENT_SID", "TWILIO_WHATSAPP_CONTENT_VARIABLES"]) {
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=(.*)$`);
  const matches = lines.map((line, index) => ({ line, index, match: pattern.exec(line) })).filter((v) => v.match);
  if (matches.length < 2) continue;
  const filled = matches.filter((v) => {
    const value = v.match![1]!.trim();
    return value !== "" && value !== '""' && value !== "''" && !value.startsWith("#");
  });
  if (new Set(filled.map((v) => v.match![1]!.trim())).size > 1) throw new Error(`Multiple different values for ${key}; choose one in apps/api/.env`);
  const keep = (filled[0] ?? matches[0])!.index;
  lines = lines.filter((line, index) => index === keep || !pattern.test(line));
  console.log(`Removed duplicate ${key} entries; existing value preserved.`);
}
const deduplicated = lines.join(eol);
if (deduplicated !== original) fs.writeFileSync(API_ENV_FILE, deduplicated);
const config = readEnvFile();
for (const key of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM", "TWILIO_WHATSAPP_CONTENT_SID"] as const) {
  if (!(key in config)) setEnvValue(key, "", "Twilio WhatsApp configuration (backend only)");
}
if (!("TWILIO_WHATSAPP_CONTENT_VARIABLES" in config)) setEnvValue("TWILIO_WHATSAPP_CONTENT_VARIABLES", "{}");
console.log("Twilio placeholders are ready in apps/api/.env. Existing values preserved; no credentials displayed.");
console.log("Fill Account SID, Auth Token and WhatsApp sender. Keep MOCK_WHATSAPP=true until ready for real sends.");
