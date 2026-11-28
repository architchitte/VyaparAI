/**
 * Amounts from spoken Hindi / Marathi / Hinglish / English:
 * "200", "₹2,100", "do sau" → 200, "paanch sau" → 500, "dedh hazaar" → 1500,
 * "sawa do sau" → 225, "saade teen sau" → 350, "don sho" (mr) → 200, "दो सौ" → 200.
 * Works on text already romanised by toLatinKey() as well as on raw input.
 */
import { toLatinKey } from "../names";

const UNITS: Record<string, number> = {
  ek: 1, one: 1,
  do: 2, don: 2, two: 2,
  tin: 3, three: 3,
  char: 4, four: 4,
  panch: 5, pach: 5, panc: 5, five: 5,
  che: 6, chhe: 6, chah: 6, chha: 6, saha: 6, six: 6,
  sat: 7, seven: 7,
  ath: 8, eight: 8,
  nau: 9, nav: 9, nine: 9,
  das: 10, daha: 10, ten: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19,
  bis: 20, vis: 20, twenty: 20, pachis: 25, pachchis: 25, tis: 30, thirty: 30, chalis: 40, forty: 40,
  pachas: 50, pannas: 50, fifty: 50, sattar: 70, assi: 80, nabbe: 90,
};
/** Absolute values: "dedh" = 1.5, "dhai" = 2.5 (as in "dedh sau" = 150). */
const FRACTIONS: Record<string, number> = { dedh: 1.5, didh: 1.5, dhai: 2.5, adhai: 2.5 };
/** Added before a multiplier: "sawa do sau" = 225, "saade teen sau" = 350. */
const ADDERS: Record<string, number> = { sava: 0.25, sawa: 0.25, sade: 0.5, sadhe: 0.5, sadhe_: 0.5 };
const HUNDRED = new Set(["sau", "so", "sho", "she", "hundred", "shambhar", "shembhar"]);
const THOUSAND = new Set(["hazar", "hajar", "hazaar", "hajaar", "thousand", "hazzar"]);
const LAKH = new Set(["lakh", "lac", "lakhs"]);

function isNumberWord(t: string): boolean {
  return t in UNITS || t in FRACTIONS || t in ADDERS || HUNDRED.has(t) || THOUSAND.has(t) || LAKH.has(t);
}

/** Parse number words starting at tokens[start]; returns value and tokens consumed. */
function parseWords(tokens: string[], start: number): { value: number; used: number } | null {
  let total = 0;
  let current = 0;
  let adder = 0;
  let i = start;
  let seen = false;
  for (; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t in UNITS) { current += UNITS[t]!; seen = true; continue; }
    if (t in FRACTIONS) { current = FRACTIONS[t]!; seen = true; continue; }
    if (t in ADDERS) { adder = ADDERS[t]!; continue; }
    if (HUNDRED.has(t)) { current = ((current || 1) + adder) * 100; adder = 0; seen = true; continue; }
    if (THOUSAND.has(t)) { total += ((current || 1) + adder) * 1000; current = 0; adder = 0; seen = true; continue; }
    if (LAKH.has(t)) { total += ((current || 1) + adder) * 100_000; current = 0; adder = 0; seen = true; continue; }
    break;
  }
  return seen ? { value: Math.round(total + current), used: i - start } : null;
}

/** First amount mentioned in the text, or undefined. Never guesses. */
export function parseAmount(text: string): number | undefined {
  const ascii = text
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/(\d),(?=\d)/g, "$1");
  const tokens = toLatinKey(ascii).split(/[^a-z0-9.]+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (/^\d+(\.\d+)?$/.test(t)) {
      let value = Number(t);
      const next = tokens[i + 1];
      if (next && HUNDRED.has(next)) value *= 100;
      else if (next && THOUSAND.has(next)) value *= 1000;
      else if (next && LAKH.has(next)) value *= 100_000;
      return value > 0 ? value : undefined;
    }
    if (isNumberWord(t)) {
      // "do" alone is also the verb "give" ("likh do") — only accept it before a multiplier
      // or another number word.
      const parsed = parseWords(tokens, i);
      if (!parsed) continue;
      if (parsed.used === 1 && (t === "do" || t === "so" || t === "sat" || t === "das" || t === "che")) continue;
      return parsed.value > 0 ? parsed.value : undefined;
    }
  }
  return undefined;
}
