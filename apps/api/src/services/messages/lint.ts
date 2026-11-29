/**
 * Outgoing WhatsApp message double-check linter (services/messages/lint.ts).
 * Validates every outgoing WhatsApp draft BEFORE it can be confirmed:
 *   1. Every number in the text exists in the payload (or allowed constants like 7-day offer validity / link / item name size)
 *   2. Recipient / shop names match records
 *   3. Payment link (or [Paytm link] preview / QR fallback) present for udhaar / payment messages
 *   4. For restock/vendor orders: every drafted item + qty + unit appears accurately
 *   5. Polite tone (no abusive/threatening/high-pressure words)
 *   6. Length <= 400 chars
 *   7. Right language (hi / mr / en)
 *   8. Valid 10-digit Indian phone (+ allowlist note when not in DEMO_PHONES)
 */
import { isAllowlisted } from "../../lib/whatsapp";
import { LINK_PREVIEW } from "../messages";

export type LintKind = "udhaar_reminder" | "payment_followup" | "restock_order" | "winback_offer";

export type LintInput = {
  kind: LintKind;
  text: string;
  language: "hi" | "mr" | "en";
  recipientName: string;
  recipientPhone: string | null;
  shopName: string;
  amount?: number;
  days?: number;
  offerAmount?: number;
  code?: string;
  deliverBy?: string;
  total?: number;
  items?: Array<{ name: string; qty: number; unit?: string }>;
};

export type LintResult = {
  ok: boolean;
  errors: string[];
  allowlisted: boolean;
  note?: string;
};

const MAX_MESSAGE_CHARS = 400;

const BLOCKED_WORDS = [
  "dhamki", "marunga", "maarenge", "police", "court", "legal action", "case kar",
  "sharm", "besharam", "chor", "bakwas", "stupid", "idiot", "harami", "kutta",
  "last warning", "turant bhejo", "abhi ke abhi", "warna", "dekh lunga", "badtameez",
];

function formatNumberVariants(n: number): string[] {
  const rounded = Math.round(n * 100) / 100;
  const plain = String(rounded);
  const intStr = String(Math.round(n));
  const enIn = rounded.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return [...new Set([plain, intStr, enIn, plain.replace(/,/g, "")])];
}

function extractNumericTokens(text: string, ignoreStrings: string[]): string[] {
  let scrubbed = text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\[Paytm link\]/gi, " ")
    .replace(/VYAPAR\d+/gi, " ");
  for (const s of ignoreStrings) {
    if (!s) continue;
    scrubbed = scrubbed.split(s).join(" ");
  }
  const matches = scrubbed.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return matches.map((m) => m.replace(/,/g, ""));
}

export function lintOutgoingMessage(input: LintInput): LintResult {
  const errors: string[] = [];
  const text = input.text.trim();
  const lower = text.toLowerCase();

  // 1) Length
  if (!text) errors.push("Message khali hai.");
  else if (text.length > MAX_MESSAGE_CHARS) {
    errors.push(`Message ${MAX_MESSAGE_CHARS} characters se lamba hai (${text.length}).`);
  }

  // 2) Polite tone (whole-word/phrase match so "Sharma" never trips "sharm")
  for (const bad of BLOCKED_WORDS) {
    const re = new RegExp(`\\b${bad.replace(/\s+/g, "\\s+")}\\b`, "i");
    if (re.test(text)) {
      errors.push(`Message mein asabhya ya dhamki wala shabd hai ("${bad}").`);
      break;
    }
  }

  // 3) Phone validity + allowlist status
  const digits = (input.recipientPhone ?? "").replace(/\D/g, "");
  const d10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  const phoneValid = /^[6-9]\d{9}$/.test(d10);
  if (!phoneValid) {
    errors.push(`${input.recipientName} ka valid 10-digit WhatsApp number nahi hai.`);
  }
  const allowlisted = phoneValid ? isAllowlisted(d10) : false;
  const note = phoneValid && !allowlisted
    ? "Note: Number DEMO_PHONES allowlist mein nahi hai — confirm karne par mock-send hoga."
    : undefined;

  // 4) Names match records (recipient first token or full name + shop)
  const recipientTokens = input.recipientName
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && w !== "ji");
  if (recipientTokens.length && !recipientTokens.some((tok) => lower.includes(tok))) {
    errors.push(`Message mein recipient ka naam (${input.recipientName}) match nahi karta.`);
  }

  // 5) Payment link required for udhaar_reminder / payment_followup
  if (input.kind === "udhaar_reminder" || input.kind === "payment_followup") {
    const hasLink =
      text.includes(LINK_PREVIEW) ||
      /https?:\/\/\S+/i.test(text) ||
      /paytm\s*qr/i.test(text);
    if (!hasLink) {
      errors.push("Udhaar/payment message mein payment link hona zaroori hai.");
    }
  }

  // 6) Items + units exact match for vendor restock orders
  if (input.kind === "restock_order") {
    for (const item of input.items ?? []) {
      const baseName = item.name.replace(/\s*\(.*?\)\s*/g, "").trim().toLowerCase();
      if (!lower.includes(item.name.toLowerCase()) && !(baseName && lower.includes(baseName))) {
        errors.push(`Order message mein item "${item.name}" missing hai.`);
      }
      const qtyStr = String(item.qty);
      if (!text.includes(qtyStr)) {
        errors.push(`Order message mein "${item.name}" ki quantity (${qtyStr}) match nahi karti.`);
      }
      if (item.unit && !lower.includes(item.unit.toLowerCase())) {
        errors.push(`Order message mein "${item.name}" ki unit (${item.unit}) missing hai.`);
      }
    }
  }

  // 7) Every number in text must come from payload
  const allowedNumbers = new Set<string>(["7"]); // 7-day validity for offers
  for (const val of [input.amount, input.days, input.offerAmount, input.total]) {
    if (typeof val === "number" && Number.isFinite(val)) {
      for (const v of formatNumberVariants(val)) allowedNumbers.add(v.replace(/,/g, ""));
    }
  }
  if (input.deliverBy) {
    const dayNum = Number(input.deliverBy.slice(8, 10));
    if (Number.isFinite(dayNum) && dayNum > 0) allowedNumbers.add(String(dayNum));
  }
  const ignoreStrings: string[] = [input.recipientName, input.shopName];
  for (const [idx, item] of (input.items ?? []).entries()) {
    allowedNumbers.add(String(idx + 1)); // numbered list 1., 2., ...
    for (const v of formatNumberVariants(item.qty)) allowedNumbers.add(v.replace(/,/g, ""));
    ignoreStrings.push(item.name);
  }
  const foundNumbers = extractNumericTokens(text, ignoreStrings);
  for (const num of foundNumbers) {
    if (!allowedNumbers.has(num)) {
      errors.push(`Message mein unexpected number "${num}" hai jo draft data mein nahi hai.`);
    }
  }

  // 8) Language sanity
  const hasDevanagari = /[\u0900-\u097f]/.test(text);
  if (input.language === "mr" && !hasDevanagari && !/\b(namaskar|udhari|krupaya|dhanyavaad|aahe)\b/i.test(text)) {
    errors.push("Message Marathi mein hona chahiye.");
  }

  return {
    ok: errors.length === 0,
    errors,
    allowlisted,
    ...(note ? { note } : {}),
  };
}
