/**
 * Rule-based intent parser (no LLM) for the 3 demo-critical phrases, used when the LLM fails,
 * times out, is rate-limited, or MOCK_LLM=true:
 *   "Suresh ka 200 udhaar likh do" / "Suresh ne 500 de diye" / "Sureshla don sho udhari lihi"
 *   "500 aaya kya?" / "paanch sau aaye kya"
 *   "aaj kitna bika?"
 * Works on Latin and Devanagari input (both go through toLatinKey first).
 */
import { toLatinKey } from "../names";
import { parseAmount } from "./numbers";
import { extractStockItemName, parseCashSaleSegments } from "./inventoryParse";
import type { Intent } from "./intent";

const CREDIT_WORDS = /\b(udh?ar[iy]?|udhaar|khat[ae] (me|mein|madhye)|likh(o|do|na|a|i)?|lihi|lihun?|lih(a|aa))\b/;
const PAYMENT_WORDS = /\b(de diy[ae]|diy[ae]|de dil[ae]|dil[ae]|jama|vapas|wapas|chuka(ya|ye|i)?|bhar(e|le|la)|paid|payment)\b/;
const RECEIVED_WORDS = /\b(aya|aye|ayi|ae|ai|ala|ale|ali|mila|mile|mili|gaya|agaya|aagaya)\b/;
const QUESTION_WORDS = /\b(kya|ka|ky|ki)\b\s*\??\s*$|\?$/;
const SALES_WORDS = /\b(kit(a)?n[aie]|kiti)\b.*\b(bik(a|i|ri)|vik(ri|la|li)|sale|sales)\b|\b(bikri|vikri|sales?)\b.*\b(kit(a)?n[aie]|kiti|kaisi|kesi|kaisa|haal)\b/;

const BALANCE_WORDS = /\b(kit(a)?n[aie]|kiti)\b.*\b(baki|bakaya|udh?ar|dena|dene|yene)\b|\b(baki|bakaya)\b.*\b(kit(a)?n[aie]|kiti|hai kya)\b/;
const RESTOCK_WORDS = /\b(mang(a)?vana|mang(a)?vane|mangana|mangao|magvay|magvaych|order|restock|khatam|sampal|stock)\b/;
const REGULARS_WORDS = /\b(nahi|nahin|nai|nahit)\b.*\b(a raha|a rahe|a rahi|ata|ate|yet|yeto|ala)\b|\bregulars?\b/;
const BRIEFING_WORDS = /\b(hisab|hishob|briefing|summary|report)\b/;

/** Particles that follow a name: "Suresh ka", "Suresh ne", "Sureshla", "Sureshcha". */
const PARTICLES = new Set(["ka", "ki", "ke", "ne", "ko", "la", "cha", "chi", "che", "kade", "kadun", "se"]);
const SUFFIXES = /(la|ne|cha|chi|che|ka|ki|ke|ko|kade|kadun)$/;
const STOP = new Set(["aj", "kal", "mera", "meri", "ek", "do", "rupaye", "rupay", "rs", "inr", "bhai", "ji", "please", "jara", "zara"]);

function detectLanguage(latin: string): Intent["language"] {
  if (/\b(sho|lihi|dile|ala|ale|kiti|udhari|ahe|aahe|nahi ka|kara|sanga)\b|\w+la\b.*\budhari\b/.test(latin)) return "mr";
  if (/\b(how much|did|received|credit|write|sales|today)\b/.test(latin)) return "en";
  return "hi";
}

/** Spoken customer name before a particle, with Marathi suffixes stripped ("sureshla" → "suresh"). */
function extractName(latin: string): string | undefined {
  const tokens = latin.replace(/[.?,!]/g, " ").split(" ").filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (PARTICLES.has(tokens[i + 1] ?? "") && !/^\d/.test(t) && !STOP.has(t) && t.length >= 3) return t;
  }
  const first = tokens.find((t) => !/^\d/.test(t) && !STOP.has(t) && t.length >= 4);
  if (first && SUFFIXES.test(first)) {
    const stripped = first.replace(SUFFIXES, "");
    if (stripped.length >= 3) return stripped;
  }
  return undefined;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const STOCK_WORD = /\b(stock|stok)\b/;
const STOCK_ADJUST_VERBS = /\b(kar|karde|kardo|karna|set|update|adjust|bana|banao|rakh|rakho|badha|ghata|jod)\b/;
/** "Vedant ko reminder bhejo" / "yaad dilao" / Marathi "aathvan kara" / "message bhejo" (+ name). */
const REMIND_WORDS = /\b(remind(er)?|reminder|rimaind[ae]r|yaad\s+dil(a|aa)(o|na|do|iye|ao)?|yad\s+dil(a|aa)(o|na|do)?|aathvan|athvan|athavan|aatvan|message\s+(bhej|bhejo|bhej\s+do|pathva|pathav)|(whatsapp|vhatsaip|vhatsap)\s+(bhej|bhejo|kar|karo|pathva))\b/;
const CASH_SALE_WORDS = /\b(cash|nagad|nakad|galla)\b/;
const SOLD_WORDS = /\b(bik[aei]|bech[aei]|sold)\b/;
const UNIT_IN_TEXT = /\b(kilo|kg|kilogram|litre|liter|l|packet|pack|pouch|piece|pcs|pc|bottle|roll|tray|bag)\b/;
const GENERAL_ASK_WORDS = /\b(low stock|dead stock|vendor|supplier|profit|summary|sujhav|suggestion|kaise|kaunse|kya kya|kab (a?y[aei]|a?t[aei]|ae|ai)|last visit|aya tha|aye the|top item|sabse zyada|kaisi rahi)\b/;

export function parseIntentFallback(text: string): Intent {
  const latin = toLatinKey(text);
  const amount = parseAmount(text);
  const language = detectLanguage(latin);

  // Udhaar reminder by voice ("Deepak ko reminder bhejo"): before khata_entry, which "udhaar" would match
  if (REMIND_WORDS.test(latin) && amount === undefined) {
    const name = extractName(latin);
    return { intent: "udhaar_reminder", ...(name ? { customerName: capitalize(name) } : {}), language, confidence: 0.7 };
  }

  // Cash sale with items ("2 kilo chawal aur 1 tel cash mein bika") — must run before sales_query
  if ((CASH_SALE_WORDS.test(latin) || (UNIT_IN_TEXT.test(latin) && SOLD_WORDS.test(latin))) && !/\budh?ar\b/.test(latin)) {
    const segments = parseCashSaleSegments(text);
    if (segments.length > 0) {
      return {
        intent: "inventory_cash_sale",
        items: segments,
        language,
        confidence: CASH_SALE_WORDS.test(latin) ? 0.85 : 0.7,
      };
    }
  }

  // Stock adjust ("chawal ka stock 20 kilo kar do") vs stock query ("chawal ka stock kitna hai")
  if (STOCK_WORD.test(latin) && !RESTOCK_WORDS.test(latin.replace(STOCK_WORD, ""))) {
    const itemName = extractStockItemName(text);
    if (amount !== undefined && STOCK_ADJUST_VERBS.test(latin) && !QUESTION_WORDS.test(latin)) {
      return {
        intent: "stock_adjust",
        ...(itemName ? { itemName } : {}),
        amount,
        language,
        confidence: 0.8,
      };
    }
    if (itemName) {
      return {
        intent: "stock_query",
        itemName,
        language,
        confidence: 0.75,
      };
    }
  }

  if (SALES_WORDS.test(latin)) return { intent: "sales_query", language, confidence: 0.7 };
  if (BALANCE_WORDS.test(latin) && amount === undefined) {
    const name = extractName(latin);
    return { intent: "khata_query", ...(name ? { customerName: capitalize(name) } : {}), language, confidence: 0.6 };
  }

  const isPayment = PAYMENT_WORDS.test(latin);
  const isCredit = CREDIT_WORDS.test(latin);
  if (isPayment || isCredit) {
    const name = extractName(latin);
    if (name) {
      return {
        intent: "khata_entry",
        customerName: capitalize(name),
        amount,
        entryType: isPayment && !/\budh?ar/.test(latin) ? "payment" : "credit",
        language,
        confidence: 0.6,
      };
    }
  }

  if (amount !== undefined && RECEIVED_WORDS.test(latin) && QUESTION_WORDS.test(latin)) {
    return { intent: "payment_check", amount, language, confidence: 0.7 };
  }

  // Beyond the 3 critical phrases: cheap rules for the other example questions, so the demo
  // still works when the LLM is slow or out of quota.
  if (RESTOCK_WORDS.test(latin)) return { intent: "restock_query", language, confidence: 0.6 };
  if (REGULARS_WORDS.test(latin)) return { intent: "regulars_query", language, confidence: 0.6 };
  if (BRIEFING_WORDS.test(latin)) return { intent: "briefing", language, confidence: 0.6 };
  if (GENERAL_ASK_WORDS.test(latin)) return { intent: "ask", language, confidence: 0.6 };

  return { intent: "unknown", language, confidence: 0 };
}
