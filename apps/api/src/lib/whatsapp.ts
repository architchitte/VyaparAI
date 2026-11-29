/** WhatsApp via Twilio. Approval queue, undo delay, mock flag and allowlist stay provider-independent. */
import { randomUUID } from "node:crypto";
import { env } from "./env";
import { maskPhone, redact } from "./redact";
import { sendTwilioMessage, twilioConfigProblem, twilioRequest, TwilioWhatsappError } from "./twilioWhatsapp";

export type SendResult =
  | { status: "sent"; waMessageId: string; mock: boolean; note?: string }
  | { status: "failed"; reason: string; code?: string; mock: false };
const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);
export function allowlist(): Set<string> {
  return new Set((env.DEMO_PHONES ?? "").split(",").map(phoneKey).filter((p) => p.length === 10));
}
export function isAllowlisted(phone: string): boolean { return allowlist().has(phoneKey(phone)); }
const REASONS: Record<string, string> = {
  "63016": "Customer ne 24 ghante mein message nahi kiya — pehle 'Hi' bhejna hoga ya approved template use karein",
  "63015": "Customer ne Twilio WhatsApp Sandbox join nahi kiya — pehle join code bhejein",
  "63007": "Twilio WhatsApp sender nahi mila — TWILIO_WHATSAPP_FROM check karein",
  "63003": "Customer ka WhatsApp number nahi mila",
  "63024": "Customer ka WhatsApp number valid nahi hai",
  "63032": "WhatsApp ne is customer ko message deliver karne se roka hai",
  "63051": "WhatsApp sender ya business account locked hai",
  "63112": "WhatsApp Business Account disabled hai — Twilio Console mein sender check karein",
  "63120": "WhatsApp Business Account locked hai — business support se sampark karein",
  "63018": "Twilio WhatsApp ki speed limit — thodi der baad",
  "21608": "Twilio trial account mein recipient verify karna hoga",
  "572002": "Twilio trial mein is recipient ke liye assigned WhatsApp From number use karein; Console mein recipient verify/setup karein",
  "572005": "Twilio trial recipient verification complete nahi hui hai",
  "20003": "Twilio authentication fail — Account SID aur Auth Token check karein",
  "21211": "Customer ka phone number valid nahi hai",
  "63033": "Customer ne WhatsApp messages se opt out kiya hai",
};
export function reasonFor(code: string | undefined, fallback: string): string {
  return (code && REASONS[code]) || `Twilio WhatsApp error${code ? ` ${code}` : ""}: ${redact(fallback)}`;
}
export async function sendText(toPhone: string, body: string): Promise<SendResult> {
  if (env.MOCK_WHATSAPP || !isAllowlisted(toPhone)) {
    const note = env.MOCK_WHATSAPP ? "MOCK_WHATSAPP" : "not allowlisted";
    console.log(`[whatsapp] mock-sent to ${maskPhone(toPhone)} (${note})`);
    return { status: "sent", waMessageId: `wamid.MOCK-${randomUUID()}`, mock: true, note };
  }
  try {
    const message = await sendTwilioMessage(toPhone, { body });
    if (["failed", "undelivered", "canceled"].includes(message.status)) {
      const code = message.error_code == null ? undefined : String(message.error_code);
      return { status: "failed", mock: false, code, reason: reasonFor(code, message.error_message ?? message.status) };
    }
    return { status: "sent", waMessageId: message.sid, mock: false, note: `Twilio accepted (${message.status}); delivery pending` };
  } catch (err) {
    const code = err instanceof TwilioWhatsappError ? err.code : undefined;
    const reason = reasonFor(code, err instanceof Error ? err.message : "Send failed");
    console.warn(redact(`[whatsapp] Twilio send failed ${code ?? ""}: ${reason}`));
    return { status: "failed", reason, code, mock: false };
  }
}
export async function pingWhatsapp(timeoutMs = 4000): Promise<{ ok: boolean; mode: "mock" | "real"; detail: string; latencyMs: number | null }> {
  if (env.MOCK_WHATSAPP) return { ok: true, mode: "mock", detail: "Twilio WhatsApp MOCK (all messages mock-sent)", latencyMs: null };
  const problem = twilioConfigProblem();
  if (problem) return { ok: false, mode: "real", detail: problem, latencyMs: null };
  const started = Date.now();
  try {
    const account = await twilioRequest<{ status: string }>(".json", undefined, timeoutMs);
    return { ok: account.status === "active", mode: "real", detail: `Twilio account ${account.status}; ${allowlist().size} allowlisted; sender/Sandbox enrollment and delivery checked separately`, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, mode: "real", detail: reasonFor(err instanceof TwilioWhatsappError ? err.code : undefined,
      err instanceof Error ? err.message : "unreachable"), latencyMs: Date.now() - started };
  }
}
