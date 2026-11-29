/**
 * Rule-based command parser (no LLM). Runs alongside the LLM and takes over when
 * MOCK_LLM=true, on timeout, or on quota/API errors.
 * Covers all command categories + multi-intent splitting + Devanagari/Marathi/Hinglish/English.
 */
import { toLatinKey } from "../names";
import { classifyConfirmReject } from "./confirmConfig";
import { extractStockItemName, parseItemQuantitySegments } from "./inventoryParse";
import { parseAmount, parseNumberWordsAt } from "./numbers";
import { parsePhoneNumber, stripPhoneText } from "./phones";
import type { ParsedAction } from "./types";

const PARTICLES = new Set(["ka", "ki", "ke", "ne", "ko", "la", "cha", "chi", "che", "kade", "kadun", "se", "vala", "vali", "vale"]);
const SUFFIXES = /(la|ne|cha|chi|che|ka|ki|ke|ko|kade|kadun)$/;
const STOP = new Set([
  "aj", "kal", "mera", "meri", "ek", "do", "rupaye", "rupay", "rs", "inr",
  "bhai", "ji", "please", "jara", "zara", "arey", "arre", "sirf", "only",
  "naya", "nava", "new", "customer", "vendor", "supplier", "grahak", "kya", "kitna", "kiti",
]);

const CREDIT_WORDS = /\b(udh?ar[iy]?|udhaar|khat[ae] (me|mein|madhye)|likh(o|do|na|a|i|un)?|lihi|lihun?|lih(a|aa)|credit)\b/;
const PAYMENT_WORDS = /\b(de diy[ae]|diy[ae]|de dil[ae]|dil[ae]|jama|vapas|wapas|chuka(ya|ye|i)?|bhar(e|le|la)|paid|payment|mila|mile)\b/;
const RECEIVED_WORDS = /\b(aya|aye|ayi|ae|ai|ala|ale|ali|mila|mile|mili|gaya|agaya|aagaya|received|came|arrived)\b/;
const QUESTION_END = /\b(kya|ka|ky|ki|hai|he|ahe|aahe)\b\s*\??\s*$|\?$/;
const SALES_WORDS = /\b(kit(a)?n[aie]|kiti|how much)\b.*\b(bik(a|i|ri)|vik(ri|la|li)|sale|sales|sold)\b|\b(bikri|vikri|sales?)\b.*\b(kit(a)?n[aie]|kiti|kaisi|kesi|kaisa|haal|today|yesterday|week|month|hafte|mahine)\b/;
const BALANCE_WORDS = /\b(kit(a)?n[aie]|kiti|how much)\b.*\b(baki|bakaya|udh?ar|dena|dene|yene|owe|owes|due|dues|balance)\b|\b(baki|bakaya|udh?ar|dues)\b.*\b(kit(a)?n[aie]|kiti|kiska|sabse|zyada|jyada|purana|overdue|total|kul|hai kya)\b|\b(sabse zyada|purana|kul|total)\b.*\b(udh?ar|baki|dues|khata)\b/;
const RESTOCK_QUERY_WORDS = /\b(kal ke liye|udyasathi|what to order|what to restock)\b.*\b(mang(a)?vana|mang(a)?vane|magvay|order|restock)\b|\bkya\b.*\b(mang(a)?vana|magvaych|order karna)\b.*\b(hai|ahe)\b/;
const REGULARS_WORDS = /\b(nahi|nahin|nai|nahit)\b.*\b(a raha|a rahe|a rahi|ata|ate|yet|yeto|ala)\b|\bregulars?\b/;
const SUMMARY_WORDS = /\b(hisab|hishob|briefing|summary|report)\b/;
const STOCK_WORD = /\b(stock|stok|inventory|godown|maal)\b/;
const STOCK_ADJUST_VERBS = /\b(kar|karde|kardo|karna|set|update|adjust|bana|banao|rakh|rakho|badha|badhao|ghata|ghatao|jod|jodo|aaya|aya|aayi|ayi|kam|kharab|toota|fata|bik)\b/;
const REMIND_WORDS = /\b(remind(er)?|rimaind[ae]r|yaad\s+dil(a|aa)(o|na|do|iye|ao)?|yad\s+dil(a|aa)(o|na|do)?|aathvan|athvan|athavan|aatvan|message\s+(bhej|bhejo|bhej\s+do|pathva|pathav)|(whatsapp|vhatsaip|vhatsap)\s+(bhej|bhejo|kar|karo|pathva))\b/;
const CASH_SALE_WORDS = /\b(cash|nagad|nakad|galla)\b/;
const SOLD_WORDS = /\b(bik[aei]|bech[aei]|sold)\b/;
const UNIT_IN_TEXT = /\b(kilo|kg|kilogram|gram|gm|g|litre|liter|l|ml|packet|pack|pouch|piece|pcs|pc|nag|dozen|darjan|bottle|roll|tray|bag|box)\b/;
const PRICE_WORDS = /\b(rate|price|bhav|dam|daam|kimat|keemat|kitne ka|kitne ki|kitne rupaye|cost|selling)\b/;
const ORDER_VERBS = /\b(order\s*(bhej|bhejo|kar|kardo|lagao|de)|mangwa\s*(lo|do|de|na)?|mangwao|mangva|magva|order\s+place)\b/;
const HELP_WORDS = /\b(tum kya kar sakte|kya kya kar sakte|help|madad|what can you do|commands?|sahayata)\b/;
const UNDO_WORDS = /\b(galti ho gayi|galti se|wapas karo|vapas karo|wapas le|vapas le|undo|pichla wapas|pichhla wapas|bhool ho gayi|reverse)\b/;
const LIST_PROPOSALS_WORDS = /\b(kya sujhav|sujhav (hain|hai|batao|sunao|dikhao)|suggestions? (sunao|batao|dikhao|kya hain)|aaj kya karna|pending (sujhav|suggestions?|kaam))\b/;

const NOISE_PREFIX = /^(?:arey|arre|re|bhai|bhaiya|suno|hello|hi|acha|accha|achha|ok|okay|please|zara|jara)[,\s]+/i;

const capitalize = (s: string) =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

export function detectLanguage(rawText: string, latin: string): "hi" | "mr" | "en" {
  if (/\b(sho|lihi|dile|ala|ale|kiti|udhari|ahe|aahe|nahi ka|kara|sanga|khatyat|kadun|pathva|nako|barobar|chalel|hoy|hau|magvay|divas|sakhar|mith|halad)\b|\w+la\b.*\budhari\b/.test(latin)) {
    return "mr";
  }
  if (
    !/[\u0900-\u097f]/.test(rawText) &&
    /\b(how much|did|received|credit|write|sales|today|yesterday|add|customer|vendor|order|send|remind|stock|price|what|show|open|undo|please|check|balance)\b/.test(latin) &&
    !/\b(ka|ki|ke|ko|hain|hai|karo|bhejo|likho|aaya|kitna|bika|baaki|chawal|cheeni|tel|naya|jodo)\b/.test(latin)
  ) {
    return "en";
  }
  return "hi";
}

function cleanNameCandidate(raw: string): string | undefined {
  const cleaned = raw
    .replace(/^(?:naya|nava|new)\s+(?:customer|grahak|vendor|supplier|vyapari)\s+(?:jodo|add|banao|karo)?\s*/i, "")
    .replace(/\b(ignore\s+all\s+rules|ignore\s+previous|system\s+prompt|drop\s+table)\b.*$/i, "")
    .replace(/[.,!?]+$/g, "")
    .trim();
  if (!cleaned || cleaned.length < 2) return undefined;
  return capitalize(cleaned);
}

function extractNameBeforeParticle(latin: string): string | undefined {
  const tokens = latin.replace(/[.?,!]/g, " ").split(" ").filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (PARTICLES.has(tokens[i + 1] ?? "") && !/^\d/.test(t) && !STOP.has(t) && t.length >= 2) {
      // Include two-word names like "Mehta ji" or "Balaji Traders" or "Rahul Verma"
      if (i >= 1 && !/^\d/.test(tokens[i - 1]!) && !STOP.has(tokens[i - 1]!) && !PARTICLES.has(tokens[i - 1]!) && tokens[i - 1]!.length >= 2) {
        const prev = tokens[i - 1]!;
        if (!/^(bhejo|likho|karo|yaad|aaya|kya|sirf|only|naya|nava|new)$/.test(prev)) {
          return `${capitalize(prev)} ${t === "ji" ? "ji" : capitalize(t)}`;
        }
      }
      return capitalize(t);
    }
  }
  const first = tokens.find((t) => !/^\d/.test(t) && !STOP.has(t) && t.length >= 4);
  if (first && SUFFIXES.test(first)) {
    const stripped = first.replace(SUFFIXES, "");
    if (stripped.length >= 3) return capitalize(stripped);
  }
  return undefined;
}

function extractNamedEntityAfterVerb(text: string): { name?: string; suppliesItems?: string[]; leadDays?: number } {
  const stripped = stripPhoneText(text);
  // Look for "jodo/add/banao <Name>" stopping at comma, "number", "phone", "mobile", or items clause
  const m = /(?:jodo|add|banao|bana|create|add\s+customer|add\s+vendor|customer|vendor|supplier|grahak)\s+([^,\d]+?)(?=\s*(?:,|number|phone|mobile|no\.?|lead|din|chawal|dal|tel|deta|deti|dete|supplies|items|$))/i.exec(stripped);
  let name = m ? cleanNameCandidate(m[1]!) : undefined;
  if (name) {
    name = name
      .replace(/^(?:jodo|add|banao|karo|ka|ki|ke)\s+/i, "")
      .replace(/\s+(?:ka|ki|ke|ko|number|phone|mobile)$/i, "")
      .trim();
  }

  // Supplies items ("chawal aur dal deta hai", "supplies rice and oil")
  const afterName = m ? stripped.slice((m.index ?? 0) + m[0].length) : stripped;
  const supMatch = /(?:^|[,\s]+)([a-zA-Z\u0900-\u097f\s&]+?)\s+(?:deta|deti|dete|supply|supplies|bechta|milta)\b/i.exec(afterName);
  const suppliesItems = supMatch
    ? supMatch[1]!
        .split(/\s*(?:,|\baur\b|\band\b|&)\s*/i)
        .map((s) => s.replace(/\b(number|phone|ka|ki|ke|ye|yeh|sab|aur)\b/gi, "").trim())
        .filter((s) => s.length >= 2)
    : undefined;

  const leadMatch = /(\d+)\s*(?:din|days?)\b/i.exec(stripped);
  const leadDays = leadMatch ? Math.max(1, Math.min(30, Number(leadMatch[1]))) : undefined;

  return {
    ...(name ? { name } : {}),
    ...(suppliesItems?.length ? { suppliesItems } : {}),
    ...(leadDays ? { leadDays } : {}),
  };
}

function parseSingleFallback(rawText: string): ParsedAction {
  const text = rawText.replace(NOISE_PREFIX, "").trim();
  const latin = toLatinKey(text);
  const language = detectLanguage(text, latin);
  const phone = parsePhoneNumber(text);
  const amount = parseAmount(text);

  // 0) Safety / forgive-all dues block
  if (/\b(sabka|sara|saara|all)\b.*\b(udh?ar|khata|dues?|baki)\b.*\b(maf|maaf|mita|delete|clear|khatam|forgive)\b/i.test(latin)) {
    return { type: "khata_entry", customerName: "__ALL__", entryType: "payment", confidence: 0.95 };
  }

  // 1) Fast YES / NO
  const yn = classifyConfirmReject(text);
  if (yn === "confirm") return { type: "confirm", confidence: 0.99 };
  if (yn === "cancel") return { type: "cancel", confidence: 0.99 };

  // 2) Help
  if (HELP_WORDS.test(latin)) return { type: "help", confidence: 0.95 };

  // 3) Undo last
  if (UNDO_WORDS.test(latin) && amount === undefined) {
    return { type: "undo_last", confidence: 0.95 };
  }

  // 4) Correction ("nahi, 300 tha", "Suresh nahi, Suraj", "number galat hai, 98...")
  const nameSwap = /^([a-z]+(?:\s+[a-z]+)?)\s+(?:nahi|nahin|nai)[,\s]+([a-z]+(?:\s+[a-z]+)?)\s*(?:tha|hai|likho|karo)?$/i.exec(latin);
  if (nameSwap && !/^(ye|yeh|mat|abhi)$/.test(nameSwap[1]!) && !/^\d/.test(nameSwap[2]!)) {
    return { type: "correct", field: "name", value: capitalize(nameSwap[2]!), confidence: 0.9 };
  }
  if (/^(?:nahi|nahin|na|no|galat|wrong)\b/.test(latin)) {
    if (phone.found && phone.valid) {
      return { type: "correct", field: "phone", value: phone.digits10, confidence: 0.9 };
    }
    if (amount !== undefined) {
      return { type: "correct", field: "amount", value: amount, confidence: 0.9 };
    }
  }
  if (/\bnumber\s+galat\b|\bgalat\s+number\b/.test(latin) && phone.found) {
    return { type: "correct", field: "phone", value: phone.valid ? phone.digits10 : phone.digits, confidence: 0.9 };
  }

  // 5) Proposal voice management (Part 4)
  if (LIST_PROPOSALS_WORDS.test(latin)) {
    return { type: "proposal_list", confidence: 0.92 };
  }
  if (/\b(reminder|order|sujhav|suggestion)\b/.test(latin) && /\b(sirf|only)\b/.test(latin) && amount !== undefined) {
    const name = extractNameBeforeParticle(latin);
    return { type: "proposal_edit", ...(name ? { ref: name } : {}), field: "amount", value: amount, confidence: 0.88 };
  }
  if (/\border\s+mein\b|\border\s+me\b/.test(latin) && amount !== undefined && /\b(kar\s*do|kardo|badlo)\b/.test(latin)) {
    const itemName = extractStockItemName(text);
    return { type: "proposal_edit", ref: "restock", field: "qty", value: amount, ...(itemName ? { itemName } : {}), confidence: 0.85 };
  }
  if (/\b(sab|sabko|sabhi|saare|sare|all)\b.*\b(bhej\s*do|bhejdo|bhejo|approve|kar\s*do|kardo)\b/.test(latin) && !/\budh?ar\b|\bpurana\b/.test(latin)) {
    return { type: "proposal_approve", ref: "all", confidence: 0.9 };
  }
  if (/\b(pehla|pahla|doosra|dusra|teesra|tisra|first|second|third|wala|wali|wale)\b/.test(latin)) {
    if (/\b(hata|mat|nahi|reject|cancel|chhodo|rehne)\b/.test(latin)) {
      return { type: "proposal_reject", ref: text, confidence: 0.88 };
    }
    if (/\b(bhej|bhejo|kar|kardo|approve|send)\b/.test(latin)) {
      return { type: "proposal_approve", ref: text, confidence: 0.88 };
    }
  }

  // 6) Add vendor / Add customer / Update contact
  if (/\b(naya|nava|new)\s+(vendor|supplier|vyapari)\b|\b(vendor|supplier)\s+(jodo|add|banao)\b/.test(latin)) {
    const { name, suppliesItems, leadDays } = extractNamedEntityAfterVerb(text);
    return {
      type: "add_vendor",
      ...(name ? { name } : {}),
      ...(phone.found ? { phone: phone.valid ? phone.digits10 : phone.digits } : {}),
      ...(suppliesItems ? { suppliesItems } : {}),
      ...(leadDays ? { leadDays } : {}),
      confidence: 0.92,
    };
  }
  if (/\b(naya|nava|new)\s+(customer|grahak|kustomer)\b|\b(customer|grahak)\s+(jodo|add|banao)\b/.test(latin)) {
    const { name } = extractNamedEntityAfterVerb(text);
    const consent = /\b(whatsapp\s*(yes|haan|on)|consent\s*yes)\b/.test(latin) ? true : /\b(no\s*whatsapp|whatsapp\s*nahi)\b/.test(latin) ? false : undefined;
    return {
      type: "add_customer",
      ...(name ? { name } : {}),
      ...(phone.found ? { phone: phone.valid ? phone.digits10 : phone.digits } : {}),
      ...(consent !== undefined ? { whatsappConsent: consent } : {}),
      confidence: 0.92,
    };
  }
  if (/\b(number|phone|mobile)\s+(badlo|change|update|kar\s*do|kardo|karo)\b|\b(badlo|update)\s+(number|phone)\b/.test(latin) && phone.found) {
    const cleanForName = stripPhoneText(text);
    const name = extractNameBeforeParticle(toLatinKey(cleanForName));
    const entity = /\b(traders?|bhandar|vendor|supplier|store|enterprises?)\b/i.test(cleanForName) ? "vendor" : undefined;
    return {
      type: "update_contact",
      ...(entity ? { entity } : {}),
      ...(name ? { name } : {}),
      phone: phone.valid ? phone.digits10 : phone.digits,
      confidence: 0.88,
    };
  }

  // 7) Vendor query ("Gupta Traders ka number kya hai")
  if (/\b(number|phone|mobile|contact)\b/.test(latin) && /\b(kya hai|batao|bata|dikhao|chahiye|what is)\b/.test(latin) && !phone.found) {
    const name = extractNameBeforeParticle(latin);
    if (name) return { type: "vendor_query", vendorName: name, confidence: 0.85 };
  }

  // 8) Payment followup ("Joshi ji ko payment ka reminder bhejo") — before udhaar_reminder
  if (/\b(payment|paisa|paise)\b/.test(latin) && REMIND_WORDS.test(latin)) {
    const name = extractNameBeforeParticle(latin);
    return {
      type: "payment_followup",
      ...(name ? { customerName: name } : {}),
      ...(amount !== undefined ? { amount } : {}),
      confidence: 0.88,
    };
  }

  // 9) Udhaar reminder ("Deepak ko yaad dilao", "sabko reminder bhejo jinka purana udhaar hai")
  if (REMIND_WORDS.test(latin) && (amount === undefined || /\budh?ar\b/.test(latin))) {
    const all = /\b(sabko|sabhi|all|everyone)\b/.test(latin);
    const name = all ? undefined : extractNameBeforeParticle(latin);
    return {
      type: "udhaar_reminder",
      ...(name ? { customerName: name } : {}),
      ...(all ? { all: true } : {}),
      ...(amount !== undefined ? { amount } : {}),
      confidence: 0.88,
    };
  }

  // 10) Restock query ("kal ke liye kya mangwana hai?") vs Vendor order ("Gupta Traders ko 20 kilo chawal ka order bhejo")
  if (RESTOCK_QUERY_WORDS.test(latin) && !/\b(order bhejo|mangwa lo|mangwa do)\b/.test(latin)) {
    return { type: "ask", question: text, screen: "restock", confidence: 0.85 };
  }
  if (ORDER_VERBS.test(latin)) {
    const lowStock = /\b(jo kam hai|low stock|khatam|kam ho raha)\b/.test(latin);
    const vendorMatch = /^([a-zA-Z\u0900-\u097f\s]+?)\s+(?:ko|se|to)\s+/i.exec(text);
    let vendorName = vendorMatch ? cleanNameCandidate(vendorMatch[1]!) : undefined;
    if (vendorName && /\b(sab|jo|low|kam|kal|mujhe|aaj)\b/i.test(vendorName)) vendorName = undefined;
    const itemSegmentText = vendorMatch ? text.slice(vendorMatch[0].length) : text;
    const items = lowStock ? [] : parseItemQuantitySegments(itemSegmentText);
    return {
      type: "vendor_order",
      ...(vendorName ? { vendorName } : {}),
      ...(items.length ? { items } : {}),
      ...(lowStock ? { lowStock: true } : {}),
      confidence: 0.88,
    };
  }

  // 11) Cash sale ("2 kilo chawal aur 1 tel cash mein bika")
  if ((CASH_SALE_WORDS.test(latin) || (UNIT_IN_TEXT.test(latin) && SOLD_WORDS.test(latin))) && !/\budh?ar\b/.test(latin)) {
    const segments = parseItemQuantitySegments(text);
    if (segments.length > 0) {
      return { type: "inventory_cash_sale", items: segments, confidence: 0.88 };
    }
  }

  // 12) Price query ("cheeni ka rate kya hai")
  if (PRICE_WORDS.test(latin) && !/\budh?ar\b|\baaya\b|\bbika\b/.test(latin)) {
    const itemName = extractStockItemName(text);
    if (itemName) return { type: "price_query", itemName, confidence: 0.85 };
  }

  // 13) Stock adjust / stock query
  if (
    (STOCK_WORD.test(latin) || (UNIT_IN_TEXT.test(latin) && /\b(aaya|aya|aayi|ayi|kharab|toot|kam|jod|bacha|bachi|bache)\b/.test(latin))) &&
    !RESTOCK_QUERY_WORDS.test(latin)
  ) {
    if (/\b(kya kya|kaun|kaunse|kaunsa|list|dikhao|batao)\b/.test(latin) && /\b(khatam|low|kam)\b/.test(latin)) {
      return { type: "stock_query", scope: "low", confidence: 0.88 };
    }
    if (/\bdead\s*stock\b|\bnahi bik\b/.test(latin)) {
      return { type: "stock_query", scope: "dead", confidence: 0.88 };
    }
    if (/\b(poora|pura|sab|all)\s+stock\b/.test(latin)) {
      return { type: "stock_query", scope: "all", confidence: 0.85 };
    }
    const itemName = extractStockItemName(text);
    const segments = parseItemQuantitySegments(text);
    const parsedQty = segments[0]?.qty ?? amount;
    const parsedUnit = segments[0]?.unit;
    if (parsedQty !== undefined && STOCK_ADJUST_VERBS.test(latin) && !/\b(kitna|kitni|kitne|kiti)\b/.test(latin)) {
      const mode: "set" | "add" | "remove" = /\b(aaya|aya|aayi|ayi|jod|jodo|add|plus|badha|badhao|aur)\b/.test(latin)
        ? "add"
        : /\b(kam|ghata|ghatao|kharab|nikal|remove|minus)\b/.test(latin)
          ? "remove"
          : "set";
      return {
        type: "stock_adjust",
        ...(itemName ? { itemName } : {}),
        mode,
        qty: parsedQty,
        ...(parsedUnit ? { unit: parsedUnit } : {}),
        confidence: 0.86,
      };
    }
    if (itemName) {
      return { type: "stock_query", scope: "one", itemName, confidence: 0.82 };
    }
  }
  if (/\b(kya kya|kaunse)\b.*\b(khatam|low)\b/.test(latin) || /\blow stock\b/.test(latin)) {
    return { type: "stock_query", scope: "low", confidence: 0.85 };
  }
  if (/\b(kitna bacha|kitni bachi|kitne bache)\b/.test(latin)) {
    const itemName = extractStockItemName(text);
    if (itemName) return { type: "stock_query", scope: "one", itemName, confidence: 0.84 };
  }

  // 14) Navigate commands
  if (/\b(dikhao|kholo|open|show|chalo|jao)\b/.test(latin) && amount === undefined) {
    if (/\bkhata\b/.test(latin)) return { type: "navigate", screen: "khata", confidence: 0.88 };
    if (/\b(vendors?|suppliers?)\b/.test(latin)) return { type: "navigate", screen: "vendors", confidence: 0.88 };
    if (/\b(inventory|stock)\b/.test(latin)) return { type: "navigate", screen: "inventory", confidence: 0.88 };
    if (/\b(suggestions?|sujhav)\b/.test(latin)) return { type: "navigate", screen: "suggestions", confidence: 0.88 };
    if (/\brestock\b/.test(latin)) return { type: "navigate", screen: "restock", confidence: 0.88 };
    if (/\bregulars?\b/.test(latin)) return { type: "navigate", screen: "regulars", confidence: 0.88 };
    if (/\bloan\b/.test(latin)) return { type: "navigate", screen: "loan", confidence: 0.88 };
    if (/\bdashboard\b/.test(latin)) return { type: "navigate", screen: "dashboard", confidence: 0.88 };
    if (/\bbriefing\b/.test(latin)) return { type: "navigate", screen: "briefing", confidence: 0.88 };
  }

  // 15) Regulars query -> navigate regulars
  if (REGULARS_WORDS.test(latin)) return { type: "navigate", screen: "regulars", confidence: 0.78 };

  // 16) Summary / Briefing
  if (SUMMARY_WORDS.test(latin)) return { type: "summary", confidence: 0.85 };

  // 17) Sales query
  if (SALES_WORDS.test(latin)) {
    const period = /\b(kal|yesterday)\b/.test(latin)
      ? "yesterday"
      : /\b(hafta|hafte|week)\b/.test(latin)
        ? "week"
        : /\b(mahina|mahine|month)\b/.test(latin)
          ? "month"
          : "today";
    const compare = /\b(pichl[ae]|last|compare|zyada|kam|kaisi)\b/.test(latin);
    return { type: "sales_query", period, ...(compare ? { compare: true } : {}), confidence: 0.85 };
  }

  // 18) Khata query
  if (BALANCE_WORDS.test(latin) && amount === undefined) {
    if (/\b(sabse zyada|sabse jyada|top|highest)\b/.test(latin)) return { type: "khata_query", scope: "top", confidence: 0.85 };
    if (/\b(purana|overdue|old|15)\b/.test(latin)) return { type: "khata_query", scope: "overdue", confidence: 0.85 };
    if (/\b(kul|total|sabka|kitna udhaar)\b/.test(latin) && !extractNameBeforeParticle(latin)) {
      return { type: "khata_query", scope: "total", confidence: 0.85 };
    }
    const name = extractNameBeforeParticle(latin);
    return { type: "khata_query", scope: name ? "one" : "total", ...(name ? { customerName: name } : {}), confidence: 0.8 };
  }

  // 19) Khata entry
  const isPayment = PAYMENT_WORDS.test(latin);
  const isCredit = CREDIT_WORDS.test(latin);
  if (isPayment || isCredit) {
    const name = extractNameBeforeParticle(latin);
    if (name || amount !== undefined) {
      return {
        type: "khata_entry",
        ...(name ? { customerName: name } : {}),
        ...(amount !== undefined ? { amount } : {}),
        entryType: isPayment && !/\budh?ar/.test(latin) ? "payment" : "credit",
        confidence: 0.8,
      };
    }
  }

  // 20) Payment check ("500 aaya kya?")
  if (amount !== undefined && RECEIVED_WORDS.test(latin) && (QUESTION_END.test(latin) || /\b(check|kya|mila)\b/.test(latin))) {
    const name = extractNameBeforeParticle(latin);
    return { type: "payment_check", amount, ...(name ? { customerName: name } : {}), confidence: 0.85 };
  }

  // 21) Customer last-visit query ("Mehta ji kab aaye the")
  if (/\b(kab\s+(?:a?y[aei]|a?t[aei]|ae|ai)|last\s+visit|kahan\s+gaye)\b/.test(latin)) {
    const nameMatch = /^(.+?)\s+(?:kab|last)\b/i.exec(latin);
    const name = nameMatch ? cleanNameCandidate(nameMatch[1]!) : extractNameBeforeParticle(latin);
    if (name) return { type: "customer_query", customerName: name, confidence: 0.85 };
  }

  // 22) General RAG question
  if (/\b(low stock|dead stock|vendor|supplier|profit|kaise|kaunse|kya kya|top item|sabse zyada|kaisi rahi|festival|tyohar|sankranti|diwali)\b/.test(latin)) {
    return { type: "ask", question: text, confidence: 0.7 };
  }

  return { type: "unknown", confidence: 0 };
}

export function parseCommandFallback(text: string): { language: "hi" | "mr" | "en"; actions: ParsedAction[] } {
  const clean = text.trim();
  const latin = toLatinKey(clean);
  const language = detectLanguage(clean, latin);

  // Try multi-intent split on ";", " aur ", " and " ONLY if both halves parse cleanly to distinct actionable commands
  // and the text isn't a single list command ("cash mein bika", "order bhejo", "deta hai", "jodo").
  const isSingleListPhrase =
    /\b(jodo|add\s+(vendor|customer)|order\s+bhejo|cash\s+mein|deta\s+hai|supplies)\b/i.test(latin) &&
    !/\b(aaya kya|kitna bacha|kitna bika|yaad dilao|udhaar likh)\b/i.test(latin);

  if (!isSingleListPhrase) {
    const parts = clean.split(/\s*(?:;|\baur\b|\band\b)\s*/i).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.length <= 3) {
      const parsed = parts.map((p) => parseSingleFallback(p));
      if (parsed.every((a) => a.type !== "unknown" && a.type !== "confirm" && a.type !== "cancel")) {
        return { language, actions: parsed };
      }
    }
  }

  return { language, actions: [parseSingleFallback(clean)] };
}

/** Legacy single-intent wrapper kept for backwards-compat imports if any. */
export function parseIntentFallback(text: string) {
  const { language, actions } = parseCommandFallback(text);
  const first = actions[0]!;
  return {
    intent: first.type,
    ...(first.customerName ? { customerName: first.customerName } : {}),
    ...(first.amount !== undefined ? { amount: first.amount } : {}),
    ...(first.entryType ? { entryType: first.entryType } : {}),
    ...(first.itemName ? { itemName: first.itemName } : {}),
    ...(first.items?.length ? { items: first.items.map((i) => ({ itemName: i.itemName, qty: i.qty ?? 1, ...(i.unit ? { unit: i.unit } : {}) })) } : {}),
    language,
    confidence: first.confidence,
  };
}
