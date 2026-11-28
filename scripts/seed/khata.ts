import { randomUUID } from "node:crypto";
import { HISTORY_DAYS } from "./config";
import type { SeedContext, SeededCustomer } from "./context";

export type KhataRow = {
  id: string;
  merchant_id: string;
  customer_id: string;
  type: "credit" | "payment";
  amount: number;
  note: string | null;
  entry_source: "voice" | "manual" | "auto";
  transaction_id: null;
  undone: false;
  created_at: Date;
};

const CREDIT_NOTES = [
  "doodh, bread",
  "mahine ka ration",
  "atta, dal, chawal",
  "tel aur cheeni",
  "chai patti, biscuit",
  "namak, haldi, masala",
  "sabun, maggi",
];

export type KhataResult = {
  rows: KhataRow[];
  /** When each "settled this month" customer paid (customer id → payment time). */
  settledPaymentAt: Map<string, { daysAgo: number; at: Date }>;
};

/** Splits an amount into `parts` round-ish pieces (multiples of 10) that add up exactly. */
function split(ctx: SeedContext, amount: number, parts: number): number[] {
  if (parts <= 1) return [amount];
  const pieces: number[] = [];
  let left = amount;
  for (let i = 0; i < parts - 1; i++) {
    const share = Math.round((left / (parts - i)) * ctx.rng.range(0.7, 1.3) / 10) * 10;
    const piece = Math.max(10, Math.min(share, left - 10 * (parts - i - 1)));
    pieces.push(piece);
    left -= piece;
  }
  pieces.push(left);
  return pieces;
}

export function generateKhata(ctx: SeedContext, customers: SeededCustomer[]): KhataResult {
  const { rng, clock } = ctx;
  const rows: KhataRow[] = [];
  const settledPaymentAt = new Map<string, { daysAgo: number; at: Date }>();

  const entry = (c: SeededCustomer, type: KhataRow["type"], amount: number, at: Date): void => {
    rows.push({
      id: randomUUID(),
      merchant_id: ctx.merchantId,
      customer_id: c.id,
      type,
      amount,
      note: type === "credit" ? rng.pick(CREDIT_NOTES) : "udhaar chukaya",
      entry_source: type === "credit" ? (rng.chance(0.6) ? "voice" : "manual") : "manual",
      transaction_id: null,
      undone: false,
      created_at: at,
    });
  };

  /** A past credit cycle that was fully paid back on `payDay`. */
  const paidCycle = (c: SeededCustomer, payDay: number, amount: number): void => {
    const credits = split(ctx, amount, rng.int(1, 3));
    credits.forEach((amt, i) => {
      const day = Math.min(HISTORY_DAYS - 1, payDay + rng.int(3, 25) + i * 2);
      entry(c, "credit", amt, clock.at(day, rng.int(9, 20), rng.int(0, 59)));
    });
    entry(c, "payment", amount, clock.at(payDay, rng.int(10, 20), rng.int(0, 59)));
  };

  for (const c of customers) {
    if (c.dues && c.dues.length > 0) {
      // Older history: paid back before the oldest unpaid credit and before this month,
      // so "Recovered this month" only counts the settled customers below.
      const oldestDue = c.dues[0]![0];
      const historyBefore = Math.max(oldestDue, clock.monthStartDaysAgo) + 2;
      let payDay = historyBefore + rng.int(5, 30);
      for (let cycle = 0; cycle < rng.int(1, 2) && payDay < HISTORY_DAYS - 40; cycle++) {
        paidCycle(c, payDay, rng.int(4, 18) * 100);
        payDay += rng.int(40, 90);
      }
      for (const [daysAgo, amount] of c.dues) {
        entry(c, "credit", amount, clock.at(daysAgo, rng.int(9, 20), rng.int(0, 59)));
      }
    }

    if (c.settledThisMonth) {
      // Payment inside the current calendar month (IST) and before now.
      const monthStart = clock.monthStartDaysAgo;
      const payDay = monthStart >= 1 ? rng.int(1, monthStart) : 0;
      const at =
        payDay === 0
          ? clock.minutesAgo(Math.min(90, Math.max(1, clock.minutesIntoToday - 1)))
          : clock.at(payDay, rng.int(10, 20), rng.int(0, 59));
      paidCycle(c, payDay, c.settledThisMonth);
      // paidCycle used a shop-hours time; pin the payment to `at` for the today case.
      const payment = rows[rows.length - 1]!;
      payment.created_at = at;
      settledPaymentAt.set(c.id, { daysAgo: payDay, at });
    }
  }

  return { rows, settledPaymentAt };
}
