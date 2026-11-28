import { randomUUID } from "node:crypto";
import { HISTORY_DAYS } from "./config";
import type { SeedContext, SeededItem } from "./context";

export type ItemSaleRow = {
  id: string;
  merchant_id: string;
  item_id: string;
  qty: number;
  unit_price: number;
  transaction_id: null;
  sold_at: Date;
};

/** Sunday busiest, Monday slowest. Index = weekday (0 = Sunday). */
const WEEKDAY_FACTOR = [1.25, 0.9, 1, 1, 1, 1.05, 1.1];

/**
 * One row per item per day:
 * qty ~ Poisson(base rate × weekday factor × festival boost × noise).
 * Today only counts the part of the day that has passed.
 */
export function generateItemSales(ctx: SeedContext, items: SeededItem[]): ItemSaleRow[] {
  const { rng, clock, festivals } = ctx;
  const rows: ItemSaleRow[] = [];
  const openMinutes = 15 * 60; // 07:00 to 22:00
  const todayShare = Math.min(1, Math.max(0, (clock.minutesIntoToday - 7 * 60) / openMinutes));

  for (let day = HISTORY_DAYS - 1; day >= 0; day--) {
    const weekday = WEEKDAY_FACTOR[clock.weekday(day)] ?? 1;
    for (const item of items) {
      if (item.deadForDays !== undefined && day < item.deadForDays) continue;

      const lambda =
        item.rate * weekday * festivals.boost(item.category, day) * rng.range(0.8, 1.2) * (day === 0 ? todayShare : 1);
      const qty = rng.poisson(lambda);
      if (qty <= 0) continue;

      const soldAt =
        day === 0
          ? new Date(rng.range(clock.at(0, 7).getTime(), clock.now.getTime() - 60_000))
          : clock.at(day, rng.int(8, 21), rng.int(0, 59));

      rows.push({
        id: randomUUID(),
        merchant_id: ctx.merchantId,
        item_id: item.id,
        qty,
        unit_price: item.sell,
        transaction_id: null,
        sold_at: soldAt,
      });
    }
  }
  return rows;
}
