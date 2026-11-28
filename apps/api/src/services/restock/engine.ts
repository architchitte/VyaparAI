/**
 * Festival-aware restock engine. PURE functions (no DB, no clock, no LLM): every quantity comes
 * from the formulas below, so the same input always gives the same order. The LLM never decides a
 * number; it may only word the supplier message (services/restock/supplierMessage.ts).
 *
 * Dates are IST calendar days as "YYYY-MM-DD" strings. "today" is passed in.
 *
 *   dailyAvg      = mean daily qty over the last 28 full days, skipping days inside ANY festival
 *                   boost window (past spikes must not inflate normal demand)
 *   boost         = learned from the same festival last year (window avg ÷ the 28 normal days before
 *                   it, ≥ 3 sale days in the window) else festival_boosts.multiplier
 *   festivalNeed  = dailyAvg × boost × windowDays                (windowDays = days_before)
 *   stockLeft     = max(0, currentStock − dailyAvg × daysUntilWindowStart)
 *   suggested     = ceilToPack(festivalNeed × (1 + safetyBuffer) − stockLeft − onOrder)
 *   regular low   = currentStock < dailyAvg × (leadDays + 7) → ceilToPack(dailyAvg × 14 − currentStock − onOrder)
 *   orderBy       = windowStart − leadDays (earliest per supplier)
 *   dead stock    = stock > 0 and no sale in the last 30 days
 */

export const AVG_DAYS = 28;
export const FESTIVAL_HORIZON_DAYS = 60;
export const DEAD_STOCK_DAYS = 30;
export const REGULAR_COVER_DAYS = 14;
export const LOW_STOCK_EXTRA_DAYS = 7;
export const MIN_LEARNED_SALE_DAYS = 3;

export type EngineItem = {
  itemId: string;
  name: string;
  category: string;
  unit: string;
  packSize: number;
  unitCost: number;
  currentStock: number;
  onOrder: number;
  supplierId: string | null;
  supplierName: string | null;
  leadDays: number;
  /** Last sale day (null = never sold); used for dead stock. */
  lastSaleDate: string | null;
  /** Day the item was created (dead stock age when it never sold). */
  createdDate: string;
};

/** Total qty sold per item per IST day (missing day = 0). */
export type DailySale = { itemId: string; date: string; qty: number };
export type FestivalRow = { name: string; date: string };
export type BoostRow = { festival: string; category: string; multiplier: number; daysBefore: number };

export type EngineInput = {
  today: string;
  items: EngineItem[];
  sales: DailySale[];
  festivals: FestivalRow[];
  boosts: BoostRow[];
  /** merchants.safety_buffer, e.g. 0.2 = +20 %. */
  safetyBuffer: number;
};

export type BoostSource = "learned" | "default";

export type RestockLine = {
  kind: "festival" | "regular";
  itemId: string;
  name: string;
  category: string;
  unit: string;
  supplierId: string;
  supplierName: string;
  currentStock: number;
  onOrder: number;
  dailyAvg: number;
  boost: number;
  boostSource: BoostSource | null;
  suggestedQty: number;
  packSize: number;
  unitCost: number;
  lineTotal: number;
  orderBy: string;
  reason: string;
};

export type DeadStockLine = { itemId: string; name: string; stock: number; daysSinceLastSale: number };

export type NextFestival = { name: string; date: string; daysLeft: number; orderBy: string };

export type EngineResult = {
  festival: NextFestival | null;
  /** Only lines with suggestedQty > 0, festival lines first. */
  lines: RestockLine[];
  deadStock: DeadStockLine[];
};

// ---------- date helpers (UTC-noon arithmetic on calendar dates, no time zones involved) ----------

const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));

export function addDays(date: string, days: number): string {
  return new Date(toMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar days from `from` to `to` (to − from). */
export function diffDays(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY_MS);
}

// ---------- number helpers ----------

export const round = (n: number, decimals = 2) => {
  const f = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * f) / f;
};

/** Smallest multiple of packSize ≥ qty (0 for qty ≤ 0). */
export function ceilToPack(qty: number, packSize: number): number {
  if (!(qty > 0)) return 0;
  const pack = packSize > 0 ? packSize : 1;
  // 1e-9 so float noise (12.000000001) does not add a whole pack
  return round(Math.ceil(qty / pack - 1e-9) * pack, 2);
}

/** "12" for 12, "1.25" for 1.25: numbers as the reason text shows them. */
const fmt = (n: number) => String(round(n, 2));
const fmtRupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

// ---------- festival windows ----------

export type Window = { festival: string; category: string; start: string; end: string; multiplier: number; daysBefore: number; date: string };

/** Boost windows: the `days_before` days BEFORE the festival day (same rule as the seed's sales). */
export function boostWindows(festivals: FestivalRow[], boosts: BoostRow[]): Window[] {
  const out: Window[] = [];
  for (const f of festivals) {
    for (const b of boosts) {
      if (b.festival !== f.name) continue;
      out.push({
        festival: f.name, category: b.category, date: f.date, multiplier: b.multiplier, daysBefore: b.daysBefore,
        start: addDays(f.date, -b.daysBefore), end: addDays(f.date, -1),
      });
    }
  }
  return out;
}

const inWindow = (date: string, w: { start: string; end: string }) => date >= w.start && date <= w.end;

/** True when the day falls inside any festival boost window (any festival, any category). */
export function isFestivalDay(date: string, windows: Window[]): boolean {
  return windows.some((w) => inWindow(date, w));
}

/** Nearest festival in [today, today + 60 days] with a boost for a category we stock. */
export function nextFestival(today: string, festivals: FestivalRow[], boosts: BoostRow[], stockedCategories: Set<string>): FestivalRow | null {
  const horizon = addDays(today, FESTIVAL_HORIZON_DAYS);
  const candidates = festivals
    .filter((f) => f.date >= today && f.date <= horizon)
    .filter((f) => boosts.some((b) => b.festival === f.name && stockedCategories.has(b.category)))
    .sort((a, b) => a.date.localeCompare(b.date));
  return candidates[0] ?? null;
}

// ---------- demand ----------

/** qty per day for one item: Map(date → qty). */
export function salesByDay(sales: DailySale[], itemId: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of sales) if (s.itemId === itemId) m.set(s.date, (m.get(s.date) ?? 0) + s.qty);
  return m;
}

/**
 * Mean daily qty over the `days` full days before `before` (exclusive), skipping festival days.
 * Days without sales count as 0. All days excluded → plain mean over the period.
 */
export function normalDailyAvg(byDay: Map<string, number>, before: string, windows: Window[], days = AVG_DAYS): number {
  let total = 0;
  let counted = 0;
  let allTotal = 0;
  for (let i = 1; i <= days; i++) {
    const d = addDays(before, -i);
    const qty = byDay.get(d) ?? 0;
    allTotal += qty;
    if (isFestivalDay(d, windows)) continue;
    total += qty;
    counted++;
  }
  return counted > 0 ? total / counted : allTotal / days;
}

export type LearnedBoost = { boost: number; saleDays: number; windowAvg: number; normalAvg: number; festivalDate: string };

/**
 * Boost learned from last year's same festival: avg daily qty inside that year's window ÷ the normal
 * daily avg of the 28 days before the window. null if fewer than 3 sale days in the window or no
 * normal sales to compare with.
 */
export function learnedBoost(
  byDay: Map<string, number>,
  pastFestival: FestivalRow,
  daysBefore: number,
  windows: Window[],
): LearnedBoost | null {
  const start = addDays(pastFestival.date, -daysBefore);
  let total = 0;
  let saleDays = 0;
  for (let i = 0; i < daysBefore; i++) {
    const qty = byDay.get(addDays(start, i)) ?? 0;
    total += qty;
    if (qty > 0) saleDays++;
  }
  if (saleDays < MIN_LEARNED_SALE_DAYS) return null;
  const normalAvg = normalDailyAvg(byDay, start, windows);
  if (!(normalAvg > 0)) return null;
  const windowAvg = total / daysBefore;
  return { boost: round(windowAvg / normalAvg, 1), saleDays, windowAvg, normalAvg, festivalDate: pastFestival.date };
}

/** The most recent earlier occurrence of a festival (by name), e.g. last year's Sankranti. */
export function previousOccurrence(festivals: FestivalRow[], name: string, before: string): FestivalRow | null {
  return festivals
    .filter((f) => f.name === name && f.date < before)
    .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

// ---------- the engine ----------

const shortFestival = (name: string) => name.split(" ").slice(-1)[0] ?? name;

export function festivalReason(p: {
  dailyAvg: number; unit: string; boost: number; source: BoostSource; festival: string; windowDays: number;
  need: number; buffer: number; stockLeft: number; onOrder: number; qty: number;
}): string {
  const src = p.source === "learned" ? `pichhli ${shortFestival(p.festival)}` : `${shortFestival(p.festival)} ka aam boost`;
  const parts = [
    `Roz ${fmt(p.dailyAvg)} ${p.unit} × ${fmt(p.boost)} (${src}) × ${p.windowDays} din = ${fmt(p.need)} ${p.unit}`,
    `+ ${Math.round(p.buffer * 100)}% buffer`,
    `− ${fmt(p.stockLeft)} ${p.unit} stock`,
  ];
  if (p.onOrder > 0) parts.push(`− ${fmt(p.onOrder)} ${p.unit} order mein`);
  return `${parts.join(" ")} → ${fmt(p.qty)} ${p.unit}`;
}

export function regularReason(p: { dailyAvg: number; unit: string; currentStock: number; onOrder: number; qty: number }): string {
  const daysLeft = Math.floor(p.currentStock / p.dailyAvg);
  const onOrder = p.onOrder > 0 ? ` − ${fmt(p.onOrder)} order mein` : "";
  return `Roz ${fmt(p.dailyAvg)} ${p.unit} bikta hai, sirf ${daysLeft} din ka stock bacha`
    + ` (${REGULAR_COVER_DAYS} din = ${fmt(p.dailyAvg * REGULAR_COVER_DAYS)} − ${fmt(p.currentStock)} stock${onOrder} → ${fmt(p.qty)} ${p.unit})`;
}

export function computeRestock(input: EngineInput): EngineResult {
  const { today, items, festivals, boosts } = input;
  const buffer = input.safetyBuffer;
  const windows = boostWindows(festivals, boosts);
  const stocked = new Set(items.map((i) => i.category));
  const fest = nextFestival(today, festivals, boosts, stocked);
  const festBoosts = new Map(fest ? boosts.filter((b) => b.festival === fest.name).map((b) => [b.category, b]) : []);
  const lastYear = fest ? previousOccurrence(festivals, fest.name, today) : null;

  const lines: RestockLine[] = [];
  const deadStock: DeadStockLine[] = [];

  for (const item of items) {
    const byDay = salesByDay(input.sales, item.itemId);

    // Dead stock: stock > 0, no sale in the last 30 days.
    const lastSale = item.lastSaleDate;
    const daysSinceLastSale = diffDays(lastSale ?? item.createdDate, today);
    if (item.currentStock > 0 && (lastSale === null || daysSinceLastSale > DEAD_STOCK_DAYS)) {
      deadStock.push({ itemId: item.itemId, name: item.name, stock: item.currentStock, daysSinceLastSale: Math.max(0, daysSinceLastSale) });
      continue;
    }
    if (!item.supplierId || !item.supplierName) continue; // delivered by its own vendor: not ordered here

    const dailyAvg = round(normalDailyAvg(byDay, today, windows), 2);
    const base = {
      itemId: item.itemId, name: item.name, category: item.category, unit: item.unit,
      supplierId: item.supplierId, supplierName: item.supplierName,
      currentStock: item.currentStock, onOrder: item.onOrder, dailyAvg, packSize: item.packSize, unitCost: item.unitCost,
    };

    const fb = fest ? festBoosts.get(item.category) : undefined;
    if (fest && fb) {
      const learned = lastYear ? learnedBoost(byDay, lastYear, fb.daysBefore, windows) : null;
      const boost = learned ? learned.boost : fb.multiplier;
      const source: BoostSource = learned ? "learned" : "default";
      const windowStart = addDays(fest.date, -fb.daysBefore);
      const untilWindow = Math.max(0, diffDays(today, windowStart));
      const windowDays = Math.min(fb.daysBefore, Math.max(0, diffDays(today, fest.date)));
      const need = round(dailyAvg * boost * windowDays, 2);
      const stockLeft = round(Math.max(0, item.currentStock - dailyAvg * untilWindow), 2);
      const qty = ceilToPack(need * (1 + buffer) - stockLeft - item.onOrder, item.packSize);
      if (qty > 0) {
        const orderBy = maxDate(today, addDays(windowStart, -item.leadDays));
        lines.push({
          ...base, kind: "festival", boost, boostSource: source, suggestedQty: qty, lineTotal: round(qty * item.unitCost, 2), orderBy,
          reason: festivalReason({ dailyAvg, unit: item.unit, boost, source, festival: fest.name, windowDays, need, buffer, stockLeft, onOrder: item.onOrder, qty }),
        });
      }
      continue;
    }

    // Regular low stock (items the festival does not boost).
    if (dailyAvg > 0 && item.currentStock < dailyAvg * (item.leadDays + LOW_STOCK_EXTRA_DAYS)) {
      const qty = ceilToPack(dailyAvg * REGULAR_COVER_DAYS - item.currentStock - item.onOrder, item.packSize);
      if (qty > 0) {
        // Order so it lands before the shelf is empty (today if that is already too late).
        const orderBy = maxDate(today, addDays(today, Math.floor(item.currentStock / dailyAvg) - item.leadDays));
        lines.push({
          ...base, kind: "regular", boost: 1, boostSource: null, suggestedQty: qty, lineTotal: round(qty * item.unitCost, 2), orderBy,
          reason: regularReason({ dailyAvg, unit: item.unit, currentStock: item.currentStock, onOrder: item.onOrder, qty }),
        });
      }
    }
  }

  lines.sort((a, b) => (a.kind === b.kind ? b.lineTotal - a.lineTotal : a.kind === "festival" ? -1 : 1));
  deadStock.sort((a, b) => b.daysSinceLastSale - a.daysSinceLastSale || a.name.localeCompare(b.name));

  const festLines = lines.filter((l) => l.kind === "festival");
  const festival: NextFestival | null = fest
    ? {
        name: fest.name,
        date: fest.date,
        daysLeft: diffDays(today, fest.date),
        // earliest order-by across the festival items; without any, the earliest boost window − lead time
        orderBy: festLines.length
          ? minDate(festLines.map((l) => l.orderBy))
          : maxDate(today, minDate(boosts.filter((b) => b.festival === fest.name).map((b) => addDays(fest.date, -b.daysBefore)))),
      }
    : null;

  return { festival, lines, deadStock };
}

const minDate = (dates: string[]) => dates.reduce((a, b) => (b < a ? b : a));
const maxDate = (a: string, b: string) => (a > b ? a : b);

/** Lines grouped per supplier with subtotals (input order kept). */
export function groupBySupplier(lines: RestockLine[]) {
  const groups = new Map<string, { supplierId: string; name: string; items: RestockLine[]; subtotal: number; orderBy: string }>();
  for (const l of lines) {
    const g = groups.get(l.supplierId) ?? { supplierId: l.supplierId, name: l.supplierName, items: [], subtotal: 0, orderBy: l.orderBy };
    g.items.push(l);
    g.subtotal = round(g.subtotal + l.lineTotal, 2);
    if (l.orderBy < g.orderBy) g.orderBy = l.orderBy;
    groups.set(l.supplierId, g);
  }
  return [...groups.values()];
}

/** "Sankranti 47 din mein — 4 items, ₹8,400" (or "Stock kam — 2 items, ₹1,200"). */
export function proposalReason(festival: { name: string; daysLeft: number } | null, itemCount: number, total: number): string {
  const head = festival ? `${shortFestival(festival.name)} ${festival.daysLeft} din mein` : "Stock kam ho raha hai";
  return `${head} — ${itemCount} item${itemCount === 1 ? "" : "s"}, ${fmtRupees(total)}`;
}
