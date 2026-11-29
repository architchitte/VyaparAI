/**
 * Entity resolver for customers, inventory items (with DB aliases + synonyms + unit check),
 * and vendors/suppliers. Also performs duplicate checks before creating new customers/vendors.
 */
import { getDb } from "../../lib/db";
import { findCustomerByPhone, searchCustomers, type CustomerCandidate } from "../customers";
import { getInventory, type InventoryItemView } from "../inventory";
import { levenshtein, nameMatchScore, toLatinKey } from "../names";
import { findVendorByPhone, listVendors, type VendorView } from "../vendors";

export type CustomerResolution =
  | { status: "found"; customer: CustomerCandidate; candidates: CustomerCandidate[] }
  | { status: "ambiguous"; candidates: CustomerCandidate[] }
  | { status: "not_found"; candidates: [] };

export type VendorResolution =
  | { status: "found"; vendor: VendorView; candidates: VendorView[] }
  | { status: "ambiguous"; candidates: VendorView[] }
  | { status: "not_found"; candidates: [] };

export type ItemResolution =
  | { status: "found"; item: InventoryItemView; candidates: InventoryItemView[] }
  | { status: "ambiguous"; candidates: InventoryItemView[] }
  | { status: "not_found"; candidates: [] };

const BUILTIN_SYNONYMS: Record<string, string[]> = {
  chawal: ["rice", "basmati", "tandul"],
  rice: ["chawal"],
  tel: ["oil", "sunflower"],
  oil: ["tel"],
  doodh: ["milk"],
  dudh: ["milk", "doodh"],
  milk: ["doodh"],
  atta: ["aata", "flour", "wheat", "pith"],
  aata: ["atta", "flour"],
  chai: ["chay", "tea", "chaha"],
  chay: ["chai", "tea"],
  cheeni: ["chini", "sugar", "shakkar", "sakhar"],
  chini: ["cheeni", "sugar"],
  shakkar: ["cheeni", "sugar"],
  sugar: ["cheeni"],
  gud: ["jaggery"],
  til: ["sesame"],
  moongfali: ["peanut", "peanuts", "shengdane"],
  ande: ["egg", "eggs"],
  egg: ["ande"],
  eggs: ["ande"],
  namak: ["salt", "mith"],
  salt: ["namak"],
  dal: ["daal", "lentils"],
  sabun: ["soap", "saban"],
  nariyal: ["coconut", "naral"],
  haldi: ["turmeric", "halad"],
  biscuit: ["biscuits", "glucose"],
  biscuits: ["biscuit", "glucose"],
};

const CANON_UNITS: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  g: "gram", gm: "gram", gms: "gram", gram: "gram", grams: "gram",
  l: "litre", ltr: "litre", litre: "litre", litres: "litre", liter: "litre", liters: "litre",
  ml: "ml",
  packet: "packet", packets: "packet", pkt: "packet", pack: "pack", packs: "pack",
  pouch: "pouch", pouches: "pouch",
  piece: "pcs", pieces: "pcs", pcs: "pcs", pc: "pcs", nag: "pcs",
  dozen: "dozen", darjan: "dozen",
  bottle: "bottle", bottles: "bottle",
  roll: "roll", rolls: "roll",
  tray: "tray", trays: "tray",
  bag: "bag", bags: "bag", bori: "bag",
  box: "box", boxes: "box", dabba: "box",
};

export function canonicalUnit(unit?: string | null): string | undefined {
  if (!unit) return undefined;
  const k = toLatinKey(unit).replace(/[^a-z]/g, "");
  return CANON_UNITS[k] ?? (k || undefined);
}

const WEIGHT_UNITS = new Set(["kg", "gram"]);
const VOLUME_UNITS = new Set(["litre", "ml"]);
const PACK_CONTAINER_UNITS = new Set(["packet", "pack", "pouch", "bag", "box", "bottle"]);
const COUNT_UNITS = new Set(["pcs", "dozen", "roll", "tray"]);

export type UnitConversion =
  | { ok: true; qty: number; unit: string; convertedFrom?: string }
  | { ok: false; reason: string; expectedUnit: string; spokenUnit: string };

/** Convert or validate spoken unit against an item's unit & name (e.g. "10 litre tel" for "Sunflower Oil (1L)" pouch). */
export function resolveItemUnit(item: InventoryItemView, qty: number, spokenUnit?: string | null): UnitConversion {
  const su = canonicalUnit(spokenUnit);
  const iu = canonicalUnit(item.unit) ?? item.unit.toLowerCase();
  if (!su || su === iu) return { ok: true, qty, unit: item.unit };

  if (su === "gram" && iu === "kg") return { ok: true, qty: Math.round((qty / 1000) * 1000) / 1000, unit: item.unit, convertedFrom: "gram" };
  if (su === "kg" && iu === "gram") return { ok: true, qty: Math.round(qty * 1000), unit: item.unit, convertedFrom: "kg" };
  if (su === "ml" && iu === "litre") return { ok: true, qty: Math.round((qty / 1000) * 1000) / 1000, unit: item.unit, convertedFrom: "ml" };
  if (su === "dozen" && iu === "pcs") return { ok: true, qty: qty * 12, unit: item.unit, convertedFrom: "dozen" };

  // "packet" <-> "pack" <-> "pouch" interchangeability
  if ((su === "packet" || su === "pack") && (iu === "packet" || iu === "pack")) {
    return { ok: true, qty, unit: item.unit };
  }

  // "10 litre tel" -> "Sunflower Oil (1L)" (unit: pouch)
  if (su === "litre" && (iu === "pouch" || iu === "bottle") && /\b1\s*l\b/i.test(item.name)) {
    return { ok: true, qty, unit: item.unit };
  }
  // "2 kilo atta" -> "Atta (5kg)" (bag): only allow if multiple of 5kg or ask; allow "(1kg)" packs
  if (su === "kg" && PACK_CONTAINER_UNITS.has(iu) && /\b1\s*kg\b/i.test(item.name)) {
    return { ok: true, qty, unit: item.unit };
  }

  // Genuine unit mismatch (e.g. "2 litre chawal", "5 kg doodh", "2 dozen tel")
  if (
    (VOLUME_UNITS.has(su) && !VOLUME_UNITS.has(iu)) ||
    (WEIGHT_UNITS.has(su) && !WEIGHT_UNITS.has(iu)) ||
    (COUNT_UNITS.has(su) && !COUNT_UNITS.has(iu)) ||
    su !== iu
  ) {
    return {
      ok: false,
      expectedUnit: item.unit,
      spokenUnit: su,
      reason: `${item.name} ${item.unit} mein aata hai, ${su} mein nahi. Kitne ${item.unit} chahiye?`,
    };
  }
  return { ok: true, qty, unit: item.unit };
}

export async function resolveCustomer(merchantId: string, query: string): Promise<CustomerResolution> {
  const candidates = await searchCustomers(merchantId, query);
  if (!candidates.length) return { status: "not_found", candidates: [] };
  if (candidates.length === 1) return { status: "found", customer: candidates[0]!, candidates };

  const top = candidates[0]!;
  const second = candidates[1]!;
  // Ambiguous when top 2 tie on match score OR top match isn't an exact first/full-name hit (score > 0)
  if (top.score === second.score || top.score > 0) {
    return { status: "ambiguous", candidates };
  }
  return { status: "found", customer: top, candidates };
}

export async function resolveVendor(merchantId: string, query: string): Promise<VendorResolution> {
  const { vendors } = await listVendors(merchantId);
  const qNorm = toLatinKey(query).replace(/[.?]/g, "").trim();
  if (!qNorm) return { status: "not_found", candidates: [] };

  const scored = vendors
    .map((v) => ({ v, score: nameMatchScore(query, v.name) }))
    .filter((m): m is { v: VendorView; score: number } => m.score !== null)
    .sort((a, b) => a.score - b.score || a.v.name.localeCompare(b.v.name));

  if (!scored.length) return { status: "not_found", candidates: [] };
  const candidates = scored.slice(0, 5).map((s) => s.v);
  if (scored.length === 1) return { status: "found", vendor: scored[0]!.v, candidates };
  if (scored[0]!.score === scored[1]!.score || scored[0]!.score > 0) {
    return { status: "ambiguous", candidates };
  }
  return { status: "found", vendor: scored[0]!.v, candidates };
}

export function scoreInventoryItems(query: string, items: InventoryItemView[]): Array<{ item: InventoryItemView; score: number }> {
  const qNorm = toLatinKey(query).trim();
  if (!qNorm) return [];
  const qTokens = qNorm.split(/\s+/).filter(Boolean);
  const expanded = new Set<string>(qTokens);
  for (const t of qTokens) {
    for (const s of BUILTIN_SYNONYMS[t] ?? []) expanded.add(toLatinKey(s));
  }

  const scored: Array<{ item: InventoryItemView; score: number }> = [];
  for (const item of items) {
    const baseName = toLatinKey(item.name.replace(/\s*\(.*?\)\s*/g, " ").trim());
    const fullName = toLatinKey(item.name);
    const cat = toLatinKey(item.category);
    const dbAliases = (item.aliases ?? []).map((a) => toLatinKey(a)).filter(Boolean);
    const baseTokens = baseName.split(/\s+/).filter(Boolean);
    const aliasTokens = dbAliases.flatMap((a) => a.split(/\s+/)).filter(Boolean);
    const allTokens = [...new Set([...baseTokens, ...fullName.split(/\s+/).filter(Boolean), cat, ...aliasTokens])];

    let score: number | null = null;
    if (baseName === qNorm || fullName === qNorm || cat === qNorm || dbAliases.includes(qNorm)) score = 0;
    else if (qTokens.some((t) => baseTokens.includes(t) || dbAliases.includes(t))) score = 1;
    else if ([...expanded].some((t) => baseTokens.includes(t) || allTokens.includes(t) || cat === t)) score = 2;
    else if (fullName.includes(qNorm) || [...expanded].some((t) => t.length >= 3 && (fullName.includes(t) || dbAliases.some((a) => a.includes(t))))) score = 3;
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

  scored.sort(
    (a, b) =>
      a.score - b.score ||
      b.item.dailyAvg - a.item.dailyAvg ||
      a.item.name.localeCompare(b.item.name),
  );
  return scored;
}

export async function resolveItem(merchantId: string, query: string): Promise<ItemResolution> {
  const inv = await getInventory(merchantId);
  const scored = scoreInventoryItems(query, inv.items);
  if (!scored.length) return { status: "not_found", candidates: [] };
  const candidates = scored.slice(0, 5).map((s) => s.item);
  if (scored.length === 1) return { status: "found", item: scored[0]!.item, candidates };

  // Prefer single best score; if two items tie at exact score (and score > 0 or distinct non-oil-tie), ask
  const top = scored[0]!;
  const second = scored[1]!;
  if (top.score === second.score && Math.abs(top.item.dailyAvg - second.item.dailyAvg) < 0.05) {
    return { status: "ambiguous", candidates };
  }
  return { status: "found", item: top.item, candidates };
}

async function isTestOverridePhone(merchantId: string, dbPhone: string): Promise<boolean> {
  const [row] = await getDb()<{ phone: string }[]>`
    select phone from test_phone_overrides where merchant_id = ${merchantId} limit 1`;
  return Boolean(row && row.phone === dbPhone);
}

export async function checkCustomerDuplicate(
  merchantId: string,
  name: string,
  dbPhone?: string,
): Promise<{ duplicate: boolean; existing?: { id: string; name: string; phone: string | null }; reason?: string }> {
  if (dbPhone && !(await isTestOverridePhone(merchantId, dbPhone))) {
    const byPhone = await findCustomerByPhone(merchantId, dbPhone);
    if (byPhone) {
      return {
        duplicate: true,
        existing: byPhone,
        reason: `Yeh phone number pehle se "${byPhone.name}" ke naam se saved hai.`,
      };
    }
  }
  const byName = await searchCustomers(merchantId, name);
  const exact = byName.find((c) => toLatinKey(c.name) === toLatinKey(name) || c.score === 0);
  if (exact && toLatinKey(exact.name) === toLatinKey(name)) {
    return {
      duplicate: true,
      existing: { id: exact.customerId, name: exact.name, phone: exact.phone },
      reason: `"${exact.name}" naam ka customer pehle se maujood hai.`,
    };
  }
  return { duplicate: false };
}

export async function checkVendorDuplicate(
  merchantId: string,
  name: string,
  dbPhone?: string,
): Promise<{ duplicate: boolean; existing?: { id: string; name: string; phone: string | null }; reason?: string }> {
  if (dbPhone && !(await isTestOverridePhone(merchantId, dbPhone))) {
    const byPhone = await findVendorByPhone(merchantId, dbPhone);
    if (byPhone) {
      return {
        duplicate: true,
        existing: byPhone,
        reason: `Yeh phone number pehle se vendor "${byPhone.name}" ke paas hai.`,
      };
    }
  }
  const { vendors } = await listVendors(merchantId);
  const exact = vendors.find((v) => toLatinKey(v.name) === toLatinKey(name));
  if (exact) {
    return {
      duplicate: true,
      existing: { id: exact.id, name: exact.name, phone: exact.phone },
      reason: `"${exact.name}" naam ka vendor pehle se maujood hai.`,
    };
  }
  return { duplicate: false };
}
