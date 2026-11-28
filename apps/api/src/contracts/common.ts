/**
 * Response contracts for the upcoming feature endpoints (docs/api.md). Routes build their data
 * against these types and `npm run smoke` validates live responses with the same schemas, so a
 * stub and its later real implementation cannot drift apart. Change a shape here AND in
 * docs/api.md together (the mobile app codes against the doc).
 */
import { z } from "zod";

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
export const isoMonth = z.string().regex(/^\d{4}-\d{2}$/, "YYYY-MM");
export const money = z.number().nonnegative();
export const level = z.enum(["high", "medium", "low"]);

/** Any contract schema (scripts can't import zod themselves: it lives in apps/api/node_modules). */
export type Schema = z.ZodType;

/** `{ data, meta? }` envelope. Stub responses carry `meta: { stub: true }`. */
export const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ data, meta: z.object({ stub: z.boolean() }).optional() });
