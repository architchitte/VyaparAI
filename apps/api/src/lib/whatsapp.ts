/**
 * WhatsApp Cloud API: text messages (Graph API POST /{PHONE_NUMBER_ID}/messages, v27.0 as shown in
 * Meta's "Text messages" docs, read for Task P2). Plain fetch.
 *
 * SAFETY ALLOWLIST: a real message goes out ONLY to numbers listed in DEMO_PHONES. Any other number
 * is "mock-sent" (logged, status sent, note "not allowlisted"). MOCK_WHATSAPP=true → everything is
 * mock-sent. sendText never throws: failures come back as { status: "failed", reason }.
 *
 * Only the message dispatcher (services/messageQueue.ts) calls this, after the undo grace period.
 */
import { randomUUID } from "node:crypto";
import { env } from "./env";

const GRAPH_VERSION = "v27.0";
const TIMEOUT_MS = 8000;

export type SendResult =
  | { status: "sent"; waMessageId: string; mock: boolean; note?: string }
  | { status: "failed"; reason: string; code?: string; mock: false };

/** Last 10 digits: "+91 98765-43210", "919876543210" and "9876543210" are the same phone. */
const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-10);

export function allowlist(): Set<string> {
  return new Set((env.DEMO_PHONES ?? "").split(",").map(phoneKey).filter((p) => p.length === 10));
}

export function isAllowlisted(phone: string): boolean {
  return allowlist().has(phoneKey(phone));
}

/** E.164 digits without "+", India by default ("9876543210" → "919876543210"). */
function toWaNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

/** Meta error code → reason the merchant can read (Hinglish). Codes from Meta's error-codes page. */
const REASONS: Record<string, string> = {
  "131047": "Customer ne 24 ghante mein message nahi kiya — pehle 'Hi' bhejna hoga",
  "190": "WhatsApp token expire ho gaya — naya WHATSAPP_TOKEN chahiye",
  "0": "WhatsApp login fail — WHATSAPP_TOKEN check karein",
  "131030": "Yeh number WhatsApp test number ki allowed list mein nahi hai", // test numbers (not on the error-codes page)
  "131026": "Message deliver nahi hua — number WhatsApp par nahi hai ya app purana hai",
  "130403": "Customer ne aapko block kiya hai",
  "130429": "WhatsApp ki speed limit — thodi der baad",
  "131048": "Is number se bahut messages gaye — WhatsApp ne roka hai",
  "131056": "Is customer ko abhi bahut messages gaye — thodi der baad",
  "4": "WhatsApp API limit — thodi der baad",
  "100": "WhatsApp request galat hai (parameter)",
  "131009": "WhatsApp request galat hai (value)",
  "131008": "WhatsApp request mein kuch missing hai",
  "131021": "Apne hi number par message nahi bhej sakte",
  "133010": "WhatsApp business number register nahi hai",
  "368": "WhatsApp account par policy restriction hai",
  "131031": "WhatsApp account locked hai",
};

function reasonFor(code: string | undefined, fallback: string): string {
  return (code && REASONS[code]) || `WhatsApp error${code ? ` ${code}` : ""}: ${fallback}`;
}

function mockSent(to: string, body: string, note?: string): SendResult {
  const waMessageId = `wamid.MOCK-${randomUUID()}`;
  console.log(`[whatsapp] mock-sent to ${to}${note ? ` (${note})` : ""}: ${body.slice(0, 80)}${body.length > 80 ? "…" : ""}`);
  return { status: "sent", waMessageId, mock: true, ...(note ? { note } : {}) };
}

export async function sendText(toPhone: string, body: string): Promise<SendResult> {
  if (env.MOCK_WHATSAPP) return mockSent(toPhone, body, "MOCK_WHATSAPP");
  if (!isAllowlisted(toPhone)) return mockSent(toPhone, body, "not allowlisted");
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) {
    return { status: "failed", reason: "WHATSAPP_TOKEN / WHATSAPP_PHONE_ID set nahi hai", mock: false };
  }

  let res: Response;
  try {
    res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${env.WHATSAPP_PHONE_ID}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.WHATSAPP_TOKEN}` },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toWaNumber(toPhone),
        type: "text",
        text: { preview_url: true, body },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return { status: "failed", reason: timedOut ? "WhatsApp ne 8 second mein jawab nahi diya" : "WhatsApp tak nahi pahunch paaye (network)", mock: false };
  }

  const json = (await res.json().catch(() => null)) as
    | { messages?: Array<{ id?: string }>; error?: { message?: string; code?: number; error_data?: { details?: string } } }
    | null;
  const id = json?.messages?.[0]?.id;
  if (res.ok && id) return { status: "sent", waMessageId: id, mock: false };

  const code = json?.error?.code !== undefined ? String(json.error.code) : undefined;
  const detail = json?.error?.error_data?.details ?? json?.error?.message ?? `HTTP ${res.status}`;
  console.warn(`[whatsapp] send failed ${code ?? res.status}: ${detail}`);
  return { status: "failed", reason: reasonFor(code, detail), ...(code ? { code } : {}), mock: false };
}
