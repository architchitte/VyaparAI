import { z } from "zod";
import { money } from "./common";

/** GET /khata (docs/api.md → Khata). */
export const khataOverviewResponse = z.object({
  totalDue: money,
  recoveredThisMonth: money,
  customersWithDues: z.number().int().nonnegative(),
  customers: z.array(z.object({
    customerId: z.uuid(),
    name: z.string(),
    initials: z.string(),
    phone: z.string().nullable(),
    balance: z.number().positive(),
    daysOverdue: z.number().int().nonnegative(),
    isOld: z.boolean(),
    oldestUnpaidAt: z.iso.datetime().nullable(),
    lastReminderAt: z.iso.datetime().nullable(),
  })),
});

export type KhataOverviewResponse = z.infer<typeof khataOverviewResponse>;
