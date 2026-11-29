/**
 * Conversation context for the voice LLM: recent turns, what the agent is waiting for (pending draft /
 * open question / offered suggestions), the item / customer being talked about, the screen, and the
 * shop items / customers whose names match this utterance (so the model uses real names and rates).
 * Kept small (~600 tokens max) because Groq's free tier allows only ~8k tokens per minute.
 */
import type { MerchantContext } from "../../lib/merchant";
import { searchCustomers } from "../customers";
import { getInventory } from "../inventory";
import { toLatinKey } from "../names";
import { scoreInventoryItems } from "./resolve";
import type { AgentDraftRecord, AgentSessionRecord, SessionTurn } from "./sessions";
import type { AgentActionResult, ParsedAction, VoiceRequestContext } from "./types";

const MAX_CONTEXT_CHARS = 2200;

/** Words that point back to something said earlier ("isko 14 kar do", "uska 200 aur likho"). */
const PRONOUN_RE = /\b(isk[oaie]|usk[oaie]|inh[eo]n?|unh[eo]n?|ye|yeh|yah|woh?|vo|wahi|vahi|same|it|this|that|tyala|tyacha|tyachi|hyala|hyacha|hech)\b/;

export function hasPronoun(text: string): boolean {
  return PRONOUN_RE.test(toLatinKey(text));
}

/** True when the spoken "name" is really a pronoun ("isko", "ye wala"). */
export function isPronounName(name?: string | null): boolean {
  if (!name) return false;
  const latin = toLatinKey(name).replace(/\b(wala|wali|wale|vala|vali|vale)\b/g, "").trim();
  return latin.length > 0 && latin.split(/\s+/).every((w) => PRONOUN_RE.test(w));
}

/** Most recent item / customer / vendor the conversation was about. */
export function sessionFocus(session: AgentSessionRecord): { itemName?: string; customerName?: string; vendorName?: string } {
  const out: { itemName?: string; customerName?: string; vendorName?: string } = {};
  for (const t of [...session.history].reverse()) {
    out.itemName ??= t.itemName;
    out.customerName ??= t.customerName;
    out.vendorName ??= t.vendorName;
  }
  return out;
}

const ITEM_ACTIONS = new Set(["stock_query", "stock_adjust", "stock_receive", "price_query", "price_update"]);
const CUSTOMER_ACTIONS = new Set(["khata_entry", "khata_query", "udhaar_reminder", "payment_followup", "customer_query"]);

/**
 * Fill a missing / pronoun item or customer from the conversation ("isko 14 kar do" right after
 * "Maggi ka rate kya hai" → Maggi). Works for the rule parser too, so it doesn't depend on Groq.
 */
export function fillFromFocus(action: ParsedAction, session: AgentSessionRecord, transcript: string): ParsedAction {
  const focus = sessionFocus(session);
  const pointsBack = hasPronoun(transcript);
  const next = { ...action };
  if (ITEM_ACTIONS.has(action.type) && focus.itemName && (isPronounName(action.itemName) || (!action.itemName && pointsBack))) {
    next.itemName = focus.itemName;
  }
  if (CUSTOMER_ACTIONS.has(action.type) && focus.customerName && (isPronounName(action.customerName) || (!action.customerName && pointsBack))) {
    next.customerName = focus.customerName;
  }
  return narrowToNamedCustomer(next, transcript);
}

/**
 * Rule-parser safety net for short follow-ups the rules can't read alone: "isko 13 kar do" / "15 karo"
 * right after a rate (or stock) turn continues that turn. The LLM path usually gets these from context.
 */
export function inferFollowUp(action: ParsedAction, session: AgentSessionRecord, transcript: string, amount: number | undefined): ParsedAction {
  if (amount === undefined) return action;
  const isVague = action.type === "unknown" || (action.type === "correct" && !["phone", "keepSellPrice"].includes(action.field ?? ""));
  if (!isVague) return action;
  const last = session.history[session.history.length - 1];
  const focus = sessionFocus(session);
  if (!last || !focus.itemName) return action;
  const lastTypes = last.actions.map((a) => a.split(":")[0]);
  const latin = toLatinKey(transcript);
  if (!/\b(kar|karo|kardo|karde|kar\s*do|rakh|rakho|set|ho)\b/.test(latin) && latin.split(/\s+/).length > 3) return action;
  if (lastTypes.some((t) => t === "price_query" || t === "price_update")) {
    return { type: "price_update", itemName: focus.itemName, newSellPrice: amount, confidence: 0.75 };
  }
  if (lastTypes.some((t) => t === "stock_query" || t === "stock_adjust")) {
    return { type: "stock_adjust", itemName: focus.itemName, mode: "set", qty: amount, confidence: 0.75 };
  }
  return action;
}

const EVERYONE_RE = /\b(sab|sabko|sabka|sabhi|sare|saare|sara|saara|all|everyone|everybody|sagl[ey]a|sarvanna)\b/;

/**
 * A named customer beats "everyone": the LLM sometimes sends customerName "Deepak Tiwari" together with
 * all=true / scope="overdue". Unless the shopkeeper actually said "sab / all", act on that one customer.
 */
export function narrowToNamedCustomer(action: ParsedAction, transcript: string): ParsedAction {
  const name = action.customerName;
  if (!name || name === "__ALL__" || isPronounName(name) || EVERYONE_RE.test(toLatinKey(transcript))) return action;
  if (action.type === "udhaar_reminder" && action.all) return { ...action, all: false };
  if (action.type === "khata_query" && action.scope && action.scope !== "one") return { ...action, scope: "one" };
  return action;
}

/** Item words of a rate change ("rate badalna hai" has none; "Maggi ka rate 14 karo" → "maggi"). */
export function priceItemName(itemName: string | undefined): string | undefined {
  const cleaned = itemName
    ?.replace(/\b(badal\w*|change|vadhav\w*|increase|reduce|make|upar|niche|neeche|kami|dijiye|kariye|naya|nayi|new|selling|sell|bikri|hai|he|ahe)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned && !isPronounName(cleaned) ? cleaned : undefined;
}

/** Item / customer / vendor names this turn was about, taken from the resolved results first. */
export function turnEntities(results: AgentActionResult[], plan: ParsedAction[]): Pick<SessionTurn, "itemName" | "customerName" | "vendorName"> {
  const out: Pick<SessionTurn, "itemName" | "customerName" | "vendorName"> = {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  for (const r of results) {
    const preview = (r.draft?.preview ?? {}) as Record<string, unknown>;
    const data = (r.data ?? {}) as Record<string, unknown>;
    const dataItem = (data.item ?? {}) as Record<string, unknown>;
    const dataItems = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
    const dataCustomer = (data.customer ?? {}) as Record<string, unknown>;
    out.itemName ??= str(preview.itemName) ?? str(dataItem.name) ?? (dataItems.length === 1 ? str(dataItems[0]?.name) : undefined);
    out.customerName ??= str(preview.customerName) ?? str(dataCustomer.name);
    out.vendorName ??= str(preview.vendorName);
  }
  for (const a of plan) {
    if (!isPronounName(a.itemName)) out.itemName ??= str(a.itemName);
    if (!isPronounName(a.customerName)) out.customerName ??= str(a.customerName);
    out.vendorName ??= str(a.vendorName);
  }
  return out;
}

function describeDraft(d: AgentDraftRecord): string {
  const p = d.payload;
  const bits = ["itemName", "customerName", "vendorName", "amount", "qty", "targetStock", "oldSellPrice", "newSellPrice", "unit"]
    .filter((k) => p[k] !== undefined && p[k] !== null && p[k] !== "")
    .map((k) => `${k}=${String(p[k])}`);
  return `${d.type} (${bits.join(", ")})`;
}

/** Everyday words that are never item / customer names (Hinglish, Marathi, English). */
const STOP_WORDS = new Set(
  ("aaya aya aaye aye aayi ayi aala ala kya kay hai hain he ahe aahe kitna kitni kitne kiti kar karo kardo karde " +
    "do de dijiye rate bhav dam kimat price stock baaki baki udhar udhaar likh likho likha bhej bhejo reminder " +
    "rupaye rupees kilo litre packet aaj kal abhi aur bhi nahi haan sab sabko usko isko uska iska ye yeh woh wahi " +
    "mangwana mangwa diya diye liye ke kaun kab kahan kaise bika biki bike becha the tha thi raha rahi rahe sunao " +
    "batao dikhao karna badalna badha badhao ghata ghatao kam zyada naya nayi payment paisa paise check wala wali " +
    "the and what how much is are was for with from send show tell")
    .split(" "),
);

/** Words of the utterance that could be names (drops numbers, short and everyday words). */
function nameWords(text: string): string {
  return toLatinKey(text)
    .replace(/[?.!,।]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+(\.\d+)?$/.test(w) && !STOP_WORDS.has(w))
    .join(" ");
}

export async function buildLlmContext(opts: {
  merchant: MerchantContext;
  session: AgentSessionRecord;
  pendingDraft?: AgentDraftRecord;
  transcript: string;
  screen?: VoiceRequestContext;
}): Promise<string> {
  const { merchant, session, pendingDraft, transcript } = opts;
  const lines: string[] = [];

  if (session.history.length) {
    lines.push("Recent conversation (oldest first):");
    for (const t of session.history.slice(-4)) {
      const about = [t.itemName && `item=${t.itemName}`, t.customerName && `customer=${t.customerName}`, t.vendorName && `vendor=${t.vendorName}`]
        .filter(Boolean)
        .join(", ");
      lines.push(`- Shopkeeper: "${t.user}" → Assistant [${t.actions.join("+")}${about ? `; ${about}` : ""}]: "${t.agent}"`);
    }
  }

  const focus = sessionFocus(session);
  const focusBits = [focus.itemName && `item "${focus.itemName}"`, focus.customerName && `customer "${focus.customerName}"`].filter(Boolean);
  if (focusBits.length) lines.push(`Currently talking about: ${focusBits.join(", ")} (use for "isko/iska/uska/ye/wahi/same").`);

  if (pendingDraft) lines.push(`Waiting for the shopkeeper to confirm: ${describeDraft(pendingDraft)}. A new number usually corrects it.`);
  if (session.lastQuestion && typeof session.lastQuestion.kind === "string") {
    const q = session.lastQuestion as Record<string, unknown>;
    const asked = (q.action as ParsedAction | undefined)?.type;
    lines.push(`Assistant just asked a question (${String(q.kind)}${asked ? ` for ${asked}` : ""}${q.missing ? `, missing ${String(q.missing)}` : ""}); the reply is probably the answer.`);
  }
  if (session.offeredProposals?.length) {
    lines.push(`Suggestions read out: ${session.offeredProposals.slice(0, 3).map((o) => `${o.index}. ${o.title}`).join("; ")}.`);
  }
  if (opts.screen?.screen) lines.push(`App screen open: ${opts.screen.screen}.`);

  // Shop vocabulary that matches this utterance: real names + current rates.
  const words = nameWords(transcript);
  if (words) {
    const [inv, customers] = await Promise.all([
      getInventory(merchant.id).catch(() => null),
      searchCustomers(merchant.id, words).catch(() => []),
    ]);
    const items = inv ? scoreInventoryItems(words, inv.items).filter((s) => s.score <= 2).slice(0, 5) : [];
    if (items.length) {
      lines.push(
        `Shop items matching: ${items
          .map(({ item }) => `${item.name} [${item.unit}, stock ${item.stock}, rate ${item.sellPrice ?? "unset"}]`)
          .join("; ")}.`,
      );
    }
    const cust = customers.slice(0, 3);
    if (cust.length) lines.push(`Customers matching: ${cust.map((c) => c.name).join(", ")}.`);
  }

  const text = lines.join("\n");
  return text.length > MAX_CONTEXT_CHARS ? text.slice(text.length - MAX_CONTEXT_CHARS) : text;
}
