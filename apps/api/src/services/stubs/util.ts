/**
 * Helpers for stub (fixture) responses. Stubs return realistic demo data in the final shape
 * (contracts/*) so the app can be built before the real logic lands. They never write to the
 * database and never message anyone. Fixture ids are fixed placeholders: valid uuids, but not
 * rows in the database.
 */
import { randomUUID } from "node:crypto";
import { istDate, startOfDay } from "../../lib/time";

/** Fixed placeholder uuid, e.g. stubId("c", 1) = "00000000-0000-4000-8000-00000000c001". */
export function stubId(kind: "a" | "b" | "c", n: number): string {
  return `00000000-0000-4000-8000-${`${kind}${n.toString(16).padStart(3, "0")}`.padStart(12, "0")}`;
}

/** New id for a "proposal" a stub pretends to create (nothing is stored). */
export const stubProposalId = (): string => randomUUID();

/** IST date `days` days ago ("YYYY-MM-DD"); negative = in the future. */
export function istDateDaysAgo(days: number): string {
  // startOfDay(-n) is IST midnight n days ahead; +1 h keeps us safely inside that IST day.
  return istDate(new Date(startOfDay(days).getTime() + 3_600_000));
}

/** Whole IST days from today until `date` ("YYYY-MM-DD"). */
export function daysUntil(date: string): number {
  const today = Date.parse(`${istDateDaysAgo(0)}T00:00:00Z`);
  return Math.round((Date.parse(`${date}T00:00:00Z`) - today) / 86_400_000);
}

export const rupees = (n: number): string => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
