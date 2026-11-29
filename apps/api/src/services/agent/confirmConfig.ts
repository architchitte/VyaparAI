/**
 * Fast rule-based YES / NO detection (runs BEFORE the LLM, < 50 ms).
 * Single source of truth for confirmation and rejection phrases across Hindi, Hinglish,
 * Marathi, and English (Latin + Devanagari).
 */
import { toLatinKey } from "../names";

export type ConfirmDecision = "confirm" | "cancel";

/** Exact YES phrases (in addition to normalized Devanagari equivalents). */
export const YES_PHRASES = [
  "haan", "ha", "haa", "han", "haanji", "haan ji", "ji haan", "ji",
  "ho", "hoy", "hau",
  "हाँ", "हां", "हा", "हाँजी", "जी हाँ", "हो", "होय", "हौ",
  "yes", "yeah", "yep", "ok", "okay",
  "theek hai", "thik hai", "theek", "thik", "sahi hai", "sahi", "pakka", "zaroor", "done", "approve",
  "kar do", "kardo", "kar de", "karde", "ye kar de", "ye kar do", "yeh kar de", "yeh kar do",
  "haan ye kar de", "haan ye kar do", "haan yeh kar de", "haan kardo", "haan kar do", "haan kar de",
  "kar dijiye", "kar dijie", "kijiye",
  "bhej do", "bhejdo", "bhej de", "bhejde", "bhejo", "haan bhej de", "haan bhej do", "haan bhejo",
  "bhej dijiye", "bhej dijie", "chalo bhejo", "chalega", "chalo theek hai", "chalo thik hai",
  "save karo", "save kar do", "save kardo", "save kar", "sev karo", "save kar de", "save kar du", "save kar dun",
  "likh do", "likhdo", "likh de", "likhde", "likh du", "likh dun", "likh doon", "likh dijiye",
  "haan likh do", "haan likh de", "haan likh du", "haan likh dun", "haan likh doon", "haan likh dijiye",
  "daal do", "dal do", "daal de", "dal de", "daal du", "daal dun", "haan daal do", "haan dal do",
  "jod do", "jod de", "haan jod do", "bilkul", "haan bilkul", "record karo", "add kar do", "confirm karo",
  "barobar", "chalel", "kara", "pathva", "pathav", "pathvun dya", "hoy liha", "kara ho",
  "हाँ ये कर दे", "हाँ करदो", "हाँ कर दो", "हाँ भेज दे", "हाँ भेज दो", "ठीक है", "सही है",
  "पक्का", "जरूर", "कर दो", "कर दे", "ये कर दे", "कर दीजिए", "भेज दो", "भेज दे", "भेज दीजिए",
  "चलो भेजो", "चलेगा", "चलो ठीक है", "सेव करो", "सेव कर दो", "सेव कर दे",
  "लिख दो", "लिख दे", "लिख दूँ", "लिख दूं", "लिख दीजिए",
  "हाँ लिख दो", "हाँ लिख दे", "हाँ लिख दूँ", "हाँ लिख दूं", "हाँ लिख दीजिए",
  "डाल दो", "हाँ डाल दो", "जोड़ दो", "हाँ जोड़ दो", "बिल्कुल", "बिलकुल", "हाँ बिल्कुल",
  "बरोबर", "चालेल", "पाठवा", "होय लिहा", "करा हो",
] as const;

export const NO_PHRASES = [
  "nahi", "nahin", "nai", "na", "nako", "no", "nope",
  "नहीं", "नही", "ना", "नको",
  "mat karo", "mat bhejo", "mat", "rehne do", "rehne de", "cancel", "cancel karo",
  "abhi nahi", "baad mein", "baad me", "radd karo", "radd", "chhodo", "chodo", "hatao",
  "ye mat bhejo", "yeh mat bhejo", "nahi ye mat bhejo", "nahi yeh mat bhejo",
  "मत करो", "मत भेजो", "रहने दो", "कैंसल", "अभी नहीं", "बाद में", "रद्द करो", "छोड़ो", "हटाओ",
] as const;

const FILLERS = new Set([
  "bhai", "bhaiya", "ji", "arey", "arre", "are", "acha", "accha", "achha", "sun", "suno",
  "please", "plz", "pls", "zara", "jara", "to", "toh", "ab", "abhi", "bas", "yaar", "re", "chalo",
]);

/**
 * Normalize utterance: lowercase, strip punctuation, Devanagari -> phonetic Latin via toLatinKey,
 * collapse stretched letters ("haaan" -> "han"/"haan", "yesss" -> "yes", "nahiii" -> "nahi").
 */
export function normalizeUtterance(text: string): string {
  const latin = toLatinKey(text)
    .replace(/[.,!?।"“”'’…:;\-_()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!latin) return "";

  return latin
    .split(" ")
    .map((w) => {
      // Collapse 3+ repeated chars first, then canonicalize stretched YES/NO tokens
      let s = w.replace(/([a-z])\1{2,}/g, "$1");
      s = s.replace(/^h+a+n+j+i+$/, "hanji");
      s = s.replace(/^h+a+n+$/, "han");
      s = s.replace(/^h+a+$/, "ha");
      s = s.replace(/^y+e+s+$/, "yes");
      s = s.replace(/^o+k+a*y*$/, (m) => (m.startsWith("okay") ? "okay" : "ok"));
      s = s.replace(/^n+a+h+i+n*$/, (m) => (m.endsWith("n") ? "nahin" : "nahi"));
      s = s.replace(/^n+o+$/, "no");
      s = s.replace(/^h+o+$/, "ho");
      return s;
    })
    .join(" ");
}

const YES_SET = new Set(YES_PHRASES.map(normalizeUtterance).filter(Boolean));
const NO_SET = new Set(NO_PHRASES.map(normalizeUtterance).filter(Boolean));
const ALL_VOCAB = new Set(
  [...YES_SET, ...NO_SET, ...FILLERS].flatMap((p) => p.split(" ")).filter(Boolean),
);
const NEGATIVE_WORDS = new Set(["nahi", "nahin", "nai", "na", "nako", "no", "nope", "mat", "cancel", "radd", "chhodo", "chodo", "hatao", "rehne"]);

/**
 * Fast (<1ms) rule-based confirm/reject classification.
 * Matches only when the utterance is purely a yes/no phrase (+ optional fillers) and has no digits
 * or entity/command words ("haan 200 aur likho" or "Deepak ko bhejo" → null).
 */
export function classifyConfirmReject(text: string | null | undefined): ConfirmDecision | null {
  if (!text || /\d|[०-९]/.test(text)) return null;
  const norm = normalizeUtterance(text);
  if (!norm) return null;

  if (NO_SET.has(norm)) return "cancel";
  if (YES_SET.has(norm)) return "confirm";

  const words = norm.split(" ").filter(Boolean);
  if (words.length > 6) return null;
  if (!words.every((w) => ALL_VOCAB.has(w))) return null;

  const core = words.filter((w) => !FILLERS.has(w));
  if (!core.length) return null;
  const corePhrase = core.join(" ");

  if (NO_SET.has(corePhrase)) return "cancel";
  if (YES_SET.has(corePhrase)) return "confirm";

  if (core.some((w) => NEGATIVE_WORDS.has(w))) {
    // e.g. "nahi mat bhejo", "abhi nahi", "ye mat bhejo"
    return "cancel";
  }

  // Greedy phrase match across core tokens (e.g. "haan ji kar dijiye", "ok kar do")
  let i = 0;
  while (i < core.length) {
    let matched = 0;
    for (let n = Math.min(4, core.length - i); n >= 1; n--) {
      if (YES_SET.has(core.slice(i, i + n).join(" "))) {
        matched = n;
        break;
      }
    }
    if (!matched) return null;
    i += matched;
  }
  return "confirm";
}
