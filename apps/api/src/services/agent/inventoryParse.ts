/**
 * Spoken Hindi / Marathi / Hinglish / English quantity + item parser.
 * Reuses `toLatinKey` from `../names` and `parseNumberWordsAt` from `./numbers`.
 */
import { toLatinKey } from "../names";
import { parseNumberWordsAt } from "./numbers";

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg", kigra: "kg",
  g: "gram", gm: "gram", gms: "gram", gram: "gram", grams: "gram",
  l: "litre", ltr: "litre", litre: "litre", litres: "litre", liter: "litre", liters: "litre", litar: "litre",
  ml: "ml",
  packet: "packet", packets: "packet", pkt: "packet", pack: "pack", packs: "pack",
  pouch: "pouch", pouches: "pouch",
  piece: "pcs", pieces: "pcs", pcs: "pcs", pc: "pcs", nag: "pcs",
  dozen: "dozen", darjan: "dozen",
  bottle: "bottle", bottles: "bottle", botal: "bottle",
  roll: "roll", rolls: "roll",
  tray: "tray", trays: "tray",
  bag: "bag", bags: "bag", bori: "bag",
  box: "box", boxes: "box", dabba: "box",
};

const ACTION_TAILS = /\b(cash|nagad|nakad|galla|rokh|mein|me|madhe|madhye|bika|bike|biki|becha|beche|bikri|vikri|vikla|vikli|vikle|sale|sold|liya|liye|hai|hain|he|ahe|aahe|karo|karna|aya|ayai|aaya|aye|aaye|order|bhejo|mangwa|mangwao|mangva|magva|kar|do|de|deta|deti|dete|ho|gaya|gayi|gaye|kharab|toota|set)\b/g;
const CONNECTORS = /\s*(?:,|\+|&|\baur\b|\btatha\b|\bevam\b|\bani\b|\band\b)\s*/i;

export type ParsedSaleLine = {
  itemName: string;
  qty: number;
  unit?: string;
};

function asciiDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/(\d),(?=\d)/g, "$1");
}

/** Parse phrases like: "2 kilo chawal aur 1 tel cash mein bika", "aadha kilo til aur 500 gram cheeni". */
export function parseItemQuantitySegments(text: string): ParsedSaleLine[] {
  const normalized = toLatinKey(asciiDigits(text))
    .replace(/[.?!]/g, " ")
    .replace(/\b(cash|nagad|nakad|galla)\s*(mein|me)?\s*(bika|bike|biki|becha|sold)?\b/g, " ")
    .replace(/\b(bika|bike|biki|becha|beche|bikri|sold|ka\s+order|order\s+bhejo|mangwa\s+lo|mangwa\s+do|aaya\s+hai|aya\s+hai)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const segments = normalized.split(CONNECTORS).map((s) => s.trim()).filter(Boolean);
  const out: ParsedSaleLine[] = [];

  for (const seg of segments) {
    const tokens = seg.replace(ACTION_TAILS, " ").trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;

    let qty: number | undefined;
    let idx = 0;
    const headNum = parseNumberWordsAt(tokens, 0);
    if (headNum) {
      qty = headNum.value;
      idx = headNum.used;
    }

    let unit: string | undefined;
    if (idx < tokens.length && UNIT_ALIASES[tokens[idx]!]) {
      unit = UNIT_ALIASES[tokens[idx]!];
      idx++;
    }

    // Handle "chawal 2 kilo" / "chawal aadha kilo"
    if (qty === undefined && tokens.length >= 2) {
      for (let i = 1; i < tokens.length; i++) {
        const parsed = parseNumberWordsAt(tokens, i);
        if (parsed) {
          qty = parsed.value;
          let removeCount = parsed.used;
          if (i + parsed.used < tokens.length && UNIT_ALIASES[tokens[i + parsed.used]!]) {
            unit = UNIT_ALIASES[tokens[i + parsed.used]!];
            removeCount++;
          }
          tokens.splice(i, removeCount);
          break;
        }
      }
    }

    const rest = tokens.slice(idx).filter((t) => {
      if (["ka", "ki", "ke", "ko", "cha", "chi", "che", "of", "from", "se"].includes(t)) return false;
      if (UNIT_ALIASES[t]) {
        unit ??= UNIT_ALIASES[t];
        return false;
      }
      return true;
    });
    const itemName = rest.join(" ").trim();
    if (!itemName) continue;
    out.push({ itemName, qty: qty ?? 1, ...(unit ? { unit } : {}) });
  }

  return out;
}

export const parseCashSaleSegments = parseItemQuantitySegments;

/** Extract item name from "chawal ka stock kitna hai" / "chawal ka stock 20 kilo kar do" / "cheeni ka rate kya hai". */
export function extractStockItemName(text: string): string | undefined {
  const latin = toLatinKey(asciiDigits(text)).replace(/[.?!,]/g, " ");
  const cleaned = latin
    .replace(/\b\d+(\.\d+)?\b/g, " ")
    .replace(/\b(kg|kgs|kilo|kilogram|gram|gm|g|litre|liter|l|ml|packet|pack|pouch|piece|pcs|pc|nag|dozen|darjan|bottle|roll|tray|bag|box)\b/g, " ")
    .replace(/\b(stock|stok|inventory|dukan|rate|price|bhav|bhaav|dam|daam|kimat|keemat|kitna|kitni|kitne|kitana|kitani|kitane|kiti|ka|ki|ke|ko|cha|chi|che|me|mein|aur|abhi|bacha|bache|bachi|hai|hain|he|ahe|aahe|available|kar|kardo|karde|karo|do|de|set|update|adjust|bana|banao|rakh|rakho|badha|badhao|ghata|ghatao|jod|jodo|aaya|aya|aye|aaye|aayi|ayi|kharab|ho|gaya|gayi|gaye|kam|zyada|jyada|mera|meri|mere|dikhana|batao|bataiye|kya|kay|rupaye|rupees|rs|how|much|is|are|in|stock|left|mangvana|mangwana|hi)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}
