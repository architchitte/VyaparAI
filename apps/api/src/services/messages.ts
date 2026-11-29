/**
 * Customer message writing. The LLM (generateText) writes a SHORT, polite TEMPLATE in the customer's
 * language with placeholders; code fills the facts in. The model never writes numbers, links or codes
 * itself: {{amount}} {{link}} {{offer}} {{code}} {{days}} are filled by renderMessage().
 * Any template that fails validation (missing placeholder, a digit, a URL, > 300 chars) is replaced
 * by a fixed template, as is every template when the LLM fails, is rate-limited or MOCK_LLM=true.
 */
import { env } from "../lib/env";
import { generateText, LlmError } from "../lib/llm";

export type MessageKind = "udhaar_reminder" | "winback_offer" | "payment_followup";
export type MessageLanguage = "hi" | "mr" | "en";

export type MessageFacts = {
  kind: MessageKind;
  customerName: string;
  shopName: string;
  /** Customer's language from customers.language: "mr" → Marathi, "en" → English, else Hinglish. */
  language: string;
};

export type MessageValues = { amount?: number; link?: string; offer?: number; code?: string; days?: number };

export type DraftedTemplate = { template: string; source: "llm" | "template"; language: MessageLanguage; llmError?: string };

export const MAX_TEMPLATE_CHARS = 300;
/** Shown in previews until the real Paytm link exists (filled in by the executor). */
export const LINK_PREVIEW = "[Paytm link]";
export const OFFER_VALID_DAYS = 7;

const PLACEHOLDERS = ["amount", "link", "offer", "code", "days"] as const;
const REQUIRED: Record<MessageKind, string[]> = {
  udhaar_reminder: ["{{amount}}", "{{link}}"],
  payment_followup: ["{{amount}}", "{{link}}"],
  winback_offer: ["{{offer}}"],
};

export const messageLanguage = (language: string): MessageLanguage =>
  language === "mr" ? "mr" : language === "en" ? "en" : "hi";

/** "Mehta ji" stays "Mehta ji"; "Sunita Devi" → "Sunita Devi ji". */
const withJi = (name: string) => (/\bji$/i.test(name.trim()) ? name.trim() : `${name.trim()} ji`);
const withJiMr = (name: string) => (/\b(ji|जी)$/i.test(name.trim()) ? name.trim() : `${name.trim()} जी`);

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const offerCode = (offer: number) => `VYAPAR${Math.round(offer)}`;

/** Fixed templates (also the LLM's fallback). Names and shop are literal, facts are placeholders. */
export function fixedTemplate(facts: MessageFacts): string {
  const lang = messageLanguage(facts.language);
  const { shopName: shop } = facts;
  if (facts.kind === "udhaar_reminder") {
    if (lang === "mr") return `नमस्कार ${withJiMr(facts.customerName)}, ${shop} कडून आठवण: तुमची {{amount}} उधारी बाकी आहे. सोयीनुसार या लिंकने भरा: {{link}} धन्यवाद!`;
    if (lang === "en") return `Hello ${withJi(facts.customerName)}, a gentle reminder from ${shop}: {{amount}} is pending. Please pay when convenient: {{link}} Thank you!`;
    return `Namaste ${withJi(facts.customerName)}, ${shop} se ek yaad: aapka {{amount}} baaki hai. Jab suvidha ho, is link se bhej dijiye: {{link}} Dhanyavaad!`;
  }
  if (facts.kind === "payment_followup") {
    if (lang === "mr") return `नमस्कार ${withJiMr(facts.customerName)}, ${shop} कडून विनंती: {{amount}} चे पेमेंट अजून मिळाले नाही. कृपया या लिंकने भरा: {{link}} धन्यवाद!`;
    if (lang === "en") return `Hello ${withJi(facts.customerName)}, from ${shop}: your payment of {{amount}} was not received yet. Please pay via this link: {{link}} Thank you!`;
    return `Namaste ${withJi(facts.customerName)}, ${shop} se request: {{amount}} ka payment abhi nahi mila. Kripya is link se bhej dijiye: {{link}} Dhanyavaad!`;
  }
  if (lang === "mr") return `नमस्कार ${withJiMr(facts.customerName)}, ${shop} मध्ये तुमची आठवण येते! पुढच्या खरेदीवर {{offer}} सूट, कोड {{code}}. नक्की या!`;
  if (lang === "en") return `Hello ${withJi(facts.customerName)}, we miss you at ${shop}! {{offer}} off your next purchase with code {{code}}. See you soon!`;
  return `Namaste ${withJi(facts.customerName)}, ${shop} mein aapki kami mehsoos ho rahi hai! Agli khareed par {{offer}} ki chhoot, code {{code}}. Zaroor aaiye!`;
}

const SYSTEM_INSTRUCTION = `You write ONE short WhatsApp message from a small Indian kirana shop to a regular customer.
Rules:
- Respectful: address the customer with "ji" (e.g. "Sunita Devi ji"; "Mehta ji" already has it). Warm, like a neighbourhood shopkeeper.
- No pressure, no threats, no shaming, no guilt, no urgency words ("turant", "abhi ke abhi", "last warning"), no mention of other customers.
- Language: "hi" = Hinglish in Roman script (e.g. "Namaste ... ji, aapka ... baaki hai"); "mr" = Marathi in Devanagari; "en" = simple English.
- NEVER write any number, amount, date, link, URL or code yourself. Use these placeholders exactly, code fills them in:
  {{amount}} = money due, {{link}} = payment link, {{offer}} = discount amount, {{code}} = discount code, {{days}} = number of days.
- Required: reminder → {{amount}} and {{link}}; win-back offer → {{offer}} (and {{code}} if you mention a code).
- At most 250 characters. One paragraph. No emojis except at most one 🙏 or 😊. No quotes around the message.
Reply with the message text only.`;

function promptFor(facts: MessageFacts): string {
  const lang = messageLanguage(facts.language);
  const task = facts.kind === "udhaar_reminder"
    ? "A gentle reminder that some udhaar (credit) is still due, with the payment link. Mention the shop name."
    : facts.kind === "payment_followup"
      ? "A polite follow-up for a failed or unpaid UPI payment, sharing a fresh payment link. Mention the shop name."
      : "We miss you; a small discount on the next visit (valid for a week). Mention the shop name.";
  return JSON.stringify({ task, language: lang, customerName: facts.customerName, shopName: facts.shopName, placeholders: REQUIRED[facts.kind] });
}

/** Why a template is unusable, or null if it is fine. */
export function templateProblem(kind: MessageKind, template: string): string | null {
  if (template.length > MAX_TEMPLATE_CHARS) return `longer than ${MAX_TEMPLATE_CHARS} chars`;
  for (const p of REQUIRED[kind]) if (!template.includes(p)) return `missing ${p}`;
  const stripped = PLACEHOLDERS.reduce((t, p) => t.split(`{{${p}}}`).join(""), template);
  if (/\{\{|\}\}/.test(stripped)) return "unknown placeholder";
  if (/[0-9०-९]/.test(stripped)) return "contains a number";
  if (/https?:|www\.|\.com\b/i.test(stripped)) return "contains a link";
  return null;
}

// After a rate-limit / auth / config error, skip the LLM for a while (Groq free tier: ~30/min, ~1,000/day).
let llmPausedUntil = 0;

export async function draftTemplate(facts: MessageFacts): Promise<DraftedTemplate> {
  const language = messageLanguage(facts.language);
  const fixed = (llmError?: string): DraftedTemplate => ({ template: fixedTemplate(facts), source: "template", language, ...(llmError ? { llmError } : {}) });
  if (env.MOCK_LLM) return fixed();
  if (Date.now() < llmPausedUntil) return fixed("paused after an earlier LLM error");
  try {
    const raw = await generateText(promptFor(facts), SYSTEM_INSTRUCTION, { timeoutMs: 6000 });
    const template = raw.trim().replace(/^["'“]+|["'”]+$/g, "").replace(/\s+/g, " ");
    const problem = templateProblem(facts.kind, template);
    if (problem) return fixed(`LLM template rejected: ${problem}`);
    return { template, source: "llm", language };
  } catch (err) {
    if (err instanceof LlmError && ["rate_limit", "auth", "config", "model"].includes(err.kind)) llmPausedUntil = Date.now() + 60_000;
    return fixed(err instanceof Error ? err.message : String(err));
  }
}

/** Fill the placeholders. Missing values keep a readable stand-in (preview). */
export function renderMessage(template: string, values: MessageValues, language: MessageLanguage = "hi"): string {
  const valid = language === "mr" ? `(${OFFER_VALID_DAYS} दिवस)` : language === "en" ? `(valid ${OFFER_VALID_DAYS} days)` : `(${OFFER_VALID_DAYS} din tak)`;
  // "{{link}}." would glue the full stop onto the URL in some WhatsApp clients: keep a space.
  let text = template
    .replace(/\{\{link\}\}(?=[.,!?।)])/g, "{{link}} ")
    .split("{{amount}}").join(values.amount !== undefined ? rupees(values.amount) : "")
    .split("{{link}}").join(values.link ?? LINK_PREVIEW)
    .split("{{offer}}").join(values.offer !== undefined ? rupees(values.offer) : "")
    .split("{{code}}").join(values.code ? `${values.code} ${valid}` : "")
    .split("{{days}}").join(values.days !== undefined ? String(values.days) : "");
  // A win-back template without {{code}} still carries the code.
  if (values.code && !template.includes("{{code}}")) text += ` Code: ${values.code} ${valid}`;
  return text.replace(/\s+/g, " ").trim();
}

/** What a proposal stores so the executor can re-render with live facts (see bodyForSend). */
export type StoredMessage = { message: string; template: string; template_language: MessageLanguage; values: MessageValues };

/** Draft + render a preview for a new proposal's payload. */
export async function draftMessage(facts: MessageFacts, values: MessageValues): Promise<StoredMessage & { source: DraftedTemplate["source"]; llmError?: string }> {
  const drafted = await draftTemplate(facts);
  return {
    message: renderMessage(drafted.template, values, drafted.language),
    template: drafted.template,
    template_language: drafted.language,
    values,
    source: drafted.source,
    ...(drafted.llmError ? { llmError: drafted.llmError } : {}),
  };
}

/** Where to pay when no Paytm link could be created. */
export function noLinkText(language: MessageLanguage): string {
  return language === "mr" ? "दुकानातील Paytm QR वर" : language === "en" ? "on the shop's Paytm QR" : "dukaan ke Paytm QR par";
}

/**
 * The text that is actually sent. Unedited preview → re-render the template with the live facts
 * (current balance, real link). Merchant-edited text → keep it, only swap in the real link.
 */
export function bodyForSend(payload: Record<string, unknown>, values: MessageValues, fallback: MessageFacts): string {
  const message = typeof payload.message === "string" ? payload.message : "";
  const template = typeof payload.template === "string" ? payload.template : null;
  const language = (payload.template_language as MessageLanguage | undefined) ?? messageLanguage(fallback.language);
  const stored = (payload.values ?? {}) as MessageValues;
  if (!message) return renderMessage(fixedTemplate(fallback), values, language);
  if (template && message === renderMessage(template, stored, language)) return renderMessage(template, values, language);
  if (!values.link) return message;
  if (message.includes(LINK_PREVIEW)) return message.split(LINK_PREVIEW).join(values.link);
  return message.includes(values.link) ? message : `${message} ${values.link}`;
}
