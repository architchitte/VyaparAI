/**
 * Numbers & quantities from spoken Hindi / Marathi / Hinglish / English:
 * "200", "₹2,100", "do sau" → 200, "dedh sau" → 150, "dhai sau" → 250, "sava sau" → 125,
 * "paune do sau" → 175, "do hazaar" → 2000, "aadha kilo" → 0.5, "paav kilo" → 0.25, "dedh kilo" → 1.5.
 */
import { toLatinKey } from "../names";

const UNITS: Record<string, number> = {
  ek: 1, one: 1,
  do: 2, don: 2, two: 2,
  tin: 3, teen: 3, three: 3,
  char: 4, four: 4,
  panch: 5, pach: 5, panc: 5, five: 5,
  che: 6, chhe: 6, chah: 6, chha: 6, saha: 6, six: 6,
  sat: 7, seven: 7,
  ath: 8, eight: 8,
  nau: 9, nav: 9, nine: 9,
  das: 10, daha: 10, ten: 10,
  gyarah: 11, akra: 11, eleven: 11,
  barah: 12, bara: 12, twelve: 12,
  terah: 13, tera: 13, thirteen: 13,
  chaudah: 14, chaudha: 14, fourteen: 14,
  pandrah: 15, pandhra: 15, fifteen: 15,
  solah: 16, sola: 16, sixteen: 16,
  satrah: 17, satra: 17, seventeen: 17,
  atharah: 18, athra: 18, eighteen: 18,
  unnis: 19, ekonis: 19, nineteen: 19,
  bis: 20, vis: 20, twenty: 20,
  ekis: 21, ekvis: 21, bais: 22, teis: 23, chaubis: 24,
  pachis: 25, pachchis: 25, panchvis: 25,
  chhabbis: 26, sattais: 27, atthais: 28, untis: 29,
  tis: 30, thirty: 30, paitis: 35, pantis: 35,
  chalis: 40, forty: 40, paitalis: 45,
  pachas: 50, pannas: 50, fifty: 50, pachpan: 55,
  sath: 60, sixty: 60, painsath: 65,
  sattar: 70, seventy: 70, pichattar: 75, pachattar: 75,
  assi: 80, ainshi: 80, eighty: 80, pachasi: 85,
  nabbe: 90, navvad: 90, ninety: 90, pachanve: 95,
};

/** Standalone fractional values: "aadha" 0.5, "paav" 0.25, "dedh" 1.5, "dhai" 2.5. */
const FRACTIONS: Record<string, number> = {
  adha: 0.5,
  half: 0.5,
  ardha: 0.5,
  pav: 0.25,
  pao: 0.25,
  quarter: 0.25,
  dedh: 1.5,
  didh: 1.5,
  did: 1.5,
  dhai: 2.5,
  adhai: 2.5,
  adich: 2.5,
};

/** Relative modifiers before the next number/multiplier: "sawa do sau" = 225, "paune do sau" = 175. */
const ADDERS: Record<string, number> = {
  sava: 0.25,
  sawa: 0.25,
  sade: 0.5,
  sadhe: 0.5,
  paune: -0.25,
  pone: -0.25,
  paun: -0.25,
  pavne: -0.25,
};

const HUNDRED = new Set(["sau", "so", "sho", "she", "hundred", "shambhar", "shembhar"]);
const THOUSAND = new Set(["hazar", "hajar", "hazaar", "hajaar", "thousand", "hazzar"]);
const LAKH = new Set(["lakh", "lac", "lakhs"]);

function isNumberWord(t: string): boolean {
  return t in UNITS || t in FRACTIONS || t in ADDERS || HUNDRED.has(t) || THOUSAND.has(t) || LAKH.has(t);
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Parse number words starting at tokens[start]; returns value and tokens consumed. */
export function parseNumberWordsAt(tokens: string[], start: number): { value: number; used: number } | null {
  let total = 0;
  let current = 0;
  let adder = 0;
  let i = start;
  let seen = false;

  for (; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (/^\d+(\.\d+)?$/.test(t)) {
      const n = Number(t);
      if (adder !== 0) {
        current = n + adder;
        adder = 0;
      } else if (current === 0) {
        current = n;
      } else {
        break;
      }
      seen = true;
      continue;
    }
    if (t in UNITS) {
      if (adder !== 0) {
        current = UNITS[t]! + adder;
        adder = 0;
      } else if (current > 0 && UNITS[t]! < 10 && current >= 20 && current % 10 === 0) {
        current += UNITS[t]!;
      } else if (current === 0) {
        current = UNITS[t]!;
      } else {
        break;
      }
      seen = true;
      continue;
    }
    if (t in FRACTIONS) {
      if (current === 0 && adder === 0) {
        current = FRACTIONS[t]!;
        seen = true;
        continue;
      }
      break;
    }
    if (t in ADDERS) {
      if (adder === 0 && current === 0) {
        adder = ADDERS[t]!;
        continue;
      }
      break;
    }
    if (HUNDRED.has(t)) {
      const base = current || (adder < 0 ? 1 : 1);
      current = (base + adder) * 100;
      adder = 0;
      seen = true;
      continue;
    }
    if (THOUSAND.has(t)) {
      const base = current || 1;
      total += (base + adder) * 1000;
      current = 0;
      adder = 0;
      seen = true;
      continue;
    }
    if (LAKH.has(t)) {
      const base = current || 1;
      total += (base + adder) * 100_000;
      current = 0;
      adder = 0;
      seen = true;
      continue;
    }
    break;
  }

  // Handle dangling "sawa" without a following multiplier ("sawa kilo" = 1.25)
  if (!seen && adder > 0) {
    return { value: round2(1 + adder), used: i - start };
  }
  const value = round2(total + current);
  return seen && value > 0 ? { value, used: i - start } : null;
}

/** Remove likely 10-digit Indian phone numbers so they are never mistaken for rupee amounts. */
export function maskPhoneSpans(text: string): string {
  const ascii = text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  return ascii
    .replace(/(?:\+?91[\s-]?)?(?:0[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, " ")
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, " ")
    .replace(/\b(?:number|phone|mobile|mob|no\.?)\s*[:=-]?\s*(?:\+?\d[\d\s-]{6,14}\d)\b/gi, " ");
}

/** First amount or quantity mentioned in the text, or undefined. Never guesses. */
export function parseAmount(text: string): number | undefined {
  const ascii = maskPhoneSpans(text)
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/(\d),(?=\d)/g, "$1");
  const tokens = toLatinKey(ascii).split(/[^a-z0-9.]+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (/^\d+(\.\d+)?$/.test(t)) {
      const parsed = parseNumberWordsAt(tokens, i);
      if (parsed) return parsed.value;
    }
    if (isNumberWord(t)) {
      const parsed = parseNumberWordsAt(tokens, i);
      if (!parsed) continue;
      // "do" alone is also the verb "give" ("likh do") — skip single ambiguous function words
      if (parsed.used === 1 && (t === "do" || t === "so" || t === "sat" || t === "das" || t === "che")) continue;
      return parsed.value;
    }
  }
  return undefined;
}
