/**
 * Supplier order message (WhatsApp). the LLM may only word a short Hinglish TEMPLATE; code fills the
 * facts: {{items}} = numbered list "1. Safed Til (1kg) — 13 kg", {{date}} = delivery date. The shop
 * and supplier names are given literally. A template with a number, a link, a missing placeholder or
 * over 300 chars is replaced by the fixed one, as is every template on LLM error / MOCK_LLM.
 */
import { env } from "../../lib/env";
import { generateText, LlmError } from "../../lib/llm";

export type OrderLine = { name: string; qty: number; unit?: string };
export type SupplierFacts = { shopName: string; supplierName: string };
export type DraftedOrder = { template: string; source: "llm" | "template"; llmError?: string };

const MAX_TEMPLATE_CHARS = 300;
const REQUIRED = ["{{items}}", "{{date}}"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-01-05" → "5 January". */
export function formatDayMonth(date: string): string {
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ""}`.trim();
}

/** "1. Safed Til (1kg) — 13 kg" lines. */
export function itemList(lines: OrderLine[]): string {
  return lines.map((l, i) => `${i + 1}. ${l.name} — ${l.qty}${l.unit ? ` ${l.unit}` : ""}`).join("\n");
}

export function fixedOrderTemplate(f: SupplierFacts): string {
  return `Namaste ${f.supplierName} ji, ${f.shopName} se naya order:\n{{items}}\nKripya {{date}} tak deliver kar dijiye. Dhanyavaad!`;
}

export function renderOrder(template: string, lines: OrderLine[], deliverBy: string, total?: number): string {
  const totalLine = total !== undefined && total > 0
    ? `\nTotal: ₹${total.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
    : "";
  return template
    .split("{{items}}").join(`\n${itemList(lines)}${totalLine}\n`)
    .split("{{date}}").join(formatDayMonth(deliverBy))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Why a template is unusable, or null if it is fine. */
export function orderTemplateProblem(template: string): string | null {
  if (template.length > MAX_TEMPLATE_CHARS) return `longer than ${MAX_TEMPLATE_CHARS} chars`;
  for (const p of REQUIRED) if (!template.includes(p)) return `missing ${p}`;
  const stripped = REQUIRED.reduce((t, p) => t.split(p).join(""), template);
  if (/\{\{|\}\}/.test(stripped)) return "unknown placeholder";
  if (/[0-9०-९]/.test(stripped)) return "contains a number";
  if (/https?:|www\.|\.com\b/i.test(stripped)) return "contains a link";
  return null;
}

const SYSTEM_INSTRUCTION = `You write ONE short WhatsApp message from a small Indian kirana shop to its wholesale supplier, placing an order.
Rules:
- Hinglish in Roman script, polite and businesslike ("Namaste ... ji", "kripya", "dhanyavaad"). Mention the shop name.
- NEVER write any number, quantity, item name, date or link yourself. Use these placeholders exactly, code fills them in:
  {{items}} = the numbered item list (it goes on its own lines), {{date}} = the delivery date.
- Both {{items}} and {{date}} are required. At most 200 characters besides the placeholders. No emojis except at most one 🙏.
Reply with the message text only.`;

let llmPausedUntil = 0;

export async function draftOrderTemplate(f: SupplierFacts): Promise<DraftedOrder> {
  const fixed = (llmError?: string): DraftedOrder => ({ template: fixedOrderTemplate(f), source: "template", ...(llmError ? { llmError } : {}) });
  if (env.MOCK_LLM) return fixed();
  if (Date.now() < llmPausedUntil) return fixed("paused after an earlier LLM error");
  try {
    const prompt = JSON.stringify({ task: "Order message to the supplier", shopName: f.shopName, supplierName: f.supplierName, placeholders: REQUIRED });
    const raw = await generateText(prompt, SYSTEM_INSTRUCTION, { timeoutMs: 6000 });
    const template = raw.trim().replace(/^["'“]+|["'”]+$/g, "");
    const problem = orderTemplateProblem(template);
    return problem ? fixed(`LLM template rejected: ${problem}`) : { template, source: "llm" };
  } catch (err) {
    if (err instanceof LlmError && ["rate_limit", "auth", "config", "model"].includes(err.kind)) llmPausedUntil = Date.now() + 60_000;
    return fixed(err instanceof Error ? err.message : String(err));
  }
}
