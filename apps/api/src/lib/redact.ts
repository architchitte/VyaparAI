/**
 * Log hygiene: no secrets and no full phone numbers in the console.
 *  - maskPhone("919876543210") → "98xxxxxx10"
 *  - redact(text) replaces every configured secret value with [redacted] and masks Indian mobile
 *    numbers (10 digits starting 6-9, optional +91 / 91 prefix).
 *  - installConsoleRedaction() routes console.log/info/warn/error through redact().
 */
import util from "node:util";
import { env } from "./env";

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (digits.length < 10) return "xxxxxx";
  return `${digits.slice(0, 2)}xxxxxx${digits.slice(-2)}`;
}

// Not inside a longer digit run (timestamps, order ids stay readable).
const PHONE = /(?<![\dA-Za-z])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

function secretValues(): string[] {
  const values = [
    env.SUPABASE_SERVICE_ROLE_KEY, env.SUPABASE_ANON_KEY, env.GROQ_API_KEY, env.SARVAM_API_KEY,
    env.ELEVENLABS_API_KEY, env.PAYTM_KEY, env.WHATSAPP_TOKEN, env.DEV_ADMIN_TOKEN, env.DATABASE_URL,
    env.WHATSAPP_VERIFY_TOKEN, env.WHATSAPP_APP_SECRET,
    env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN,
  ];
  // The DB password on its own as well (it can show up inside driver errors).
  try {
    if (env.DATABASE_URL) values.push(decodeURIComponent(new URL(env.DATABASE_URL).password));
  } catch {
    // not a URL: the full value is still redacted
  }
  return values.filter((v): v is string => typeof v === "string" && v.length >= 6);
}

export function redact(text: string): string {
  let out = text;
  for (const secret of secretValues()) out = out.split(secret).join("[redacted]");
  // Twilio can include international E.164 senders in errors, not only Indian recipients.
  return out.replace(/\+[1-9]\d{7,14}(?!\d)/g, (m) => maskPhone(m)).replace(PHONE, (m) => maskPhone(m));
}

let installed = false;

export function installConsoleRedaction(): void {
  if (installed) return;
  installed = true;
  for (const method of ["log", "info", "warn", "error"] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => original(redact(util.format(...args)));
  }
}
