import { z } from "zod";
import { isoDate, level, money } from "./common";

export const regularStatus = z.enum(["new", "pending", "sent", "won_back"]);

export const regularCustomer = z.object({
  customerId: z.uuid(),
  name: z.string(),
  /** Days with at least one visit in the last 90 days. */
  visitDays: z.number().int().nonnegative(),
  usualGapDays: z.number().positive(),
  daysSince: z.number().int().nonnegative(),
  monthlySpend: money,
  priority: level,
  suggestedOffer: z.object({ amount: money, message: z.string() }),
  /** Visit dates (IST), oldest first, last 60 days. */
  visitTimeline: z.array(isoDate),
  status: regularStatus,
});

export const regularsResponse = z.object({
  summary: z.object({
    regulars: z.number().int().nonnegative(),
    missing: z.number().int().nonnegative(),
    moneyAtRisk: money,
    /** % of win-back offers in the last 90 days that brought the customer back. */
    winbackRate: z.number().min(0).max(100),
  }),
  customers: z.array(regularCustomer),
});

export const regularsProposeBody = z.object({ customerIds: z.array(z.uuid()).min(1).max(20) });
export const regularsProposeResponse = z.object({ proposalIds: z.array(z.uuid()) });

export type RegularCustomer = z.infer<typeof regularCustomer>;
export type RegularsResponse = z.infer<typeof regularsResponse>;
export type RegularsProposeResponse = z.infer<typeof regularsProposeResponse>;
