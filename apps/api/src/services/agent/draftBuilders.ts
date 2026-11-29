/**
 * Builds persistent agent_drafts rows + DraftView previews (with outgoing WhatsApp lint checks)
 * for every mutating voice command. Nothing here executes writes; confirmDraft() executes them.
 */
import type { MerchantContext } from "../../lib/merchant";
import type { AppLanguage } from "../../lib/sarvam";
import type { CustomerCandidate } from "../customers";
import { previewReceiveStock, type InventoryItemView } from "../inventory";
import { draftMessage, fixedTemplate, LINK_PREVIEW, renderMessage, rupees } from "../messages";
import { lintOutgoingMessage, type LintKind, type LintResult } from "../messages/lint";
import { addDays } from "../restock/engine";
import { draftOrderTemplate, fixedOrderTemplate, renderOrder } from "../restock/supplierMessage";
import { istDate } from "../../lib/time";
import { formatPhoneGroups } from "./phones";
import { formatRupees, replies } from "./replies";
import { createAgentDraft, updatePendingDraft } from "./sessions";
import type { AgentActionResult, AgentResult, CashSaleDraftItem, DraftView } from "./types";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const stripCandidate = ({ score: _score, ...c }: CustomerCandidate) => c;

const UDHAAR_EXTRA_CONFIRM_THRESHOLD = 50_000;

async function upsertOrCreateDraft(
  merchantId: string,
  sessionId: string,
  existingDraftId: string | undefined,
  type: string,
  payload: Record<string, unknown>,
  preview: Record<string, unknown>,
) {
  if (existingDraftId) {
    const updated = await updatePendingDraft(merchantId, existingDraftId, { type, payload, preview });
    if (updated) return updated;
  }
  return createAgentDraft({ merchantId, sessionId, type, payload, preview });
}

function lintWithFixedFallback(
  kind: LintKind,
  initialText: string,
  fallbackText: string,
  params: Omit<Parameters<typeof lintOutgoingMessage>[0], "kind" | "text">,
): { message: string; lint: LintResult } {
  const first = lintOutgoingMessage({ ...params, kind, text: initialText });
  if (first.ok) return { message: initialText, lint: first };
  const second = lintOutgoingMessage({ ...params, kind, text: fallbackText });
  return { message: second.ok ? fallbackText : initialText, lint: second.ok ? second : first };
}

export async function buildKhataDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  language: AppLanguage;
  customer: CustomerCandidate;
  candidates: CustomerCandidate[];
  entryType: "credit" | "payment";
  amount: number;
  note: string;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const r = replies(opts.language);
  const newBalance = round2(opts.customer.balance + (opts.entryType === "credit" ? opts.amount : -opts.amount));
  const exceeds = opts.entryType === "payment" && newBalance < 0;
  const hugeUdhaar = opts.entryType === "credit" && opts.amount > UDHAAR_EXTRA_CONFIRM_THRESHOLD;

  const warnings: string[] = [];
  if (exceeds) {
    warnings.push(`${opts.customer.name} ka baaki sirf ${formatRupees(opts.customer.balance)} hai.`);
  }
  if (hugeUdhaar) {
    warnings.push(`Badi rakam (${formatRupees(opts.amount)} > ₹50,000) — dhyan se check karke confirm karein.`);
  }

  const payload = {
    customerId: opts.customer.customerId,
    customerName: opts.customer.name,
    type: opts.entryType,
    amount: opts.amount,
    note: opts.note.slice(0, 200),
    currentBalance: opts.customer.balance,
    newBalancePreview: newBalance,
  };
  const preview = {
    customer: stripCandidate(opts.customer),
    candidates: opts.candidates.map(stripCandidate),
    entryType: opts.entryType,
    amount: opts.amount,
    currentBalance: opts.customer.balance,
    newBalancePreview: newBalance,
    note: payload.note,
  };

  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "khata_entry", payload, preview);
  const draftView: DraftView = {
    id: draft.id,
    type: "khata_entry",
    title: opts.entryType === "credit" ? "Udhaar Entry" : "Payment Entry",
    preview,
    editableFields: [
      { key: "amount", label: "Amount (₹)", type: "number", value: opts.amount },
      { key: "entryType", label: "Type", type: "text", value: opts.entryType },
      { key: "note", label: "Note", type: "text", value: payload.note },
    ],
    warnings,
  };

  const reply = exceeds
    ? r.paymentExceeds({ name: opts.customer.name, amount: opts.amount, balance: opts.customer.balance })
    : r.khataConfirm({ name: opts.customer.name, amount: opts.amount, type: opts.entryType, newBalance });
  const replyText = hugeUdhaar ? `Savdhani: ${formatRupees(opts.amount)} badi rakam hai. ${reply.text}` : reply.text;

  const legacy: AgentResult = {
    kind: "khata_draft",
    customer: stripCandidate(opts.customer),
    candidates: opts.candidates.map(stripCandidate),
    entryType: opts.entryType,
    amount: opts.amount,
    currentBalance: opts.customer.balance,
    newBalancePreview: newBalance,
    warning: exceeds ? "PAYMENT_EXCEEDS_BALANCE" : null,
    save: {
      method: "POST",
      path: "/khata/entries",
      body: { customerId: opts.customer.customerId, type: opts.entryType, amount: opts.amount, note: payload.note, source: "voice" },
    },
  };

  return {
    action: {
      type: "khata_entry",
      status: exceeds ? "blocked" : "needs_confirmation",
      replyText,
      replySpeech: reply.speech,
      draft: draftView,
    },
    legacy,
    speech: reply.speech,
  };
}

export async function buildCashSaleDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  items: Array<{ item: InventoryItemView; qty: number }>;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const warnings: string[] = [];
  const lines: CashSaleDraftItem[] = [];
  for (const { item, qty } of opts.items) {
    if (item.sellPrice === null || item.sellPrice <= 0) {
      return {
        action: {
          type: "inventory_cash_sale",
          status: "blocked",
          replyText: `${item.name} ka selling price set nahi hai. Pehle inventory mein price daalein.`,
        },
        legacy: { kind: "blocked", reason: `${item.name} has no selling price` },
        speech: `${item.name} का बिक्री मूल्य सेट नहीं है।`,
      };
    }
    if (item.stock < qty) {
      return {
        action: {
          type: "inventory_cash_sale",
          status: "blocked",
          replyText: `${item.name} ka stock sirf ${item.stock} ${item.unit} hai, ${qty} ${item.unit} nahi nikal sakte.`,
        },
        legacy: { kind: "blocked", reason: `Insufficient stock for ${item.name}` },
        speech: `${item.name} का स्टॉक कम है, सिर्फ़ ${item.stock} बचा है।`,
      };
    }
    if (item.dailyAvg > 0 && qty > item.dailyAvg * 100) {
      warnings.push(`${item.name}: ${qty} ${item.unit} roz ki bikri (${item.dailyAvg}) ke 100× se zyada hai — confirm karein.`);
    }
    lines.push({
      itemId: item.id,
      name: item.name,
      qty: round2(qty),
      unit: item.unit,
      lineTotal: round2(qty * item.sellPrice),
    });
  }

  const amount = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
  const payload = { items: lines.map(({ itemId, qty }) => ({ itemId, qty })), amount, lines };
  const preview = { items: lines, amount };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "inventory_cash_sale", payload, preview);
  const summaryText = lines.map((l) => `${l.qty} ${l.unit} ${l.name}`).join(", ");
  const replyText = `${summaryText} = ${formatRupees(amount)} cash sale likhun?`;
  const speech = `कुल ${amount} रुपये की नकद बिक्री लिखूँ?`;

  return {
    action: {
      type: "inventory_cash_sale",
      status: "needs_confirmation",
      replyText,
      replySpeech: speech,
      draft: {
        id: draft.id,
        type: "inventory_cash_sale",
        title: "Cash Sale",
        preview,
        editableFields: [{ key: "items", label: "Items", type: "items", value: lines }],
        warnings,
      },
    },
    legacy: {
      kind: "inventory_cash_sale",
      draft: { items: lines, amount },
      save: { method: "POST", path: "/inventory/cash-sale", body: { items: lines.map(({ itemId, qty }) => ({ itemId, qty })) } },
    },
    speech,
  };
}

/** Selling-rate change ("Maggi ka rate 14 kar do"): draft only, saved after "haan". */
export async function buildPriceUpdateDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  item: InventoryItemView;
  newSellPrice: number;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const { item } = opts;
  const newSellPrice = round2(opts.newSellPrice);
  const oldSellPrice = item.sellPrice;
  const unit = item.unit;

  if (!(newSellPrice > 0)) {
    return {
      action: { type: "price_update", status: "needs_info", replyText: `${item.name} ka naya rate kitna rakhna hai?`, question: "Naya rate?" },
      legacy: { kind: "needs_input", missing: "amount" },
      speech: `${item.name} का नया रेट कितना रखना है?`,
    };
  }
  if (item.mrp !== null && item.mrp > 0 && newSellPrice > item.mrp) {
    return {
      action: {
        type: "price_update",
        status: "blocked",
        replyText: `${item.name} ka rate ${formatRupees(newSellPrice)} MRP (${formatRupees(item.mrp)}) se zyada nahi ho sakta.`,
      },
      legacy: { kind: "blocked", reason: "Selling price cannot exceed MRP" },
      speech: `${item.name} का रेट एमआरपी ${item.mrp} रुपये से ज़्यादा नहीं हो सकता।`,
    };
  }
  if (oldSellPrice !== null && Math.abs(oldSellPrice - newSellPrice) < 0.005) {
    return {
      action: { type: "price_update", status: "done", replyText: `${item.name} ka rate pehle se ${formatRupees(newSellPrice)}/${unit} hai.`, data: { item } },
      legacy: { kind: "done", data: { item } },
      speech: `${item.name} का रेट पहले से ${newSellPrice} रुपये है।`,
    };
  }

  const cost = item.avgCost ?? item.costPrice;
  const warnings: string[] = [];
  if (cost !== null && newSellPrice < cost) {
    warnings.push(`Naya rate cost (${formatRupees(cost)}) se kam hai — har ${unit} par nuksaan.`);
  }
  const marginPct = cost !== null && newSellPrice > 0 ? round2(((newSellPrice - cost) / newSellPrice) * 100) : null;

  const payload = {
    itemId: item.id,
    itemName: item.name,
    unit,
    oldSellPrice,
    newSellPrice,
    mrp: item.mrp,
    cost,
    marginPct,
  };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "price_update", payload, { ...payload });

  const oldText = oldSellPrice !== null ? `${formatRupees(oldSellPrice)} se ` : "";
  const replyText = `${item.name} ka rate ${oldText}${formatRupees(newSellPrice)}/${unit} karun?`;
  const speech = `${item.name} का रेट ${newSellPrice} रुपये करूँ?${oldSellPrice !== null ? ` अभी ${oldSellPrice} है।` : ""}`;

  return {
    action: {
      type: "price_update",
      status: "needs_confirmation",
      replyText,
      replySpeech: speech,
      draft: {
        id: draft.id,
        type: "price_update",
        title: "Rate Update",
        preview: { ...payload },
        editableFields: [{ key: "newSellPrice", label: `Selling Rate (₹/${unit})`, type: "number", value: newSellPrice }],
        warnings,
      },
    },
    legacy: { kind: "draft", draft: { id: draft.id, type: "price_update", preview: { ...payload }, editableFields: [], warnings } },
    speech,
  };
}

export async function buildStockAdjustDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  item: InventoryItemView;
  mode: "set" | "add" | "remove";
  qty: number;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const targetStock = opts.mode === "set"
    ? round2(opts.qty)
    : opts.mode === "add"
      ? round2(opts.item.stock + opts.qty)
      : round2(opts.item.stock - opts.qty);
  const delta = round2(targetStock - opts.item.stock);

  if (targetStock < 0) {
    return {
      action: {
        type: "stock_adjust",
        status: "blocked",
        replyText: `${opts.item.name} ka stock negative (${targetStock} ${opts.item.unit}) nahi ho sakta. Abhi ${opts.item.stock} ${opts.item.unit} hai.`,
      },
      legacy: { kind: "blocked", reason: "Stock cannot be negative" },
      speech: `${opts.item.name} का स्टॉक शून्य से कम नहीं हो सकता।`,
    };
  }
  if (delta === 0) {
    return {
      action: {
        type: "stock_adjust",
        status: "done",
        replyText: `${opts.item.name} ka stock pehle se ${opts.item.stock} ${opts.item.unit} hai.`,
      },
      legacy: { kind: "done" },
      speech: `${opts.item.name} का स्टॉक पहले से ${opts.item.stock} है।`,
    };
  }

  const reason = opts.mode === "add" ? "restock" : "correction";
  const payload = {
    itemId: opts.item.id,
    itemName: opts.item.name,
    mode: opts.mode,
    currentStock: opts.item.stock,
    targetStock,
    delta,
    unit: opts.item.unit,
    reason,
  };
  const preview = { ...payload };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "stock_adjust", payload, preview);

  const verb = opts.mode === "add"
    ? `${opts.qty} ${opts.item.unit} jod kar ${targetStock} ${opts.item.unit} karun`
    : opts.mode === "remove"
      ? `${opts.qty} ${opts.item.unit} kam karke ${targetStock} ${opts.item.unit} karun`
      : `${targetStock} ${opts.item.unit} karun`;
  const replyText = `${opts.item.name} ka stock ${verb}? (abhi ${opts.item.stock} hai)`;
  const speech = `${opts.item.name} का स्टॉक ${targetStock} करूँ? अभी ${opts.item.stock} है।`;

  return {
    action: {
      type: "stock_adjust",
      status: "needs_confirmation",
      replyText,
      replySpeech: speech,
      draft: {
        id: draft.id,
        type: "stock_adjust",
        title: "Stock Update",
        preview,
        editableFields: [{ key: "targetStock", label: `New Stock (${opts.item.unit})`, type: "number", value: targetStock }],
        warnings: [],
      },
    },
    legacy: {
      kind: "stock_adjust_draft",
      item: { itemId: opts.item.id, name: opts.item.name, currentStock: opts.item.stock, targetStock, delta, unit: opts.item.unit },
      save: { method: "POST", path: "/inventory/adjust", body: { itemId: opts.item.id, delta, reason } },
    },
    speech,
  };
}

export async function buildAddCustomerDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  name: string;
  dbPhone?: string | null;
  language: AppLanguage;
  whatsappConsent: boolean;
  chainedNext?: Record<string, unknown> | null;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const groupedPhone = opts.dbPhone ? formatPhoneGroups(opts.dbPhone) : null;
  const payload = {
    name: opts.name,
    phone: opts.dbPhone ?? null,
    groupedPhone,
    language: opts.language,
    whatsappConsent: opts.whatsappConsent,
    ...(opts.chainedNext ? { chainedNext: opts.chainedNext } : {}),
  };
  const preview = {
    name: opts.name,
    phone: opts.dbPhone ? `+${opts.dbPhone}` : null,
    groupedPhone,
    language: opts.language,
    whatsappConsent: opts.whatsappConsent,
  };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "add_customer", payload, preview);

  const phoneMsg = groupedPhone ? `, number ${groupedPhone}` : "";
  const consentMsg = opts.dbPhone ? (opts.whatsappConsent ? " (WhatsApp reminder ON)" : " (WhatsApp reminder OFF)") : "";
  const replyText = `Naya customer "${opts.name}"${phoneMsg}${consentMsg} jodu?`;
  const speech = `नया कस्टमर ${opts.name} जोड़ूँ?`;

  return {
    action: {
      type: "add_customer",
      status: "needs_confirmation",
      replyText,
      replySpeech: speech,
      draft: {
        id: draft.id,
        type: "add_customer",
        title: "New Customer",
        preview,
        editableFields: [
          { key: "name", label: "Name", type: "text", value: opts.name },
          { key: "phone", label: "Phone", type: "text", value: groupedPhone ?? "" },
          { key: "whatsappConsent", label: "WhatsApp reminders", type: "boolean", value: opts.whatsappConsent },
        ],
        warnings: [],
      },
    },
    legacy: {
      kind: "draft",
      draft: {
        id: draft.id,
        type: "add_customer",
        title: "New Customer",
        preview,
        editableFields: [
          { key: "name", label: "Name", type: "text", value: opts.name },
          { key: "phone", label: "Phone", type: "text", value: groupedPhone ?? "" },
          { key: "whatsappConsent", label: "WhatsApp reminders", type: "boolean", value: opts.whatsappConsent },
        ],
        warnings: [],
      },
    },
    speech,
  };
}

export async function buildAddVendorDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  name: string;
  dbPhone: string;
  leadDays: number;
  language: AppLanguage;
  linkedItems: Array<{ itemId: string; name: string }>;
  unresolvedItems: string[];
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const groupedPhone = formatPhoneGroups(opts.dbPhone);
  const warnings = opts.unresolvedItems.length
    ? [`Yeh items inventory mein nahi mile: ${opts.unresolvedItems.join(", ")}`]
    : [];

  const payload = {
    name: opts.name,
    phone: opts.dbPhone,
    groupedPhone,
    leadDays: opts.leadDays,
    language: opts.language,
    linkedItems: opts.linkedItems,
  };
  const preview = {
    name: opts.name,
    phone: `+${opts.dbPhone}`,
    groupedPhone,
    leadDays: opts.leadDays,
    linkedItems: opts.linkedItems,
  };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "add_vendor", payload, preview);
  const itemsLabel = opts.linkedItems.length ? `, items: ${opts.linkedItems.map((i) => i.name).join(", ")}` : "";
  const replyText = `Naya vendor "${opts.name}" (${groupedPhone}${itemsLabel}) jodu?`;
  const speech = `नया सप्लायर ${opts.name} जोड़ूँ?`;

  const draftView: DraftView = {
    id: draft.id,
    type: "add_vendor",
    title: "New Vendor",
    preview,
    editableFields: [
      { key: "name", label: "Vendor Name", type: "text", value: opts.name },
      { key: "phone", label: "Phone", type: "text", value: groupedPhone },
      { key: "leadDays", label: "Lead Days", type: "number", value: opts.leadDays },
    ],
    warnings,
  };

  return {
    action: { type: "add_vendor", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
    legacy: { kind: "draft", draft: draftView },
    speech,
  };
}

export async function buildUpdateContactDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  entity: "customer" | "vendor";
  entityId: string;
  name: string;
  oldPhone: string | null;
  newDbPhone: string;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const groupedPhone = formatPhoneGroups(opts.newDbPhone);
  const payload = {
    entity: opts.entity,
    entityId: opts.entityId,
    name: opts.name,
    previousPhone: opts.oldPhone,
    newPhone: opts.newDbPhone,
    groupedPhone,
  };
  const preview = {
    entity: opts.entity,
    name: opts.name,
    oldPhone: opts.oldPhone ? formatPhoneGroups(opts.oldPhone) : null,
    phone: `+${opts.newDbPhone}`,
    groupedPhone,
  };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "update_contact", payload, preview);
  const replyText = `${opts.name} ka phone number ${groupedPhone} karun?`;
  const speech = `${opts.name} का फ़ोन नंबर बदलूँ?`;
  const draftView: DraftView = {
    id: draft.id,
    type: "update_contact",
    title: "Update Contact",
    preview,
    editableFields: [{ key: "phone", label: "New Phone", type: "text", value: groupedPhone }],
    warnings: [],
  };
  return {
    action: { type: "update_contact", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
    legacy: { kind: "draft", draft: draftView },
    speech,
  };
}

export async function buildUdhaarReminderDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  customer: { customerId: string; name: string; phone: string | null; language?: string };
  candidates: CustomerCandidate[];
  balance: number;
  daysOverdue: number;
  customAmount?: number;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const sendAmount = opts.customAmount && opts.customAmount > 0 ? Math.min(opts.balance, opts.customAmount) : opts.balance;
  const custLang = (opts.customer.language === "mr" || opts.customer.language === "en" ? opts.customer.language : "hi") as "hi" | "mr" | "en";
  const facts = {
    kind: "udhaar_reminder" as const,
    customerName: opts.customer.name,
    shopName: opts.merchant.shopName,
    language: custLang,
  };
  const drafted = await draftMessage(facts, { amount: sendAmount, days: opts.daysOverdue, link: LINK_PREVIEW });
  const fixedText = renderMessage(fixedTemplate(facts), { amount: sendAmount, days: opts.daysOverdue, link: LINK_PREVIEW }, custLang);
  const { message, lint } = lintWithFixedFallback("udhaar_reminder", drafted.message, fixedText, {
    language: custLang,
    recipientName: opts.customer.name,
    recipientPhone: opts.customer.phone,
    shopName: opts.merchant.shopName,
    amount: sendAmount,
    days: opts.daysOverdue,
  });

  if (!lint.ok) {
    return {
      action: {
        type: "udhaar_reminder",
        status: "blocked",
        replyText: lint.errors.join(" "),
      },
      legacy: { kind: "blocked", reason: lint.errors.join(" ") },
      speech: `${opts.customer.name} को रिमाइंडर नहीं भेजा जा सकता।`,
    };
  }

  const warnings: string[] = [];
  if (lint.note) warnings.push(lint.note);

  const payload = {
    customerId: opts.customer.customerId,
    customerName: opts.customer.name,
    recipientPhone: opts.customer.phone,
    amount: sendAmount,
    customAmount: opts.customAmount ?? null,
    daysOverdue: opts.daysOverdue,
    message,
    template: message === drafted.message ? drafted.template : fixedTemplate(facts),
    template_language: custLang,
    values: { amount: sendAmount, days: opts.daysOverdue },
  };
  const preview = {
    customerName: opts.customer.name,
    recipientPhone: opts.customer.phone ? formatPhoneGroups(opts.customer.phone) : null,
    amount: sendAmount,
    daysOverdue: opts.daysOverdue,
    message,
    checked: true,
    allowlisted: lint.allowlisted,
  };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "udhaar_reminder", payload, preview);

  const replyText = `${opts.customer.name} ko ${rupees(sendAmount)} ka WhatsApp reminder bhejun?`;
  const speech = `${opts.customer.name} को ${sendAmount} रुपये का रिमाइंडर भेजूँ?`;
  const draftView: DraftView = {
    id: draft.id,
    type: "udhaar_reminder",
    title: "Udhaar Reminder",
    preview,
    editableFields: [
      { key: "amount", label: "Amount (₹)", type: "number", value: sendAmount },
      { key: "message", label: "WhatsApp Message", type: "text", value: message },
    ],
    warnings,
    lint,
  };

  return {
    action: { type: "udhaar_reminder", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
    legacy: {
      kind: "reminder_draft",
      customer: { customerId: opts.customer.customerId, name: opts.customer.name },
      balance: sendAmount,
      daysOverdue: opts.daysOverdue,
      candidates: opts.candidates.map(stripCandidate),
    },
    speech,
  };
}

export async function buildPaymentFollowupDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  customerId: string | null;
  customerName: string;
  phone: string | null;
  language: string;
  amount: number;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const custLang = (opts.language === "mr" || opts.language === "en" ? opts.language : "hi") as "hi" | "mr" | "en";
  const facts = {
    kind: "payment_followup" as const,
    customerName: opts.customerName,
    shopName: opts.merchant.shopName,
    language: custLang,
  };
  const drafted = await draftMessage(facts, { amount: opts.amount, link: LINK_PREVIEW });
  const fixedText = renderMessage(fixedTemplate(facts), { amount: opts.amount, link: LINK_PREVIEW }, custLang);
  const { message, lint } = lintWithFixedFallback("payment_followup", drafted.message, fixedText, {
    language: custLang,
    recipientName: opts.customerName,
    recipientPhone: opts.phone,
    shopName: opts.merchant.shopName,
    amount: opts.amount,
  });

  if (!lint.ok) {
    return {
      action: { type: "payment_followup", status: "blocked", replyText: lint.errors.join(" ") },
      legacy: { kind: "blocked", reason: lint.errors.join(" ") },
      speech: `${opts.customerName} को पेमेंट रिमाइंडर नहीं भेजा जा सकता।`,
    };
  }

  const warnings: string[] = [];
  if (lint.note) warnings.push(lint.note);

  const payload = {
    customerId: opts.customerId,
    customerName: opts.customerName,
    recipientPhone: opts.phone,
    amount: opts.amount,
    language: custLang,
    message,
    template: message === drafted.message ? drafted.template : fixedTemplate(facts),
    template_language: custLang,
    values: { amount: opts.amount },
  };
  const preview = {
    customerName: opts.customerName,
    recipientPhone: opts.phone ? formatPhoneGroups(opts.phone) : null,
    amount: opts.amount,
    message,
    checked: true,
    allowlisted: lint.allowlisted,
  };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "payment_followup", payload, preview);
  const replyText = `${opts.customerName} ko ${rupees(opts.amount)} ka payment reminder bhejun?`;
  const speech = `${opts.customerName} को ${opts.amount} रुपये का पेमेंट रिमाइंडर भेजूँ?`;
  const draftView: DraftView = {
    id: draft.id,
    type: "payment_followup",
    title: "Payment Reminder",
    preview,
    editableFields: [
      { key: "amount", label: "Amount (₹)", type: "number", value: opts.amount },
      { key: "message", label: "WhatsApp Message", type: "text", value: message },
    ],
    warnings,
    lint,
  };

  return {
    action: { type: "payment_followup", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
    legacy: { kind: "draft", draft: draftView },
    speech,
  };
}

export async function buildVendorOrderDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  orders: Array<{
    vendorId: string;
    vendorName: string;
    vendorPhone: string | null;
    leadDays: number;
    items: Array<{ itemId: string; name: string; qty: number; unit: string; packSize: number; unitCost: number }>;
  }>;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const today = istDate();
  const warnings: string[] = [];
  const builtOrders: Array<{
    vendorId: string;
    vendorName: string;
    vendorPhone: string;
    deliverBy: string;
    total: number;
    message: string;
    items: Array<{ itemId: string; name: string; qty: number; unit: string; packSize: number; unitCost: number; cost: number }>;
  }> = [];

  for (const ord of opts.orders) {
    const deliverBy = addDays(today, ord.leadDays);
    const lines = ord.items.map((it) => {
      const pack = it.packSize > 0 ? it.packSize : 1;
      const roundedQty = Math.ceil(it.qty / pack - 1e-9) * pack;
      return { ...it, qty: roundedQty, cost: round2(roundedQty * it.unitCost) };
    });
    const total = round2(lines.reduce((s, l) => s + l.cost, 0));
    const drafted = await draftOrderTemplate({ shopName: opts.merchant.shopName, supplierName: ord.vendorName });
    const rawMsg = renderOrder(drafted.template, lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit })), deliverBy, total);
    const fixedMsg = renderOrder(
      fixedOrderTemplate({ shopName: opts.merchant.shopName, supplierName: ord.vendorName }),
      lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit })),
      deliverBy,
      total,
    );
    const { message, lint } = lintWithFixedFallback("restock_order", rawMsg, fixedMsg, {
      language: "hi",
      recipientName: ord.vendorName,
      recipientPhone: ord.vendorPhone,
      shopName: opts.merchant.shopName,
      deliverBy,
      total,
      items: lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit })),
    });
    if (!lint.ok) {
      return {
        action: { type: "vendor_order", status: "blocked", replyText: lint.errors.join(" ") },
        legacy: { kind: "blocked", reason: lint.errors.join(" ") },
        speech: `${ord.vendorName} को ऑर्डर नहीं भेजा जा सकता।`,
      };
    }
    if (lint.note) warnings.push(`${ord.vendorName}: ${lint.note}`);
    builtOrders.push({
      vendorId: ord.vendorId,
      vendorName: ord.vendorName,
      vendorPhone: ord.vendorPhone!,
      deliverBy,
      total,
      message,
      items: lines,
    });
  }

  const primary = builtOrders[0]!;
  const allItems = builtOrders.flatMap((o) => o.items);
  const grandTotal = round2(builtOrders.reduce((s, o) => s + o.total, 0));
  const payload = { orders: builtOrders };
  const preview = {
    vendorName: builtOrders.map((o) => o.vendorName).join(", "),
    recipientPhone: formatPhoneGroups(primary.vendorPhone),
    items: allItems,
    total: grandTotal,
    deliverBy: primary.deliverBy,
    message: builtOrders.map((o) => o.message).join("\n\n---\n\n"),
    orders: builtOrders.map((o) => ({
      vendorName: o.vendorName,
      recipientPhone: formatPhoneGroups(o.vendorPhone),
      items: o.items,
      total: o.total,
      message: o.message,
    })),
    checked: true,
    allowlisted: warnings.length === 0,
  };

  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "vendor_order", payload, preview);
  const itemsSummary = allItems.map((i) => `${i.qty} ${i.unit} ${i.name}`).join(", ");
  const replyText = `${preview.vendorName} ko ${itemsSummary} ka WhatsApp order bhejun?`;
  const speech = `${primary.vendorName} को ऑर्डर भेजें?`;

  const draftView: DraftView = {
    id: draft.id,
    type: "vendor_order",
    title: "Vendor Order",
    preview,
    editableFields: [
      { key: "items", label: "Items", type: "items", value: allItems },
      { key: "message", label: "WhatsApp Message", type: "text", value: preview.message },
    ],
    warnings,
    lint: { ok: true, allowlisted: warnings.length === 0, ...(warnings[0] ? { note: warnings[0] } : {}) },
  };

  return {
    action: { type: "vendor_order", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
    legacy: { kind: "draft", draft: draftView },
    speech,
  };
}

export async function buildStockReceiveDraftAction(opts: {
  merchant: MerchantContext;
  sessionId: string;
  item: InventoryItemView;
  qty: number;
  unitCost: number;
  vendorId?: string | null;
  vendorName?: string | null;
  newSellPrice?: number | null;
  keepSellPrice?: boolean;
  existingDraftId?: string;
}): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const prev = await previewReceiveStock(opts.merchant.id, {
    itemId: opts.item.id,
    qty: opts.qty,
    unitCost: opts.unitCost,
    vendorId: opts.vendorId ?? opts.item.vendorId ?? null,
  });
  const p = prev.pricing;

  if (opts.newSellPrice !== undefined && opts.newSellPrice !== null && p.mrp !== null && p.mrp > 0 && opts.newSellPrice > p.mrp) {
    return {
      action: {
        type: "stock_receive",
        status: "blocked",
        replyText: `${opts.item.name} ka selling rate ${formatRupees(opts.newSellPrice)} MRP (${formatRupees(p.mrp)}) se zyada nahi ho sakta.`,
      },
      legacy: { kind: "blocked", reason: "Selling price cannot exceed MRP" },
      speech: `${opts.item.name} का बिक्री रेट एमआरपी ${p.mrp} रुपये से ज्यादा नहीं हो सकता।`,
    };
  }

  const applySuggestedPrice = opts.keepSellPrice
    ? false
    : opts.newSellPrice !== undefined && opts.newSellPrice !== null
      ? true
      : Boolean(p.suggestedSellPrice !== null && p.oldSellPrice !== null && Math.abs(p.suggestedSellPrice - p.oldSellPrice) >= 0.01 && p.flags.marginDrop);

  const selectedSellPrice = opts.newSellPrice !== undefined && opts.newSellPrice !== null
    ? round2(opts.newSellPrice)
    : p.suggestedSellPrice ?? p.oldSellPrice;

  const warnings: string[] = [];
  if (p.flags.bigJump) {
    const sign = p.changePct > 0 ? "+" : "";
    warnings.push(`Rate mein ${sign}${p.changePct}% ka bada badlav (${formatRupees(p.oldCost)} → ${formatRupees(p.newCost)}). Kahin typo to nahi?`);
  }
  if (p.flags.marginDrop && p.oldSellPrice !== null) {
    warnings.push(`Purane rate ${formatRupees(p.oldSellPrice)} par margin ${p.oldMarginPct}% se ghat kar ${p.newMarginPct}% ho jayega.`);
  }
  if (p.capped && p.mrp !== null) {
    warnings.push(`Suggested rate MRP (${formatRupees(p.mrp)}) par cap kiya gaya.`);
  }

  const newStock = round2(opts.item.stock + prev.qty);
  const vendorId = opts.vendorId ?? opts.item.vendorId ?? null;
  const vendorName = opts.vendorName ?? opts.item.vendorName ?? null;

  const payload: Record<string, unknown> = {
    itemId: opts.item.id,
    itemName: opts.item.name,
    unit: opts.item.unit,
    qty: prev.qty,
    unitCost: prev.unitCost,
    totalCost: prev.totalCost,
    vendorId,
    vendorName,
    currentStock: opts.item.stock,
    newStock,
    oldCost: p.oldCost,
    newCost: p.newCost,
    changePct: p.changePct,
    oldAvgCost: p.oldAvgCost,
    newAvgCost: p.newAvgCost,
    oldSellPrice: p.oldSellPrice,
    oldMarginPct: p.oldMarginPct,
    newMarginPct: p.newMarginPct,
    suggestedSellPrice: p.suggestedSellPrice,
    suggestedMarginPct: p.suggestedMarginPct,
    capped: p.capped,
    mrp: p.mrp,
    flags: p.flags,
    pricing: p,
    applySuggestedPrice,
    newSellPrice: selectedSellPrice,
  };
  const preview = { ...payload };
  const draft = await upsertOrCreateDraft(opts.merchant.id, opts.sessionId, opts.existingDraftId, "stock_receive", payload, preview);

  const sign = p.changePct > 0 ? "+" : "";
  const pctStr = p.changePct !== 0 ? ` (${sign}${p.changePct}% ${formatRupees(p.oldCost)}→${formatRupees(p.newCost)})` : "";
  const sellStr = p.suggestedSellPrice !== null && applySuggestedPrice
    ? ` Suggested selling rate ${formatRupees(selectedSellPrice ?? p.suggestedSellPrice)}.`
    : p.suggestedSellPrice !== null && p.flags.priceDown
      ? ` Optional suggested selling rate ${formatRupees(p.suggestedSellPrice)}.`
      : "";
  const replyText = `${prev.qty} ${opts.item.unit} ${opts.item.name} @ ${formatRupees(p.newCost)}/${opts.item.unit}${pctStr}. Avg cost ${formatRupees(p.newAvgCost)} (margin ${p.oldMarginPct}% → ${p.newMarginPct}%).${sellStr} Confirm karein?`;
  const speech = p.flags.bigJump
    ? `${opts.item.name} का भाव ${sign}${p.changePct}% बदला है, ${p.newCost} रुपये सही है?`
    : `${prev.qty} ${opts.item.unit} ${opts.item.name}, ${p.newCost} रुपये के भाव से जोड़ूँ? नया औसत लागत ${p.newAvgCost} रुपये।`;

  const draftView: DraftView = {
    id: draft.id,
    type: "stock_receive",
    title: "Maal Aaya / Stock Received",
    preview,
    editableFields: [
      { key: "qty", label: `Quantity (${opts.item.unit})`, type: "number", value: prev.qty },
      { key: "unitCost", label: `Purchase Rate (₹/${opts.item.unit})`, type: "number", value: p.newCost },
      ...(p.oldSellPrice !== null ? [
        { key: "applySuggestedPrice", label: "Selling rate badlo", type: "boolean" as const, value: applySuggestedPrice },
        { key: "newSellPrice", label: `Selling Rate (₹/${opts.item.unit})`, type: "number" as const, value: selectedSellPrice ?? p.oldSellPrice },
      ] : []),
    ],
    warnings,
  };

  return {
    action: { type: "stock_receive", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
    legacy: { kind: "draft", draft: draftView },
    speech,
  };
}
