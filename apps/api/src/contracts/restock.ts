import { z } from "zod";
import { isoDate, money } from "./common";

export const restockItem = z.object({
  itemId: z.uuid(),
  name: z.string(),
  unit: z.string(),
  currentStock: z.number().nonnegative(),
  dailyAvg: z.number().nonnegative(),
  /** Festival demand multiplier (1 = normal). */
  boost: z.number().positive(),
  suggestedQty: z.number().nonnegative(),
  packSize: z.number().positive(),
  unitCost: money,
  lineTotal: money,
  reason: z.string(),
});

export const restockResponse = z.object({
  festival: z.object({ name: z.string(), date: isoDate, daysLeft: z.number().int(), orderBy: isoDate }).nullable(),
  suppliers: z.array(z.object({
    supplierId: z.uuid(),
    name: z.string(),
    items: z.array(restockItem),
    subtotal: money,
  })),
  deadStock: z.array(z.object({
    itemId: z.uuid(),
    name: z.string(),
    stock: z.number().nonnegative(),
    daysSinceLastSale: z.number().int().nonnegative(),
  })),
  total: money,
  cashAvailable: money,
});

export const restockProposeBody = z.object({
  items: z.array(z.object({ itemId: z.uuid(), qty: z.number().positive().max(10_000) })).min(1).max(100),
});
export const restockProposeResponse = z.object({ proposalIds: z.array(z.uuid()) });

export type RestockItem = z.infer<typeof restockItem>;
export type RestockResponse = z.infer<typeof restockResponse>;
export type RestockProposeResponse = z.infer<typeof restockProposeResponse>;
