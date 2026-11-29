/**
 * Intent extraction: the LLM (structured JSON via lib/llm generateJson) with a rule-based
 * fallback for the demo-critical phrases when the LLM fails, times out or MOCK_LLM=true.
 */
import { z } from "zod";
import { env } from "../../lib/env";
import { generateJson, LlmError } from "../../lib/llm";
import { parseIntentFallback } from "./fallback";
import { parseAmount } from "./numbers";

export const INTENTS = [
  "khata_entry", "payment_check", "khata_query", "sales_query",
  "restock_query", "regulars_query", "briefing",
  "inventory_cash_sale", "stock_query", "stock_adjust", "udhaar_reminder", "ask",
  "unknown",
] as const;

export const intentSchema = z.object({
  intent: z.enum(INTENTS),
  customerName: z.string().nullable().optional(),
  amount: z.number().positive().nullable().optional(),
  entryType: z.enum(["credit", "payment"]).nullable().optional(),
  itemName: z.string().nullable().optional(),
  items: z
    .array(
      z.object({
        itemName: z.string().min(1),
        qty: z.number().positive(),
        unit: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  language: z.enum(["hi", "mr", "en"]),
  confidence: z.number().min(0).max(1),
});

export type Intent = {
  intent: (typeof INTENTS)[number];
  customerName?: string;
  amount?: number;
  entryType?: "credit" | "payment";
  itemName?: string;
  items?: Array<{ itemName: string; qty: number; unit?: string }>;
  language: "hi" | "mr" | "en";
  confidence: number;
};

export type IntentResult = {
  intent: Intent;
  source: "llm" | "fallback";
  llmMs: number;
  llmError?: { kind: string; message: string; retryAfterSec?: number };
};

/** Intent extraction must be quick: past this we answer with the fallback parser. */
const LLM_TIMEOUT_MS = 4000;

const SYSTEM_INSTRUCTION = `You are the voice assistant of a small Indian kirana (grocery) shop. The shopkeeper speaks
Hindi, Marathi, Hinglish (Hindi in Latin letters) or English; the text may be in Devanagari or Latin script and may
come from speech-to-text. Extract ONE intent as JSON.

Intents:
- khata_entry: write udhaar (credit) or record a payment in the khata (ledger). entryType "credit" for udhaar /
  likh do / udhari lihi; "payment" when the customer paid back (de diye, jama, wapas, dile).
- payment_check: did a payment of an amount arrive? ("500 aaya kya?")
- khata_query: how much does a customer owe? (no customerName = total dues)
- sales_query: today's sales.
- restock_query: what to order / buy for tomorrow, stock running out.
- regulars_query: which regular customers stopped coming.
- briefing: today's summary / hisaab.
- inventory_cash_sale: items sold in cash ("2 kilo chawal aur 1 tel cash mein bika"). Populate items [{ itemName, qty, unit }].
- stock_query: check stock level of a specific item ("chawal ka stock kitna hai"). Set itemName.
- stock_adjust: set / adjust stock quantity for an item ("chawal ka stock 20 kilo kar do"). Set itemName and amount = target quantity.
- udhaar_reminder: send a customer a WhatsApp reminder about their udhaar ("Vedant ko reminder bhejo",
  "Deepak ko yaad dilao", "Vedantla aathvan kara"). Set customerName.
- ask: general question about the shop (low stock list, dues summary, vendors, business Q&A).
- unknown: anything else.

Rules:
- Numbers may be digits or words: "do sau" = 200, "paanch sau" = 500, "dedh hazaar" = 1500, "dhai sau" = 250,
  "sawa do sau" = 225, "saade teen sau" = 350, Marathi "don sho" = 200, "दो सौ" = 200. Return amount as a number.
- NEVER invent an amount or a name. If it was not said, leave the field null.
- customerName: only the person's name as said, romanised to Latin script, WITHOUT particles
  (ka, ki, ke, ne, ko, la, cha): "सुरेश का" → "Suresh", "Sureshla" → "Suresh", "Mehta ji" → "Mehta ji".
- language: the language the shopkeeper spoke ("hi" for Hindi and Hinglish, "mr" for Marathi, "en" for English).
- confidence: 0..1, how sure you are of the intent.

Examples:
"Suresh ka 200 udhaar likh do" → {"intent":"khata_entry","entryType":"credit","customerName":"Suresh","amount":200,"language":"hi","confidence":0.95}
"सुरेश का दो सौ उधार लिख दो" → {"intent":"khata_entry","entryType":"credit","customerName":"Suresh","amount":200,"language":"hi","confidence":0.95}
"Suresh ne 500 de diye" → {"intent":"khata_entry","entryType":"payment","customerName":"Suresh","amount":500,"language":"hi","confidence":0.95}
"Sureshla don sho udhari lihi" → {"intent":"khata_entry","entryType":"credit","customerName":"Suresh","amount":200,"language":"mr","confidence":0.9}
"Suresh ka udhaar likh do" → {"intent":"khata_entry","entryType":"credit","customerName":"Suresh","amount":null,"language":"hi","confidence":0.8}
"500 aaya kya?" → {"intent":"payment_check","amount":500,"language":"hi","confidence":0.95}
"paanch sau aaye kya" → {"intent":"payment_check","amount":500,"language":"hi","confidence":0.95}
"Deepak ka kitna baaki hai?" → {"intent":"khata_query","customerName":"Deepak","language":"hi","confidence":0.95}
"aaj kitna bika?" → {"intent":"sales_query","language":"hi","confidence":0.95}
"aaj ki bikri kaisi rahi?" → {"intent":"sales_query","language":"hi","confidence":0.95}
"kal ke liye kya mangwana hai?" → {"intent":"restock_query","language":"hi","confidence":0.9}
"kaun customer nahi aa raha?" → {"intent":"regulars_query","language":"hi","confidence":0.9}
"aaj ka hisaab sunao" → {"intent":"briefing","language":"hi","confidence":0.9}
"2 kilo chawal aur 1 tel cash mein bika" → {"intent":"inventory_cash_sale","items":[{"itemName":"chawal","qty":2,"unit":"kg"},{"itemName":"tel","qty":1,"unit":null}],"language":"hi","confidence":0.95}
"chawal ka stock kitna hai" → {"intent":"stock_query","itemName":"chawal","language":"hi","confidence":0.95}
"chawal ka stock 20 kilo kar do" → {"intent":"stock_adjust","itemName":"chawal","amount":20,"language":"hi","confidence":0.95}
"Mehta ji kab aaye the?" → {"intent":"ask","language":"hi","confidence":0.95}
"Deepak ko udhaar ka reminder bhejo" → {"intent":"udhaar_reminder","customerName":"Deepak","language":"hi","confidence":0.95}
"Vedant ko yaad dilao" → {"intent":"udhaar_reminder","customerName":"Vedant","language":"hi","confidence":0.9}
"kaunse items low stock hain?" → {"intent":"ask","language":"hi","confidence":0.9}`;

function clean(raw: z.infer<typeof intentSchema>, text: string): Intent {
  const intent: Intent = { intent: raw.intent, language: raw.language, confidence: raw.confidence };
  if (raw.customerName?.trim()) intent.customerName = raw.customerName.trim();
  if (raw.entryType) intent.entryType = raw.entryType;
  if (raw.itemName?.trim()) intent.itemName = raw.itemName.trim();
  if (raw.items?.length) {
    intent.items = raw.items.map((it) => ({
      itemName: it.itemName.trim(),
      qty: it.qty,
      ...(it.unit?.trim() ? { unit: it.unit.trim() } : {}),
    }));
  }
  // Never invent an amount: keep it only if the text actually contains a number.
  if (raw.amount && parseAmount(text) !== undefined) intent.amount = raw.amount;
  if (intent.intent === "khata_entry" && !intent.entryType) intent.entryType = "credit";
  return intent;
}

/**
 * When the rule parser already recognised the phrase, the LLM gets only this long before we
 * answer with the rules (keeps the voice loop under ~4 s even when the LLM is slow).
 */
const FAST_PATH_MS = 2000;

/**
 * Fast models sometimes drop a field ("Suresh ne 500 de diye" → payment, no name/amount).
 * When the rules agree on the intent, fill the gaps from them; the rules read these values
 * straight from the text, so nothing is invented. If the LLM says "unknown" but the rules
 * recognised the phrase, trust the rules.
 */
function mergeWithRules(llm: Intent, rules: Intent): Intent {
  if (llm.intent === "unknown" && rules.intent !== "unknown") return rules;
  if (llm.intent !== rules.intent) return llm;
  return {
    ...llm,
    customerName: llm.customerName ?? rules.customerName,
    amount: llm.amount ?? rules.amount,
    entryType: llm.entryType ?? rules.entryType,
    itemName: llm.itemName ?? rules.itemName,
    items: llm.items?.length ? llm.items : rules.items,
  };
}

type LlmOutcome = { ok: true; intent: Intent } | { ok: false; error: NonNullable<IntentResult["llmError"]> };

/**
 * The LLM and the rule parser run side by side:
 *  - rules recognised the phrase → use the LLM if it answers within FAST_PATH_MS, else the rules;
 *  - rules did not → wait for the LLM (up to LLM_TIMEOUT_MS), else "unknown".
 */
export async function extractIntent(text: string): Promise<IntentResult> {
  const rules = parseIntentFallback(text);
  if (env.MOCK_LLM) return { intent: rules, source: "fallback", llmMs: 0 };

  const started = Date.now();
  const llm: Promise<LlmOutcome> = generateJson(
    `Shopkeeper said: "${text.replace(/"/g, "'")}"`,
    intentSchema,
    SYSTEM_INSTRUCTION,
    { thinking: env.LLM_THINKING, timeoutMs: LLM_TIMEOUT_MS },
  ).then(
    (raw): LlmOutcome => ({ ok: true, intent: clean(raw, text) }),
    (err): LlmOutcome => ({
      ok: false,
      error: err instanceof LlmError
        ? { kind: err.kind, message: err.message, retryAfterSec: err.retryAfterSec }
        : { kind: "unknown", message: err instanceof Error ? err.message : String(err) },
    }),
  );

  const outcome = rules.intent === "unknown"
    ? await llm
    : await Promise.race([
        llm,
        new Promise<LlmOutcome>((resolve) =>
          setTimeout(() => resolve({ ok: false, error: { kind: "slow", message: `LLM took over ${FAST_PATH_MS} ms; used the rule parser` } }), FAST_PATH_MS),
        ),
      ]);

  const llmMs = Date.now() - started;
  if (outcome.ok) return { intent: mergeWithRules(outcome.intent, rules), source: "llm", llmMs };
  if (outcome.error.kind !== "slow") console.warn(`intent: LLM failed (${outcome.error.kind}), using rules: ${outcome.error.message}`);
  return { intent: rules, source: "fallback", llmMs, llmError: outcome.error };
}
