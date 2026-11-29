/**
 * Briefing wording. The LLM (generateText) writes at most 4 short Hindi sentences with placeholders
 * {{sales}} {{change}} {{topItem}} {{udhaar}} {{action}}; code fills in the facts. A template with a
 * digit, an unknown / missing placeholder, > 4 sentences or too many characters is rejected and the
 * fixed template is used instead (also on any LLM error and when MOCK_LLM=true).
 */
import { env } from "../../lib/env";
import { generateText, LlmError } from "../../lib/llm";
import type { BriefingResponse } from "../../contracts/briefing";
import { rupees, rupeesSpoken } from "./facts";
import type { BriefingFacts } from "./types";

export const PLACEHOLDERS = ["sales", "change", "topItem", "udhaar", "action"] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];

export const MAX_SENTENCES = 4;
export const MAX_TEMPLATE_CHARS = 360;
/** Sarvam bulbul:v3 accepts up to 2,500 characters per request (docs.sarvam.ai, text-to-speech). */
export const TTS_MAX_CHARS = 2500;

/** Placeholders this briefing can fill (no {{change}} without a baseline, no {{topItem}} without sales). */
export function availablePlaceholders(f: BriefingFacts): Placeholder[] {
  return PLACEHOLDERS.filter((p) => (p === "change" ? f.changePct !== null : p === "topItem" ? f.topItem !== null : true));
}

function changeSpoken(pct: number): string {
  const n = Math.round(Math.abs(pct));
  if (n === 0) return "लगभग बराबर";
  return `${n} प्रतिशत ${pct > 0 ? "ज़्यादा" : "कम"}`;
}

export function placeholderValues(f: BriefingFacts): Record<Placeholder, string> {
  return {
    sales: rupeesSpoken(f.todaySales),
    change: f.changePct === null ? "" : changeSpoken(f.changePct),
    topItem: f.topItem?.short.speech ?? "",
    udhaar: rupeesSpoken(f.udhaarToCollect),
    action: f.tomorrowAction.speech,
  };
}

/** Fixed Hindi template (fallback). Sentences adapt to missing facts; still ≤ 4 sentences. */
export function fixedTemplate(f: BriefingFacts): string {
  const s1 = f.changePct === null
    ? "नमस्ते, आज की बिक्री {{sales}} रही।"
    : "नमस्ते, आज की बिक्री {{sales}} रही, पिछले हफ़्ते इसी दिन से {{change}}।";
  const s2 = f.topItem ? (f.topItem.period === "today" ? "सबसे ज़्यादा कमाई {{topItem}} से हुई।" : "इस हफ़्ते सबसे ज़्यादा कमाई {{topItem}} से हुई।") : "";
  const s3 = f.udhaarToCollect > 0 ? "पुराना उधार {{udhaar}} वसूलना बाकी है।" : "कोई पुराना उधार बाकी नहीं है।";
  const s4 = "कल का काम: {{action}}।";
  return [s1, s2, s3, s4].filter(Boolean).join(" ");
}

export const splitSentences = (text: string): string[] =>
  text.split(/(?<=[।!?.])\s+/).map((s) => s.trim()).filter(Boolean);

const CALENDAR_WORDS = /(सोमवार|मंगलवार|बुधवार|गुरुवार|बृहस्पतिवार|शुक्रवार|शनिवार|रविवार|जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i;

/** Why a template is unusable, or null if it is fine. */
export function templateProblem(template: string, f: BriefingFacts): string | null {
  if (template.length > MAX_TEMPLATE_CHARS) return `longer than ${MAX_TEMPLATE_CHARS} chars`;
  const allowed = availablePlaceholders(f);
  const used = [...template.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!);
  const unknown = used.filter((u) => !allowed.includes(u as Placeholder));
  if (unknown.length) return `unknown placeholder {{${unknown[0]}}}`;
  for (const p of ["sales", "udhaar", "action"] as const) if (!used.includes(p)) return `missing {{${p}}}`;
  const stripped = template.replace(/\{\{\w+\}\}/g, "");
  if (/[{}]/.test(stripped)) return "broken placeholder";
  if (/[0-9०-९₹]/.test(stripped)) return "contains a number";
  // facts the model could invent without digits: weekdays, months, names of days
  if (CALENDAR_WORDS.test(stripped)) return "mentions a weekday / month";
  if (splitSentences(template).length > MAX_SENTENCES) return `more than ${MAX_SENTENCES} sentences`;
  const devanagari = (stripped.match(/[ऀ-ॿ]/g) ?? []).length;
  const latin = (stripped.match(/[A-Za-z]/g) ?? []).length;
  if (devanagari < latin * 2) return "not mostly Devanagari";
  return null;
}

export function fillTemplate(template: string, f: BriefingFacts): string {
  const values = placeholderValues(f);
  let text = template;
  for (const p of PLACEHOLDERS) text = text.split(`{{${p}}}`).join(values[p]);
  return text.replace(/\s+/g, " ").replace(/\s+([।,!?])/g, "$1").trim().slice(0, TTS_MAX_CHARS);
}

const SYSTEM_INSTRUCTION = `You write the evening voice briefing for the owner of a small Indian kirana shop.
Rules:
- Hindi in Devanagari script, warm and simple, like a helpful munim. At most 4 short sentences. Total under 300 characters.
- NEVER write any number, amount, percentage or date yourself. Use only the placeholders listed in "placeholders"; code replaces them:
  {{sales}} = today's sales in rupees (e.g. "8,450 रुपये"), {{change}} = comparison phrase vs the same weekday last week
  (e.g. "12 प्रतिशत ज़्यादा"), {{topItem}} = the item that earned the most, {{udhaar}} = OLD udhaar (more than 15 days) still to collect,
  {{action}} = tomorrow's one recommended task (a complete phrase, e.g. "Deepak Tiwari को 2,100 रुपये की याद दिलाएँ").
- Must include {{sales}}, {{udhaar}} and {{action}}. Use each placeholder at most once. Call {{udhaar}} "पुराना उधार", never "कुल उधार".
- Never name a weekday, month, date, customer, item or supplier yourself: those facts only come through the placeholders. Say "पिछले हफ़्ते इसी दिन" for the comparison.
- No English words except placeholders, no emojis, no lists, no quotes. Reply with the briefing text only.`;

// After a rate-limit / auth / config error, skip the LLM for a while (Groq free tier: ~30/min, ~1,000/day).
let llmPausedUntil = 0;

export type SpokenText = { text: string; template: string; source: "llm" | "template"; llmError?: string };

export async function writeSpokenText(f: BriefingFacts, opts: { useLlm?: boolean } = {}): Promise<SpokenText> {
  const fixed = (llmError?: string): SpokenText => {
    const template = fixedTemplate(f);
    return { text: fillTemplate(template, f), template, source: "template", ...(llmError ? { llmError } : {}) };
  };
  if (opts.useLlm === false || env.MOCK_LLM) return fixed();
  if (Date.now() < llmPausedUntil) return fixed("paused after an earlier LLM error");
  try {
    const prompt = JSON.stringify({
      placeholders: availablePlaceholders(f).map((p) => `{{${p}}}`),
      context: {
        salesUpOrDown: f.changePct === null ? "unknown" : f.changePct >= 0 ? "up" : "down",
        hasOldUdhaar: f.udhaarToCollect > 0,
        oldUdhaarCustomers: f.udhaarCustomers > 0 ? "some" : "none",
        topItemPeriod: f.topItem?.period ?? null,
      },
    });
    const raw = await generateText(prompt, SYSTEM_INSTRUCTION, { timeoutMs: 8000 });
    const template = raw.trim().replace(/^["'“]+|["'”]+$/g, "").replace(/\s+/g, " ");
    const problem = templateProblem(template, f);
    if (problem) return fixed(`LLM template rejected: ${problem}`);
    return { text: fillTemplate(template, f), template, source: "llm" };
  } catch (err) {
    if (err instanceof LlmError && ["rate_limit", "auth", "config", "model"].includes(err.kind)) llmPausedUntil = Date.now() + 60_000;
    return fixed(err instanceof Error ? err.message : String(err));
  }
}

/** The briefing cards (4–5 rows). Values use the same numbers as the home / khata screens. */
export function buildPoints(f: BriefingFacts): BriefingResponse["points"] {
  const change = f.changePct === null ? "" : ` · ${f.changePct > 0 ? "+" : ""}${f.changePct}%`;
  const points: BriefingResponse["points"] = [
    { icon: "sales", labelHi: "आज की बिक्री", labelEn: "Today's sales", value: `${rupees(f.todaySales)}${change}` },
    { icon: "sales", labelHi: "आज के पेमेंट", labelEn: "Payments today", value: `${f.paymentsCount}` },
  ];
  if (f.topItem) {
    points.push({
      icon: "stock",
      labelHi: f.topItem.period === "today" ? "आज सबसे ज़्यादा कमाई" : "इस हफ़्ते सबसे ज़्यादा कमाई",
      labelEn: f.topItem.period === "today" ? "Top item today" : "Top item (7 days)",
      value: `${f.topItem.name} · ${rupees(f.topItem.revenue)}`,
    });
  }
  points.push({
    icon: "udhaar",
    labelHi: "पुराना उधार (15+ दिन)",
    labelEn: "Old dues (15+ days)",
    value: `${rupees(f.udhaarToCollect)} · ${f.udhaarCustomers} ग्राहक`,
  });
  points.push({ icon: "regulars", labelHi: "AI सुझाव बाकी", labelEn: "Pending suggestions", value: `${f.pendingSuggestions}` });
  if (f.priceChanges?.length) {
    const top = f.priceChanges
      .slice(0, 2)
      .map((p) => {
        const sign = p.changePct > 0 ? "+" : "";
        const m = p.marginAfterPct !== null ? ` · margin ${p.marginAfterPct}%` : "";
        return `${p.itemName} ${rupees(p.oldCost)}→${rupees(p.newCost)} (${sign}${p.changePct}%${m})`;
      })
      .join("; ");
    points.push({
      icon: "stock",
      labelHi: "खरीद भाव बदलाव",
      labelEn: "Purchase cost shifts",
      value: top,
    });
  }
  return points;
}
