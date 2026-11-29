import { z } from "zod";
import type { AppLanguage } from "../../lib/sarvam";
import type { CustomerCandidate } from "../customers";
import type { PaymentCheck } from "../payments";

export const ACTION_TYPES = [
  "stock_query",
  "stock_adjust",
  "stock_receive",
  "inventory_cash_sale",
  "price_query",
  "price_update",
  "add_vendor",
  "vendor_order",
  "vendor_query",
  "add_customer",
  "update_contact",
  "khata_entry",
  "khata_query",
  "udhaar_reminder",
  "payment_check",
  "payment_followup",
  "sales_query",
  "summary",
  "customer_query",
  "ask",
  "proposal_list",
  "proposal_approve",
  "proposal_reject",
  "proposal_edit",
  "confirm",
  "cancel",
  "correct",
  "undo_last",
  "navigate",
  "help",
  "unknown",
] as const;

export type ActionType = (typeof ACTION_TYPES)[number];

export const actionItemSchema = z.object({
  itemName: z.string().min(1),
  qty: z.number().positive().nullable().optional(),
  unit: z.string().nullable().optional(),
});

export const parsedActionSchema = z.object({
  type: z.enum(ACTION_TYPES),
  customerName: z.string().nullable().optional(),
  vendorName: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  itemName: z.string().nullable().optional(),
  items: z.array(actionItemSchema).nullable().optional(),
  suppliesItems: z.array(z.string().min(1)).nullable().optional(),
  amount: z.number().positive().nullable().optional(),
  qty: z.number().nonnegative().nullable().optional(),
  unit: z.string().nullable().optional(),
  unitCost: z.number().nonnegative().nullable().optional(),
  totalCost: z.number().nonnegative().nullable().optional(),
  newSellPrice: z.number().positive().nullable().optional(),
  keepSellPrice: z.boolean().nullable().optional(),
  mode: z.enum(["set", "add", "remove"]).nullable().optional(),
  scope: z.enum(["one", "low", "dead", "all", "top", "overdue", "total"]).nullable().optional(),
  entryType: z.enum(["credit", "payment"]).nullable().optional(),
  phone: z.string().nullable().optional(),
  leadDays: z.number().int().min(1).max(30).nullable().optional(),
  whatsappConsent: z.boolean().nullable().optional(),
  entity: z.enum(["customer", "vendor"]).nullable().optional(),
  all: z.boolean().nullable().optional(),
  lowStock: z.boolean().nullable().optional(),
  withinMinutes: z.number().int().positive().nullable().optional(),
  period: z.enum(["today", "yesterday", "week", "month"]).nullable().optional(),
  compare: z.boolean().nullable().optional(),
  question: z.string().nullable().optional(),
  ref: z.string().nullable().optional(),
  field: z.string().nullable().optional(),
  value: z.union([z.string(), z.number()]).nullable().optional(),
  screen: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).default(0.9),
});

export type ParsedAction = z.infer<typeof parsedActionSchema>;

export const multiCommandSchema = z.object({
  language: z.enum(["hi", "mr", "en"]),
  actions: z.array(parsedActionSchema).min(1).max(3),
});

export type MultiCommandPlan = z.infer<typeof multiCommandSchema>;

/** Legacy intent type preserved in VoiceCommandResponse.intent for backwards compatibility. */
export const LEGACY_INTENTS = [
  "khata_entry", "payment_check", "khata_query", "sales_query",
  "restock_query", "regulars_query", "briefing",
  "inventory_cash_sale", "stock_query", "stock_adjust", "stock_receive", "udhaar_reminder", "ask",
  "unknown",
] as const;

export type Intent = {
  intent: (typeof LEGACY_INTENTS)[number] | ActionType;
  customerName?: string;
  amount?: number;
  entryType?: "credit" | "payment";
  itemName?: string;
  items?: Array<{ itemName: string; qty: number; unit?: string }>;
  language: AppLanguage;
  confidence: number;
};

export type NavigateTo =
  | "home"
  | "restock"
  | "regulars"
  | "briefing"
  | "khata"
  | "suggestions"
  | "inventory"
  | "vendors"
  | "loan"
  | "dashboard"
  | "profile"
  | "audit"
  | "payment-check";

export type EditableField = {
  key: string;
  label: string;
  type: "text" | "number" | "boolean" | "items";
  value: unknown;
};

export type DraftView = {
  id: string;
  type: string;
  title?: string;
  preview: Record<string, unknown>;
  editableFields: EditableField[];
  warnings: string[];
  lint?: { ok: boolean; allowlisted?: boolean; note?: string; errors?: string[] };
};

export type ActionChip = { label: string; value: string };

export type AgentActionResult = {
  type: ActionType;
  status: "done" | "needs_confirmation" | "needs_info" | "blocked" | "error";
  replyText: string;
  replySpeech?: string;
  data?: unknown;
  draft?: DraftView;
  question?: string;
  chips?: ActionChip[];
  navigateTo?: string;
};

export type VoiceRequestContext = {
  screen?: string;
  focusedProposalId?: string | null;
  visibleProposalIds?: string[];
};

export type KhataDraft = {
  kind: "khata_draft";
  customer: Omit<CustomerCandidate, "score">;
  candidates: Omit<CustomerCandidate, "score">[];
  entryType: "credit" | "payment";
  amount: number;
  currentBalance: number;
  newBalancePreview: number;
  warning: "PAYMENT_EXCEEDS_BALANCE" | null;
  save: {
    method: "POST";
    path: "/khata/entries";
    body: { customerId: string; type: "credit" | "payment"; amount: number; note: string; source: "voice" };
  };
};

export type CashSaleDraftItem = {
  itemId: string;
  name: string;
  qty: number;
  unit: string;
  lineTotal: number;
};

/** Legacy result shape preserved on VoiceCommandResponse.result for the first action. */
export type AgentResult =
  | KhataDraft
  | { kind: "needs_input"; missing: "amount" | "customer" | "item" | "phone" | "consent"; entryType?: "credit" | "payment"; customerName?: string; candidates?: Omit<CustomerCandidate, "score">[] }
  | { kind: "customer_not_found"; spokenName: string }
  | ({ kind: "payment_check" } & PaymentCheck)
  | { kind: "khata_balance"; customer: { customerId: string; name: string }; balance: number; daysOverdue: number; candidates: Omit<CustomerCandidate, "score">[] }
  | { kind: "khata_total"; totalDue: number; customersWithDues: number }
  | {
      kind: "sales";
      todaySales: number;
      changeVsSameWeekdayLastWeek: number | null;
      todayPaymentsCount: number;
      upi?: number;
      cash?: number;
      answer?: string;
      sources?: Array<{ type: string; title: string }>;
    }
  | {
      kind: "inventory_cash_sale";
      draft: { items: CashSaleDraftItem[]; amount: number };
      save: { method: "POST"; path: "/inventory/cash-sale"; body: { items: Array<{ itemId: string; qty: number }> } };
    }
  | {
      kind: "stock_query";
      items: Array<{ itemId: string; name: string; stock: number; unit: string; status: "ok" | "low" | "dead" }>;
    }
  | {
      kind: "stock_adjust_draft";
      item: { itemId: string; name: string; currentStock: number; targetStock: number; delta: number; unit: string };
      save: { method: "POST"; path: "/inventory/adjust"; body: { itemId: string; delta: number; reason: "correction" | "restock" } };
    }
  | { kind: "ask"; answer: string; sources: Array<{ type: string; title: string }> }
  | {
      kind: "reminder_draft";
      customer: { customerId: string; name: string };
      balance: number;
      daysOverdue: number;
      candidates: Omit<CustomerCandidate, "score">[];
    }
  | { kind: "navigate"; screen: NavigateTo }
  | { kind: "draft"; draft: DraftView }
  | { kind: "done"; data?: unknown }
  | { kind: "blocked"; reason: string }
  | { kind: "unknown" };
