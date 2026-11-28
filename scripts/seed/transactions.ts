import { randomUUID } from "node:crypto";
import { EXPECTED, HISTORY_DAYS, type CustomerDef } from "./config";
import type { SeedContext as Ctx, SeededCustomer } from "./context";
import type { Random } from "./random";

export type TransactionRow = {
  id: string;
  merchant_id: string;
  customer_id: string | null;
  payer_id_hash: string | null;
  payer_name: string | null;
  amount: number;
  status: "SUCCESS";
  source: "seed";
  payment_mode: "UPI";
  paid_at: Date;
  created_at: Date;
};

/** Payments today must be older than this so the 4 scripted payments stay the most recent. */
const TODAY_CUTOFF_MINUTES = 35;
const OPEN_HOUR = 7;
const CLOSE_HOUR = 22;

/** Random shop-hours time on a day: busier mornings and evenings. */
function shopTime(ctx: Ctx, daysAgo: number): Date {
  const { rng, clock } = ctx;
  const r = rng.float();
  const hour = r < 0.35 ? rng.range(OPEN_HOUR, 11) : r < 0.6 ? rng.range(11, 17) : rng.range(17, CLOSE_HOUR);
  const h = Math.floor(hour);
  return clock.at(daysAgo, h, Math.floor((hour - h) * 60), rng.int(0, 59));
}

/** Random time today between opening and the cutoff (or a short window if it's early). */
function todayTime(ctx: Ctx): Date {
  const { rng, clock } = ctx;
  const end = clock.minutesAgo(TODAY_CUTOFF_MINUTES + 1).getTime();
  const open = clock.at(0, OPEN_HOUR).getTime();
  const start = end - open > 30 * 60_000 ? open : Math.max(clock.at(0, 0).getTime(), end - 3 * 3600_000);
  return new Date(rng.range(start, end));
}

function dayTarget(ctx: Ctx, daysAgo: number): number {
  const { rng, clock, festivals } = ctx;
  let target = rng.range(7000, 10000);
  if (clock.weekday(daysAgo) === 0) target *= 1.2;
  if (clock.dayOfMonth(daysAgo) <= 5) target *= 1.1;
  if (festivals.isPreFestival(daysAgo, 7)) target *= rng.range(1.5, 2);
  return Math.round(target);
}

/** Days (as daysAgo) on which a customer visits, following their persona. */
function visitDays(ctx: Ctx, c: CustomerDef): number[] {
  const { rng } = ctx;
  const oldest = c.lapsed?.startDaysAgo ?? HISTORY_DAYS - 1;
  const latest = c.lapsed?.lastDaysAgo ?? (c.recent ? 1 : 0);
  const days: number[] = [];

  if (c.persona === "daily") {
    for (let d = oldest; d >= latest; d--) if (rng.chance(0.85)) days.push(d);
    return days;
  }

  const jitter = c.lapsed ? 0 : c.persona === "occasional" ? 4 : 1;
  // Walk backwards from the most recent visit so lapsed customers stop exactly on lastDaysAgo.
  let d = c.lapsed ? latest : latest + rng.int(0, Math.max(0, c.gap - 1));
  while (d <= oldest) {
    days.push(d);
    d += Math.max(1, c.gap + rng.int(-jitter, jitter));
  }
  return days;
}

function customerPayment(ctx: Ctx, c: SeededCustomer, daysAgo: number, paidAt: Date): TransactionRow {
  const festive = ctx.festivals.isPreFestival(daysAgo, 7) ? 1.25 : 1;
  return {
    id: randomUUID(),
    merchant_id: ctx.merchantId,
    customer_id: c.id,
    payer_id_hash: c.payer_id_hash,
    payer_name: c.name,
    amount: Math.round(ctx.rng.int(c.bill[0], c.bill[1]) * festive),
    status: "SUCCESS",
    source: "seed",
    payment_mode: "UPI",
    paid_at: paidAt,
    created_at: paidAt,
  };
}

function walkIn(ctx: Ctx, amount: number, paidAt: Date): TransactionRow {
  return {
    id: randomUUID(),
    merchant_id: ctx.merchantId,
    customer_id: null,
    payer_id_hash: ctx.rng.pick(ctx.walkInHashes),
    payer_name: null,
    amount,
    status: "SUCCESS",
    source: "seed",
    payment_mode: "UPI",
    paid_at: paidAt,
    created_at: paidAt,
  };
}

function walkInAmount(rng: Random): number {
  const r = rng.float();
  if (r < 0.6) return rng.int(20, 150);
  if (r < 0.9) return rng.int(150, 400);
  return rng.int(400, 900);
}

/** Walk-in payments that add up to exactly `remaining`. */
function fillWithWalkIns(ctx: Ctx, remaining: number, time: () => Date): TransactionRow[] {
  const rows: TransactionRow[] = [];
  while (remaining > 0) {
    let amount = Math.min(walkInAmount(ctx.rng), remaining);
    if (remaining - amount < 20) amount = remaining; // never leave a tiny tail
    rows.push(walkIn(ctx, amount, time()));
    remaining -= amount;
  }
  return rows;
}

/**
 * 7 days ago (same weekday): sales up to the current time of day are pinned so the Home card
 * shows "+12% vs last week" (todaySales / 1.12), whatever time the seed runs. The rest of
 * that day is normal.
 */
function sameWeekdayLastWeek(ctx: Ctx, visits: TransactionRow[], dayTarget: number): TransactionRow[] {
  const { rng, clock } = ctx;
  const cutoff = new Date(clock.now.getTime() - 7 * 86_400_000).getTime();
  const open = clock.at(7, 7).getTime();
  const close = clock.at(7, 22).getTime();
  const beforeTarget = Math.round(EXPECTED.todaySales / (1 + EXPECTED.changeVsLastWeekPct / 100));

  const rows: TransactionRow[] = [];
  let before = beforeTarget;
  let after = Math.max(0, dayTarget - beforeTarget);
  for (const v of visits) {
    const isBefore = v.paid_at.getTime() < cutoff;
    if (isBefore && before - v.amount >= 100) { rows.push(v); before -= v.amount; }
    if (!isBefore && after - v.amount >= 0) { rows.push(v); after -= v.amount; }
  }
  const start = cutoff - open > 30 * 60_000 ? open : cutoff - 3 * 3600_000;
  rows.push(...fillWithWalkIns(ctx, before, () => new Date(rng.range(start, cutoff - 60_000))));
  if (cutoff < close) rows.push(...fillWithWalkIns(ctx, after, () => new Date(rng.range(cutoff + 60_000, close))));
  return rows;
}

export function generateTransactions(
  ctx: Ctx,
  customers: SeededCustomer[],
): TransactionRow[] {
  const byDay = new Map<number, TransactionRow[]>();
  const add = (day: number, row: TransactionRow) => {
    const list = byDay.get(day) ?? [];
    list.push(row);
    byDay.set(day, list);
  };

  for (const c of customers) {
    for (const day of visitDays(ctx, c)) {
      const paidAt = day === 0 ? todayTime(ctx) : shopTime(ctx, day);
      add(day, customerPayment(ctx, c, day, paidAt));
    }
  }

  const rows: TransactionRow[] = [];

  // Past days: customer visits + walk-ins up to the day's target.
  for (let day = HISTORY_DAYS - 1; day >= 1; day--) {
    const visits = byDay.get(day) ?? [];
    if (day === 7) {
      rows.push(...sameWeekdayLastWeek(ctx, visits, dayTarget(ctx, day)));
      continue;
    }
    const visitTotal = visits.reduce((s, r) => s + r.amount, 0);
    const target = dayTarget(ctx, day);
    rows.push(...visits, ...fillWithWalkIns(ctx, Math.max(0, target - visitTotal), () => shopTime(ctx, day)));
  }

  // Today: scripted recent payments + earlier visits + balancing walk-ins = exactly ₹8,450.
  const scripted = customers
    .filter((c): c is SeededCustomer & { recent: NonNullable<CustomerDef["recent"]> } => !!c.recent)
    .map((c) => ({ ...customerPayment(ctx, c, 0, ctx.clock.minutesAgo(c.recent.minutesAgo)), amount: c.recent.amount }));
  const scriptedTotal = scripted.reduce((s, r) => s + r.amount, 0);

  const todayVisits: TransactionRow[] = [];
  let budget = EXPECTED.todaySales - scriptedTotal;
  for (const v of byDay.get(0) ?? []) {
    if (budget - v.amount < 100) continue; // keep room for at least one walk-in
    todayVisits.push(v);
    budget -= v.amount;
  }
  rows.push(...todayVisits, ...fillWithWalkIns(ctx, budget, () => todayTime(ctx)), ...scripted);

  return rows;
}
