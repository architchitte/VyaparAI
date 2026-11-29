/**
 * Spoken Hindi / Marathi / Hinglish / English quantity + item parser and fuzzy matcher.
 * Reuses `toLatinKey` from `../names` and number helpers from `./numbers`.
 */
import type { InventoryItemView } from "../inventory";
import { toLatinKey } from "../names";

const QTY_WORDS: Record<string, number> = {
  ek: 1, one: 1,
  do: 2, don: 2, two: 2,
  tin: 3, teen: 3, three: 3,
  char: 4, four: 4,
  panch: 5, paanch: 5, pach: 5, five: 5,
  che: 6, chhe: 6, saha: 6, six: 6,
  sat: 7, saat: 7, seven: 7,
  ath: 8, aath: 8, eight: 8,
  nau: 9, nav: 9, nine: 9,
  das: 10, daha: 10, ten: 10,
  bis: 20, bees: 20, twenty: 20,
  pachis: 25, tis: 30, chalis: 40, pachas: 50, sau: 100,
  adha: 0.5, aadha: 0.5, half: 0.5,
  dedh: 1.5, dhai: 2.5, adhai: 2.5,
};

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  l: "litre", litre: "litre", litres: "litre", liter: "litre", liters: "litre",
  packet: "packet", packets: "packet", pack: "pack", packs: "pack", pkt: "packet",
  pouch: "pouch", pouches: "pouch",
  piece: "pcs", pieces: "pcs", pcs: "pcs", pc: "pcs", nag: "pcs",
  bottle: "bottle", bottles: "bottle",
  roll: "roll", rolls: "roll",
  tray: "tray", trays: "tray",
  bag: "bag", bags: "bag",
  box: "box", boxes: "box",
};

const SYNONYMS: Record<string, string[]> = {
  chawal: ["rice", "basmati"],
  rice: ["chawal"],
  tel: ["oil", "sunflower"],
  oil: ["tel"],
  doodh: ["milk"],
  dudh: ["milk"],
  milk: ["doodh"],
  atta: ["aata", "flour", "wheat"],
  aata: ["atta", "flour"],
  chai: ["chay", "tea"],
  chay: ["chai", "tea"],
  cheeni: ["chini", "sugar", "shakkar"],
  chini: ["cheeni", "sugar"],
  shakkar: ["cheeni", "sugar"],
  sugar: ["cheeni"],
  gud: ["jaggery"],
  til: ["sesame"],
  moongfali: ["peanut", "peanuts"],
  ande: ["egg", "eggs"],
  egg: ["ande"],
  eggs: ["ande"],
  namak: ["salt"],
  dal: ["daal", "lentils"],
  sabun: ["soap"],
  nariyal: ["coconut"],
};

const ACTION_TAILS = /\b(cash|nagad|nakad|galla|mein|me|madhe|madhye|bika|bike|biki|becha|beche|bikri|vikri|sale|sold|liya|liye|hai|he|aahe|karo|karna)\b/g;
const CONNECTORS = /\s*(?:,|\+|&|\baur\b|\btatha\b|\bevam\b|\bani\b|\band\b)\s*/i;

export type ParsedSaleLine = {
  itemName: string;
  qty: number;
  unit?: string;
};

function asciiDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/(\d),(?=\d)/g, "$1");
}

/** Parse one quantity token (digit or Hindi/English number word). */
export function parseQtyToken(token: string): number | undefined {
  if (/^\d+(\.\d+)?$/.test(token)) {
    const n = Number(token);
    return n > 0 ? n : undefined;
  }
  return QTY_WORDS[token];
}

/**
 * Parse phrases like:
 *   "2 kilo chawal aur 1 tel cash mein bika"
 *   "do packet doodh aur ek litre oil cash bika"
 */
export function parseCashSaleSegments(text: string): ParsedSaleLine[] {
  const normalized = toLatinKey(asciiDigits(text))
    .replace(/[.?!]/g, " ")
    .replace(/\b(cash|nagad|nakad|galla)\s*(mein|me)?\s*(bika|bike|biki|becha|sold)?\b/g, " ")
    .replace(/\b(bika|bike|biki|becha|beche|bikri|sold)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const segments = normalized.split(CONNECTORS).map((s) => s.trim()).filter(Boolean);
  const out: ParsedSaleLine[] = [];

  for (const seg of segments) {
    const tokens = seg.replace(ACTION_TAILS, " ").trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;

    let qty = 1;
    let idx = 0;
    const firstQty = parseQtyToken(tokens[0]!);
    if (firstQty !== undefined) {
      qty = firstQty;
      idx = 1;
    }

    let unit: string | undefined;
    if (idx < tokens.length && UNIT_ALIASES[tokens[idx]!]) {
      unit = UNIT_ALIASES[tokens[idx]!];
      idx++;
    }

    // Sometimes users say "chawal 2 kilo": handle trailing qty + unit
    if (firstQty === undefined && tokens.length >= 2) {
      for (let i = 1; i < tokens.length; i++) {
        const q = parseQtyToken(tokens[i]!);
        if (q !== undefined) {
          qty = q;
          if (i + 1 < tokens.length && UNIT_ALIASES[tokens[i + 1]!]) {
            unit = UNIT_ALIASES[tokens[i + 1]!];
          }
          tokens.splice(i, unit ? 2 : 1);
          break;
        }
      }
    }

    const rest = tokens.slice(idx).filter((t) => !["ka", "ki", "ke", "of"].includes(t));
    const itemName = rest.join(" ").trim();
    if (!itemName) continue;
    out.push({ itemName, qty, ...(unit ? { unit } : {}) });
  }

  return out;
}

/** Extract the spoken item name for "chawal ka stock kitna hai" / "chawal ka stock 20 kilo kar do". */
export function extractStockItemName(text: string): string | undefined {
  const latin = toLatinKey(asciiDigits(text)).replace(/[.?!,]/g, " ");
  const cleaned = latin
    .replace(/\b\d+(\.\d+)?\b/g, " ")
    .replace(/\b(kg|kgs|kilo|kilogram|litre|liter|l|packet|pack|pouch|piece|pcs|pc|bottle|roll|tray|bag)\b/g, " ")
    .replace(/\b(stock|stok|kitna|kitni|kitne|kiti|ka|ki|ke|ko|abhi|bacha|bache|bachi|hai|he|ahe|aahe|available|kar|kardo|karo|do|de|set|update|adjust|bana|banao|rakh|rakho|badha|ghata|mera|meri|mere|dikhana|batao)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const cur = dp[j]!;
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j]!, dp[j - 1]!);
      prev = cur;
    }
  }
  return dp[n]!;
}

/** Best matching active item for a spoken query ("chawal", "tel", "doodh", "til"). */
export function matchInventoryItem(query: string, items: InventoryItemView[]): InventoryItemView | undefined {
  const qNorm = toLatinKey(query).trim();
  if (!qNorm) return undefined;
  const qTokens = qNorm.split(/\s+/).filter(Boolean);
  const expanded = new Set<string>(qTokens);
  for (const t of qTokens) {
    for (const s of SYNONYMS[t] ?? []) expanded.add(s);
  }

  const scored: Array<{ item: InventoryItemView; score: number }> = [];

  for (const item of items) {
    const baseName = toLatinKey(item.name.replace(/\s*\(.*?\)\s*/g, " ").trim());
    const fullName = toLatinKey(item.name);
    const cat = toLatinKey(item.category);
    const baseTokens = baseName.split(/\s+/).filter(Boolean);
    const allTokens = [...new Set([...baseTokens, ...fullName.split(/\s+/).filter(Boolean), cat])];

    let score: number | null = null;
    if (baseName === qNorm || fullName === qNorm || cat === qNorm) score = 0;
    else if (qTokens.some((t) => baseTokens.includes(t))) score = 1;
    else if ([...expanded].some((t) => baseTokens.includes(t) || allTokens.includes(t) || cat === t)) score = 2;
    else if (fullName.includes(qNorm) || [...expanded].some((t) => t.length >= 3 && fullName.includes(t))) score = 3;
    else {
      for (const qt of expanded) {
        if (qt.length < 3) continue;
        for (const it of allTokens) {
          if (it.length < 3) continue;
          const dist = levenshtein(qt, it);
          if (dist <= (it.length <= 4 ? 1 : 2)) {
            score = Math.min(score ?? 99, 4 + dist);
          }
        }
      }
    }

    if (score !== null) scored.push({ item, score });
  }

  if (!scored.length) return undefined;
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      // Prefer active-selling items over dead stock on synonym ties (e.g. "tel" -> Sunflower Oil over Olive Oil)
      b.item.dailyAvg - a.item.dailyAvg ||
      a.item.name.localeCompare(b.item.name),
  );
  return scored[0]!.item;
}
