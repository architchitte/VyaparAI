/** Twilio REST transport. Call through lib/whatsapp.ts for the mock/allowlist boundary. */
import { env } from "./env";
import { apiBaseUrl } from "./publicUrl";
// Scripts live outside apps/api and resolve the SDK through this module.
export { getExpectedTwilioSignature } from "twilio";

export function parseTwilioContentVariables(raw: string): Record<string, string> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new TwilioWhatsappError("INVALID_CONTENT_VARIABLES", "Content variables must be a JSON object of strings"); }
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((v) => typeof v !== "string"))
    throw new TwilioWhatsappError("INVALID_CONTENT_VARIABLES", "Content variables must be a JSON object of strings");
  return value as Record<string, string>;
}

export type TwilioMessage = { sid: string; status: string; error_code?: number | null; error_message?: string | null };
export class TwilioWhatsappError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}
export function whatsappAddress(phone: string): string {
  const input = phone.replace(/^whatsapp:/i, "").trim();
  let digits = input.replace(/\D/g, "");
  if (!input.startsWith("+") && digits.length === 10) digits = "91" + digits;
  if (!/^[1-9]\d{7,14}$/.test(digits)) throw new TwilioWhatsappError("INVALID_PHONE", "WhatsApp number E.164 format mein chahiye");
  return `whatsapp:+${digits}`;
}
export function twilioConfigProblem(): string | null {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_WHATSAPP_FROM)
    return "TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_WHATSAPP_FROM set nahi hai";
  if (!/^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID)) return "TWILIO_ACCOUNT_SID AC... format mein chahiye";
  if (!/^(whatsapp:)?\+[1-9]\d{7,14}$/.test(env.TWILIO_WHATSAPP_FROM)) return "TWILIO_WHATSAPP_FROM whatsapp:+countrycode format mein chahiye";
  return null;
}
export function whatsappCallbackUrl(path = "/whatsapp/status"): string { return `${apiBaseUrl()}${path}`; }

export async function twilioRequest<T>(resource: string, body?: URLSearchParams, timeoutMs = 8000): Promise<T> {
  const problem = twilioConfigProblem();
  if (problem) throw new TwilioWhatsappError("TWILIO_NOT_CONFIGURED", problem);
  let response: Response;
  try {
    response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}${resource}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString("base64")}`,
        ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
      ...(body ? { body: body.toString() } : {}), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch { throw new TwilioWhatsappError("TWILIO_NETWORK", "Twilio tak nahi pahunch paaye (network / timeout)"); }
  const json = await response.json().catch(() => null) as { code?: number; message?: string } | null;
  if (!response.ok) throw new TwilioWhatsappError(String(json?.code ?? response.status), json?.message ?? `Twilio HTTP ${response.status}`);
  if (!json) throw new TwilioWhatsappError("TWILIO_RESPONSE", "Twilio ka response invalid hai");
  return json as T;
}
export async function sendTwilioMessage(to: string, content: { body: string } | { contentSid: string; variables: Record<string, string> }): Promise<TwilioMessage> {
  const problem = twilioConfigProblem();
  if (problem) throw new TwilioWhatsappError("TWILIO_NOT_CONFIGURED", problem);
  const callback = whatsappCallbackUrl();
  if (new URL(callback).protocol !== "https:") throw new TwilioWhatsappError("PUBLIC_URL_REQUIRED", "API_BASE_URL public https URL chahiye; npm run tunnel chalayein");
  const form = new URLSearchParams({ To: whatsappAddress(to), From: whatsappAddress(env.TWILIO_WHATSAPP_FROM!), StatusCallback: callback });
  if ("body" in content) form.set("Body", content.body);
  else {
    if (!/^HX[a-f0-9]{32}$/i.test(content.contentSid)) throw new TwilioWhatsappError("INVALID_CONTENT_SID", "Approved Twilio Content SID HX... chahiye");
    form.set("ContentSid", content.contentSid);
    form.set("ContentVariables", JSON.stringify(content.variables));
  }
  const message = await twilioRequest<TwilioMessage>("/Messages.json", form);
  if (!/^(SM|MM)[a-f0-9]{32}$/i.test(message.sid ?? "")) throw new TwilioWhatsappError("TWILIO_RESPONSE", "Twilio ne Message SID nahi diya");
  return message;
}
