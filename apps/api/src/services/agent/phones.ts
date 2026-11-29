/**
 * Spoken & written Indian mobile number parser and formatter.
 * Accepts digits, spaced groups ("98200 12345"), "+91 98200 12345", Devanagari digits,
 * and spoken digit words in Hindi / English / Marathi ("nau aath do shunya...", "double five").
 * Normalizes valid numbers to "+91XXXXXXXXXX" (DB format "91XXXXXXXXXX") and grouped "98200 12345".
 */
import { toLatinKey } from "../names";

const DIGIT_WORDS: Record<string, string> = {
  "0": "0", zero: "0", shunya: "0", shoonya: "0", sifar: "0", sifr: "0", jiro: "0", o: "0", oh: "0", sunna: "0",
  "1": "1", ek: "1", one: "1", van: "1",
  "2": "2", do: "2", don: "2", two: "2", tu: "2",
  "3": "3", tin: "3", teen: "3", three: "3", thri: "3",
  "4": "4", char: "4", chaar: "4", four: "4", for: "4",
  "5": "5", panch: "5", paanch: "5", pach: "5", five: "5", faiv: "5",
  "6": "6", che: "6", chhe: "6", chah: "6", saha: "6", six: "6", siks: "6",
  "7": "7", sat: "7", saat: "7", seven: "7", sevan: "7",
  "8": "8", ath: "8", aath: "8", eight: "8", et: "8",
  "9": "9", nau: "9", nav: "9", nine: "9", nain: "9",
};

const REPEAT_WORDS: Record<string, number> = {
  double: 2,
  dabal: 2,
  triple: 3,
  tripal: 3,
};

export type PhoneParseResult =
  | { found: false }
  | { found: true; valid: true; digits10: string; e164: string; dbPhone: string; grouped: string; rawText: string }
  | { found: true; valid: false; digits: string; reason: string; rawText: string };

/** Format 10 digits or 91XXXXXXXXXX into "98200 12345" for spoken/card verification. */
export function formatPhoneGroups(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const d10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.slice(-10);
  if (d10.length !== 10) return phone;
  return `${d10.slice(0, 5)} ${d10.slice(5)}`;
}

export function toE164Phone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const d10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.slice(-10);
  return `+91${d10}`;
}

export function toDbPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const d10 = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.slice(-10);
  return `91${d10}`;
}

function validateIndianMobile(digits: string, rawText: string): PhoneParseResult {
  let d = digits;
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);

  if (d.length !== 10) {
    return {
      found: true,
      valid: false,
      digits: d,
      rawText,
      reason: `Phone number 10 digits ka hona chahiye (abhi ${d.length} digits mile).`,
    };
  }
  if (!/^[6-9]/.test(d)) {
    return {
      found: true,
      valid: false,
      digits: d,
      rawText,
      reason: "Indian mobile number 6, 7, 8 ya 9 se shuru hona chahiye.",
    };
  }
  return {
    found: true,
    valid: true,
    digits10: d,
    e164: `+91${d}`,
    dbPhone: `91${d}`,
    grouped: `${d.slice(0, 5)} ${d.slice(5)}`,
    rawText,
  };
}

/**
 * Extract a phone number from free-form text (digits, spaced groups, +91, or spoken digit words).
 * Only considers digit runs >= 7 digits or explicit phone-cue / spoken-digit sequences so small amounts
 * like "200" or "500" are never treated as phone numbers.
 */
export function parsePhoneNumber(text: string): PhoneParseResult {
  const ascii = text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

  // 1) Explicit numeric sequence with optional +91 / spaces / hyphens (7..15 digits total)
  const numericMatches = [...ascii.matchAll(/(?:\+?\s*91[\s-]*)?(?:0[\s-]*)?(?:\d[\s-]?){7,14}\d/g)];
  for (const m of numericMatches) {
    const raw = m[0].trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length >= 7) {
      return validateIndianMobile(digits, raw);
    }
  }

  // 2) Spoken digit words (possibly mixed with digit chunks)
  const latin = toLatinKey(ascii).replace(/[.,!?]/g, " ");
  const tokens = latin.split(/\s+/).filter(Boolean);

  let bestDigits = "";
  let bestSpan: [number, number] | null = null;
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i]!;
    if (!(t in DIGIT_WORDS) && !(t in REPEAT_WORDS) && !/^\d+$/.test(t)) {
      i++;
      continue;
    }
    const start = i;
    let buf = "";
    while (i < tokens.length) {
      const tok = tokens[i]!;
      if (tok in REPEAT_WORDS && i + 1 < tokens.length) {
        const next = tokens[i + 1]!;
        const d = DIGIT_WORDS[next];
        if (d && d.length === 1) {
          buf += d.repeat(REPEAT_WORDS[tok]!);
          i += 2;
          continue;
        }
      }
      if (/^\d+$/.test(tok)) {
        buf += tok;
        i++;
        continue;
      }
      if (tok in DIGIT_WORDS) {
        // Guard: "do" in "kar do" / "likh do" / "do sau" shouldn't trigger unless part of a multi-digit run
        buf += DIGIT_WORDS[tok]!;
        i++;
        continue;
      }
      break;
    }
    if (buf.length >= 7 && buf.length > bestDigits.length) {
      bestDigits = buf;
      bestSpan = [start, i];
    }
    if (i === start) i++;
  }

  if (bestDigits.length >= 7 && bestSpan) {
    const rawText = tokens.slice(bestSpan[0], bestSpan[1]).join(" ");
    return validateIndianMobile(bestDigits, rawText);
  }

  // Check if explicit phone keyword followed by short digits (e.g. "number 98200")
  const explicitShort = /(?:number|phone|mobile|no\.?)\s*[:=-]?\s*(\+?\d[\d\s-]{3,14})/i.exec(ascii);
  if (explicitShort) {
    const raw = explicitShort[1]!.trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length >= 4) return validateIndianMobile(digits, raw);
  }

  return { found: false };
}

/** Strip a parsed phone substring from text for cleaner name/item extraction. */
export function stripPhoneText(text: string): string {
  const parsed = parsePhoneNumber(text);
  if (!parsed.found) return text;
  const ascii = text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  const escaped = parsed.rawText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return ascii
    .replace(new RegExp(`(?:phone|mobile|contact|number|no\\.?|नंबर|फ़ोन)\\s*[:=-]?\\s*${escaped}`, "i"), " ")
    .replace(new RegExp(escaped, "i"), " ")
    .replace(/\s+/g, " ")
    .trim();
}
