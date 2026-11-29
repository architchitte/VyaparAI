/**
 * Multi-action voice agent router.
 * Safety rule: read-only actions return status "done" immediately; ANY mutating or messaging
 * action creates a persistent agent_draft (status "needs_confirmation") that executes ONLY
 * via confirmDraft() (or voice "haan").
 */
import { getDb } from "../../lib/db";
import type { MerchantContext } from "../../lib/merchant";
import type { AppLanguage } from "../../lib/sarvam";
import { istDate, startOfToday } from "../../lib/time";
import { askShopAssistant } from "../assistant";
import { briefingForVoice } from "../briefing";
import { createCustomer, type CustomerCandidate } from "../customers";
import { getHomeSummary, getSalesSnapshot } from "../home";
import { getInventory, type InventoryItemView } from "../inventory";
import { getCustomerDue, getKhataOverview } from "../khata";
import { toLatinKey } from "../names";
import { checkPayment } from "../payments";
import { festivalSpeechName, loadRestock, shortItemName } from "../restock";
import { listVendors, type VendorView } from "../vendors";
import { classifyConfirmReject } from "./confirmConfig";
import {
  buildAddCustomerDraftAction,
  buildAddVendorDraftAction,
  buildCashSaleDraftAction,
  buildKhataDraftAction,
  buildPaymentFollowupDraftAction,
  buildPriceUpdateDraftAction,
  buildStockAdjustDraftAction,
  buildStockReceiveDraftAction,
  buildUdhaarReminderDraftAction,
  buildUpdateContactDraftAction,
  buildVendorOrderDraftAction,
} from "./draftBuilders";
import { fillFromFocus, inferFollowUp, priceItemName } from "./context";
import { cancelDraft, confirmDraft, undoLastAction } from "./draftExec";
import { extractStockItemName, parseItemQuantitySegments } from "./inventoryParse";
import { parseAmount } from "./numbers";
import { formatPhoneGroups, parsePhoneNumber } from "./phones";
import {
  handleProposalApproveVoice,
  handleProposalEditVoice,
  handleProposalListVoiceFallback,
  handleProposalRejectVoice,
} from "./proposalVoiceHelper";
import { formatRupees, replies, type RestockFacts } from "./replies";
import {
  checkCustomerDuplicate,
  checkVendorDuplicate,
  resolveCustomer,
  resolveItem,
  resolveItemUnit,
  resolveVendor,
} from "./resolve";
import {
  createAgentDraft,
  getPendingDraft,
  updateSession,
  type AgentDraftRecord,
  type AgentSessionRecord,
} from "./sessions";
import type {
  AgentActionResult,
  AgentResult,
  MultiCommandPlan,
  NavigateTo,
  ParsedAction,
  VoiceRequestContext,
} from "./types";

const PAYMENT_WINDOW_MINUTES = 10;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const stripCand = ({ score: _score, ...c }: CustomerCandidate) => c;

const NAV_MAP: Record<string, NavigateTo> = {
  home: "home",
  khata: "khata",
  suggestions: "suggestions",
  sujhav: "suggestions",
  inventory: "inventory",
  stock: "inventory",
  vendors: "vendors",
  vendor: "vendors",
  suppliers: "vendors",
  restock: "restock",
  regulars: "regulars",
  briefing: "briefing",
  loan: "loan",
  dashboard: "dashboard",
  profile: "profile",
  audit: "audit",
  "payment-check": "payment-check",
};

function spokenExcerpt(text: string): string {
  const clean = text.replace(/₹/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= 88) return clean;
  const first = clean.split(/(?<=[।!?.])\s+/)[0] ?? clean;
  if (first.length <= 88) return first;
  return clean.slice(0, 88).replace(/\s+\S*$/, "");
}

function outcome(action: AgentActionResult, legacy: AgentResult, speech?: string, navigateTo?: NavigateTo) {
  return {
    action,
    legacy,
    speech: speech ?? action.replySpeech ?? spokenExcerpt(action.replyText),
    ...(navigateTo ? { navigateTo } : action.navigateTo ? { navigateTo: action.navigateTo as NavigateTo } : {}),
  };
}

// ---------- Pending Question (Multi-Turn Slot Filling) ----------

async function handlePendingQuestion(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  transcript: string,
  language: AppLanguage,
): Promise<ReturnType<typeof outcome> | null> {
  const q = session.lastQuestion as Record<string, unknown> | null;
  if (!q || typeof q.kind !== "string") return null;

  const yn = classifyConfirmReject(transcript);
  const trimmed = transcript.trim();
  const latin = toLatinKey(trimmed);

  if (q.kind === "offer_create_customer") {
    const spokenName = String(q.spokenName ?? "Customer");
    const chainedNext = (q.chainedNext as Record<string, unknown> | undefined) ?? undefined;
    if (yn === "confirm" || trimmed === "create_customer" || /\b(naya customer|banao|create)\b/i.test(trimmed)) {
      await updateSession(merchant.id, session.id, {
        lastQuestion: { kind: "add_customer_phone", name: spokenName, language, chainedNext },
      });
      const question = `${spokenName} ka phone number kya hai? (optional — 'skip' boliye)`;
      return outcome(
        {
          type: "add_customer",
          status: "needs_info",
          replyText: question,
          question,
          chips: [{ label: "Skip (bina number)", value: "skip_phone" }],
        },
        { kind: "needs_input", missing: "phone", customerName: spokenName },
        `${spokenName} का फ़ोन नंबर क्या है?`,
      );
    }
    if (yn === "cancel" || trimmed === "retry_name") {
      await updateSession(merchant.id, session.id, { lastQuestion: null, chainedNext: null });
      return outcome(
        { type: "khata_entry", status: "needs_info", replyText: "Theek hai, sahi naam boliye.", question: "Naam dobara boliye." },
        { kind: "needs_input", missing: "customer" },
        "ठीक है, सही नाम बोलिए।",
      );
    }
    return null;
  }

  if (q.kind === "add_customer_phone") {
    const name = String(q.name ?? "Customer");
    const chainedNext = (q.chainedNext as Record<string, unknown> | undefined) ?? undefined;
    const isSkip = trimmed === "skip_phone" || /\b(skip|bina number|nahi hai|no phone|baad mein|chhodo)\b/i.test(trimmed) || yn === "cancel";
    if (isSkip) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      if (chainedNext?.type === "khata_entry" && Number(chainedNext.amount) > 0) {
        const created = await createCustomer(merchant.id, { name, language, optedIn: false });
        const cand = { customerId: created.id, name: created.name, initials: created.initials, phone: null, balance: 0, score: 0 };
        const built = await buildKhataDraftAction({
          merchant, sessionId: session.id, language, customer: cand, candidates: [cand],
          entryType: (chainedNext.entryType as "credit" | "payment") ?? "credit",
          amount: Number(chainedNext.amount),
          note: String(chainedNext.note ?? `${created.name} ka ${chainedNext.amount} udhaar`),
        });
        return outcome(built.action, built.legacy, built.speech);
      }
      const built = await buildAddCustomerDraftAction({ merchant, sessionId: session.id, name, language, whatsappConsent: false });
      return outcome(built.action, built.legacy, built.speech);
    }

    const phone = parsePhoneNumber(transcript);
    if (!phone.found) return null;
    if (!phone.valid) {
      return outcome(
        {
          type: "add_customer",
          status: "needs_info",
          replyText: phone.reason,
          question: phone.reason,
          chips: [{ label: "Skip (bina number)", value: "skip_phone" }],
        },
        { kind: "needs_input", missing: "phone", customerName: name },
        "सही 10 अंकों का मोबाइल नंबर बोलिए।",
      );
    }

    const dup = await checkCustomerDuplicate(merchant.id, name, phone.dbPhone);
    if (dup.duplicate && dup.existing) {
      await updateSession(merchant.id, session.id, {
        lastQuestion: {
          kind: "add_customer_duplicate",
          name,
          dbPhone: phone.dbPhone,
          language,
          existingId: dup.existing.id,
          existingName: dup.existing.name,
          chainedNext,
        },
      });
      const question = `${dup.reason} Naya hi banana hai ya purana customer "${dup.existing.name}" use karein?`;
      return outcome(
        {
          type: "add_customer",
          status: "needs_info",
          replyText: question,
          question,
          chips: [
            { label: "Naya hi banao", value: "force_new" },
            { label: "Purana wala hai", value: `use_existing:${dup.existing.id}` },
          ],
        },
        { kind: "needs_input", missing: "customer", customerName: dup.existing.name },
        "यह नंबर या नाम पहले से मौजूद है।",
      );
    }

    // Chained khata flow ("Rahul ka 200 udhaar likho" -> "haan" -> phone -> customer created -> khata draft)
    if (chainedNext?.type === "khata_entry" && Number(chainedNext.amount) > 0) {
      await updateSession(merchant.id, session.id, { lastQuestion: null, chainedNext: null });
      const created = await createCustomer(merchant.id, { name, phone: phone.dbPhone, language, optedIn: false });
      await updateSession(merchant.id, session.id, {
        lastExecuted: { kind: "add_customer", refId: created.id, label: `Customer ${created.name}`, at: new Date().toISOString() },
      });
      const cand = { customerId: created.id, name: created.name, initials: created.initials, phone: created.phone, balance: 0, score: 0 };
      const built = await buildKhataDraftAction({
        merchant,
        sessionId: session.id,
        language,
        customer: cand,
        candidates: [cand],
        entryType: (chainedNext.entryType as "credit" | "payment") ?? "credit",
        amount: Number(chainedNext.amount),
        note: String(chainedNext.note ?? `${created.name} ka ${chainedNext.amount} udhaar`),
      });
      built.action.replyText = `Customer "${created.name}" (${formatPhoneGroups(phone.dbPhone)}) ban gaya. ${built.action.replyText}`;
      return outcome(built.action, built.legacy, `${created.name} जोड़ दिया। ${built.speech}`);
    }

    await updateSession(merchant.id, session.id, {
      lastQuestion: { kind: "add_customer_consent", name, dbPhone: phone.dbPhone, language },
    });
    const consentQ = "WhatsApp pe reminder bhej sakte hain?";
    return outcome(
      {
        type: "add_customer",
        status: "needs_info",
        replyText: `${name} (${phone.grouped}) — ${consentQ}`,
        question: consentQ,
        chips: [
          { label: "Haan, bhej sakte hain", value: "consent_yes" },
          { label: "Nahi", value: "consent_no" },
        ],
      },
      { kind: "needs_input", missing: "consent", customerName: name },
      "व्हाट्सऐप पर रिमाइंडर भेज सकते हैं?",
    );
  }

  if (q.kind === "add_customer_consent") {
    const isYes = trimmed === "consent_yes" || yn === "confirm";
    const isNo = trimmed === "consent_no" || yn === "cancel";
    if (!isYes && !isNo) return null;
    await updateSession(merchant.id, session.id, { lastQuestion: null });
    const built = await buildAddCustomerDraftAction({
      merchant,
      sessionId: session.id,
      name: String(q.name ?? "Customer"),
      dbPhone: typeof q.dbPhone === "string" ? q.dbPhone : null,
      language: (q.language as AppLanguage) ?? language,
      whatsappConsent: isYes,
      chainedNext: (q.chainedNext as Record<string, unknown> | undefined) ?? null,
    });
    return outcome(built.action, built.legacy, built.speech);
  }

  if (q.kind === "add_customer_duplicate") {
    const useExisting = trimmed.startsWith("use_existing:") || /\b(purana|existing)\b/i.test(trimmed);
    const forceNew = trimmed === "force_new" || /\b(naya hi|new)\b/i.test(trimmed) || yn === "confirm";
    if (!useExisting && !forceNew) return null;
    const chainedNext = (q.chainedNext as Record<string, unknown> | undefined) ?? undefined;
    await updateSession(merchant.id, session.id, { lastQuestion: null });

    if (useExisting) {
      const existingId = String(q.existingId);
      const existingName = String(q.existingName);
      if (chainedNext?.type === "khata_entry" && Number(chainedNext.amount) > 0) {
        const res = await resolveCustomer(merchant.id, existingName);
        const cust = res.candidates.find((c) => c.customerId === existingId) ?? res.candidates[0];
        if (cust) {
          const built = await buildKhataDraftAction({
            merchant,
            sessionId: session.id,
            language,
            customer: cust,
            candidates: res.candidates,
            entryType: (chainedNext.entryType as "credit" | "payment") ?? "credit",
            amount: Number(chainedNext.amount),
            note: String(chainedNext.note ?? `${cust.name} ka ${chainedNext.amount} udhaar`),
          });
          return outcome(built.action, built.legacy, built.speech);
        }
      }
      return outcome(
        { type: "add_customer", status: "done", replyText: `Theek hai, purane customer "${existingName}" ko select kar liya.`, data: { customerId: existingId, name: existingName } },
        { kind: "done", data: { customerId: existingId } },
        `ठीक है, ${existingName} चुन लिया।`,
      );
    }

    const built = await buildAddCustomerDraftAction({
      merchant,
      sessionId: session.id,
      name: String(q.name ?? "Customer"),
      dbPhone: typeof q.dbPhone === "string" ? q.dbPhone : null,
      language: (q.language as AppLanguage) ?? language,
      whatsappConsent: Boolean(q.whatsappConsent),
      chainedNext,
    });
    return outcome(built.action, built.legacy, built.speech);
  }

  if (q.kind === "add_vendor_phone") {
    const phone = parsePhoneNumber(transcript);
    if (!phone.found) return null;
    if (!phone.valid) {
      return outcome(
        { type: "add_vendor", status: "needs_info", replyText: phone.reason, question: phone.reason },
        { kind: "needs_input", missing: "phone" },
        "सही 10 अंकों का फ़ोन नंबर बोलिए।",
      );
    }
    return runAddVendor(
      merchant,
      session,
      {
        type: "add_vendor",
        name: String(q.name),
        phone: phone.digits10,
        suppliesItems: Array.isArray(q.suppliesItems) ? (q.suppliesItems as string[]) : undefined,
        leadDays: typeof q.leadDays === "number" ? q.leadDays : undefined,
        confidence: 0.95,
      },
      language,
      Boolean(q.forceNew),
    );
  }

  if (q.kind === "add_vendor_duplicate") {
    const useExisting = trimmed.startsWith("use_existing:") || /\b(purana|existing)\b/i.test(trimmed);
    const forceNew = trimmed === "force_new" || /\b(naya hi|new)\b/i.test(trimmed) || yn === "confirm";
    if (!useExisting && !forceNew) return null;
    await updateSession(merchant.id, session.id, { lastQuestion: null });

    if (useExisting) {
      const existingName = String(q.existingName);
      return outcome(
        {
          type: "add_vendor",
          status: "done",
          replyText: `Theek hai, purane vendor "${existingName}" se jod diya.`,
          data: { vendorId: q.existingId, name: existingName },
        },
        { kind: "done", data: { vendorId: q.existingId } },
        `ठीक है, ${existingName} चुन लिया।`,
      );
    }

    return runAddVendor(
      merchant,
      session,
      {
        type: "add_vendor",
        name: String(q.name),
        phone: typeof q.dbPhone === "string" ? q.dbPhone : undefined,
        suppliesItems: Array.isArray(q.suppliesItems) ? (q.suppliesItems as string[]) : undefined,
        leadDays: typeof q.leadDays === "number" ? q.leadDays : undefined,
        confidence: 0.95,
      },
      language,
      true,
    );
  }

  if (q.kind === "disambiguate_customer" && q.action) {
    const candidates = (q.candidates as Array<{ customerId: string; name: string }>) ?? [];
    const chosenId = trimmed.startsWith("select_customer:") ? trimmed.slice("select_customer:".length) : null;
    const match = chosenId
      ? candidates.find((c) => c.customerId === chosenId)
      : candidates.find((c) => c.name.toLowerCase().includes(trimmed.toLowerCase()));
    if (!match) return null;
    await updateSession(merchant.id, session.id, { lastQuestion: null });
    const act = { ...(q.action as ParsedAction), customerName: match.name };
    return dispatchSingleAction(merchant, session, act, transcript, language);
  }

  if (q.kind === "disambiguate_item" && q.action) {
    const candidates = (q.candidates as Array<{ id: string; name: string }>) ?? [];
    const chosenId = trimmed.startsWith("select_item:") ? trimmed.slice("select_item:".length) : null;
    const match = chosenId
      ? candidates.find((c) => c.id === chosenId)
      : candidates.find((c) => c.name.toLowerCase().includes(trimmed.toLowerCase()));
    if (!match) return null;
    await updateSession(merchant.id, session.id, { lastQuestion: null });
    const act = { ...(q.action as ParsedAction), itemName: match.name };
    return dispatchSingleAction(merchant, session, act, transcript, language);
  }

  if (q.kind === "proposal_disambiguate") {
    const mode = q.mode === "reject" ? "reject" : "approve";
    if (trimmed.startsWith("reject:")) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      return handleProposalRejectVoice(merchant, session, trimmed.slice("reject:".length));
    }
    if (/^[123]$/.test(trimmed) || /\b(pehla|pahla|doosra|dusra|teesra|tisra|first|second|third)\b/i.test(trimmed)) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      return mode === "reject"
        ? handleProposalRejectVoice(merchant, session, trimmed)
        : handleProposalApproveVoice(merchant, session, trimmed);
    }
    return null;
  }

  if (q.kind === "stock_receive_price") {
    const qty = Number(q.qty);
    const defaultCost = q.defaultCost !== null && q.defaultCost !== undefined ? Number(q.defaultCost) : null;
    const itemId = String(q.itemId ?? "");
    const inv = await getInventory(merchant.id);
    const item = inv.items.find((i) => i.id === itemId);
    if (!item || !(qty > 0)) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      return null;
    }
    const vendorId = typeof q.vendorId === "string" && q.vendorId ? q.vendorId : null;
    const vendorName = typeof q.vendorName === "string" && q.vendorName ? q.vendorName : null;

    if (trimmed === "ask_new_cost" || (/\b(naya|nava|alag|badla|change|different|nahi)\b/i.test(latin) && parseAmount(transcript) === undefined)) {
      return outcome(
        {
          type: "stock_receive",
          status: "needs_info",
          replyText: `${item.name} kis naye rate (${item.unit}) par aaya hai?`,
          question: "Naya purchase rate?",
        },
        { kind: "needs_input", missing: "amount" },
        `${item.name} किस नये भाव से आया है?`,
      );
    }

    if ((trimmed === "same_cost" || yn === "confirm" || /\b(vahi|wahi|same|purana|purane)\b/i.test(latin)) && defaultCost !== null) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      const built = await buildStockReceiveDraftAction({
        merchant, sessionId: session.id, item, qty, unitCost: defaultCost, vendorId, vendorName,
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    const num = parseAmount(transcript);
    if (num !== undefined && num >= 0) {
      const isTotal = /\b(ka|ki|cha|chi|mein|me|total|kul|bill|bil)\b/i.test(latin)
        && !/\b(kilo|kg|litre|liter|packet|pack|piece|pcs|per|prati|vale|wale|rate|bhav)\b/i.test(latin);
      const unitCost = isTotal ? round2(num / qty) : num;
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      const built = await buildStockReceiveDraftAction({
        merchant, sessionId: session.id, item, qty, unitCost, vendorId, vendorName,
      });
      return outcome(built.action, built.legacy, built.speech);
    }
    return null;
  }

  if (q.kind === "missing_slot" && q.action) {
    const base = { ...(q.action as ParsedAction) };
    if (q.missing === "amount") {
      const amt = parseAmount(transcript);
      if (amt !== undefined) {
        await updateSession(merchant.id, session.id, { lastQuestion: null });
        if (base.type === "stock_adjust" || base.type === "stock_receive") base.qty = amt;
        else if (base.type === "price_update" && !base.mode) base.newSellPrice = amt;
        else base.amount = amt;
        return dispatchSingleAction(merchant, session, base, transcript, language);
      }
    }
    if (q.missing === "item" && trimmed.length >= 2 && !yn) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      base.itemName = trimmed;
      return dispatchSingleAction(merchant, session, base, transcript, language);
    }
    if (q.missing === "customer" && trimmed.length >= 2 && !/\d/.test(trimmed) && !yn) {
      await updateSession(merchant.id, session.id, { lastQuestion: null });
      base.customerName = trimmed;
      return dispatchSingleAction(merchant, session, base, transcript, language);
    }
    if (q.missing === "phone") {
      const p = parsePhoneNumber(transcript);
      if (p.found && p.valid) {
        await updateSession(merchant.id, session.id, { lastQuestion: null });
        base.phone = p.digits10;
        return dispatchSingleAction(merchant, session, base, transcript, language);
      }
    }
  }

  return null;
}

// ---------- Corrections to a Pending Draft ----------

async function handleCorrectionOnDraft(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  draft: AgentDraftRecord,
  action: ParsedAction,
  transcript: string,
  language: AppLanguage,
): Promise<ReturnType<typeof outcome>> {
  const field = action.field ?? "";
  const val = action.value;

  if (draft.type === "khata_entry") {
    const p = draft.payload;
    if (field === "amount" || typeof val === "number") {
      const amt = Number(val);
      if (amt > 0) {
        const res = await resolveCustomer(merchant.id, String(p.customerName));
        const cust = res.candidates[0] ?? {
          customerId: String(p.customerId),
          name: String(p.customerName),
          initials: "C",
          phone: null,
          balance: Number(p.currentBalance ?? 0),
          score: 0,
        };
        const built = await buildKhataDraftAction({
          merchant, sessionId: session.id, language, customer: cust, candidates: res.candidates.length ? res.candidates : [cust],
          entryType: (p.type as "credit" | "payment") ?? "credit",
          amount: amt,
          note: String(p.note ?? transcript),
          existingDraftId: draft.id,
        });
        return outcome(built.action, built.legacy, built.speech);
      }
    }
    if (field === "name" || field === "customerName" || typeof val === "string") {
      const nameStr = String(val ?? "");
      const res = await resolveCustomer(merchant.id, nameStr);
      if (res.status === "not_found") {
        return outcome(
          { type: "khata_entry", status: "needs_info", replyText: `"${nameStr}" nahi mila. Sahi naam boliye.` },
          { kind: "customer_not_found", spokenName: nameStr },
          "ग्राहक नहीं मिला, सही नाम बोलिए।",
        );
      }
      const cust = res.candidates[0]!;
      const built = await buildKhataDraftAction({
        merchant, sessionId: session.id, language, customer: cust, candidates: res.candidates,
        entryType: (p.type as "credit" | "payment") ?? "credit",
        amount: Number(p.amount),
        note: String(p.note ?? transcript),
        existingDraftId: draft.id,
      });
      return outcome(built.action, built.legacy, built.speech);
    }
  }

  if (draft.type === "add_customer" || draft.type === "add_vendor" || draft.type === "update_contact") {
    const p = draft.payload;
    if (field === "phone" || parsePhoneNumber(String(val ?? transcript)).found) {
      const parsed = parsePhoneNumber(String(val ?? transcript));
      if (!parsed.found || !parsed.valid) {
        return outcome(
          { type: "correct", status: "needs_info", replyText: parsed.found ? parsed.reason : "Sahi 10-digit phone number boliye." },
          { kind: "needs_input", missing: "phone" },
          "सही फ़ोन नंबर बोलिए।",
        );
      }
      if (draft.type === "add_customer") {
        const built = await buildAddCustomerDraftAction({
          merchant, sessionId: session.id, name: String(p.name), dbPhone: parsed.dbPhone,
          language, whatsappConsent: Boolean(p.whatsappConsent), existingDraftId: draft.id,
        });
        return outcome(built.action, built.legacy, built.speech);
      }
      if (draft.type === "add_vendor") {
        const built = await buildAddVendorDraftAction({
          merchant, sessionId: session.id, name: String(p.name), dbPhone: parsed.dbPhone,
          leadDays: Number(p.leadDays ?? 2), language,
          linkedItems: (p.linkedItems as Array<{ itemId: string; name: string }>) ?? [],
          unresolvedItems: [], existingDraftId: draft.id,
        });
        return outcome(built.action, built.legacy, built.speech);
      }
      const built = await buildUpdateContactDraftAction({
        merchant, sessionId: session.id, entity: p.entity === "vendor" ? "vendor" : "customer",
        entityId: String(p.entityId), name: String(p.name),
        oldPhone: (p.previousPhone as string | null) ?? null,
        newDbPhone: parsed.dbPhone, existingDraftId: draft.id,
      });
      return outcome(built.action, built.legacy, built.speech);
    }
  }

  if (draft.type === "stock_adjust" && typeof val === "number" && val >= 0) {
    const inv = await getInventory(merchant.id);
    const item = inv.items.find((i) => i.id === String(draft.payload.itemId));
    if (item) {
      const built = await buildStockAdjustDraftAction({
        merchant, sessionId: session.id, item,
        mode: (draft.payload.mode as "set" | "add" | "remove") ?? "set",
        qty: val, existingDraftId: draft.id,
      });
      return outcome(built.action, built.legacy, built.speech);
    }
  }

  if (draft.type === "stock_receive" && field === "keepSellPrice") {
    const p = draft.payload;
    const inv = await getInventory(merchant.id);
    const item = inv.items.find((i) => i.id === String(p.itemId));
    if (item) {
      const built = await buildStockReceiveDraftAction({
        merchant,
        sessionId: session.id,
        item,
        qty: Number(p.qty),
        unitCost: Number(p.unitCost),
        vendorId: typeof p.vendorId === "string" ? p.vendorId : null,
        vendorName: typeof p.vendorName === "string" ? p.vendorName : null,
        keepSellPrice: true,
        existingDraftId: draft.id,
      });
      return outcome(built.action, built.legacy, built.speech);
    }
  }

  if (draft.type === "price_update") {
    const num = typeof val === "number" ? val : typeof val === "string" && Number(val) > 0 ? Number(val) : parseAmount(transcript);
    const inv = await getInventory(merchant.id);
    const item = inv.items.find((i) => i.id === String(draft.payload.itemId));
    if (item && num !== undefined && num > 0) {
      const built = await buildPriceUpdateDraftAction({ merchant, sessionId: session.id, item, newSellPrice: num, existingDraftId: draft.id });
      return outcome(built.action, built.legacy, built.speech);
    }
  }

  if (draft.type === "stock_receive" && typeof val === "number" && val >= 0) {
    const p = draft.payload;
    const inv = await getInventory(merchant.id);
    const item = inv.items.find((i) => i.id === String(p.itemId));
    if (item) {
      const isSellEdit = field === "sellPrice" || /\b(sell|selling|bikri|bech)\b/i.test(toLatinKey(transcript));
      const built = await buildStockReceiveDraftAction({
        merchant,
        sessionId: session.id,
        item,
        qty: Number(p.qty),
        unitCost: isSellEdit ? Number(p.unitCost) : val,
        vendorId: typeof p.vendorId === "string" ? p.vendorId : null,
        vendorName: typeof p.vendorName === "string" ? p.vendorName : null,
        newSellPrice: isSellEdit ? val : (typeof p.newSellPrice === "number" ? p.newSellPrice : undefined),
        existingDraftId: draft.id,
      });
      return outcome(built.action, built.legacy, built.speech);
    }
  }

  return outcome(
    { type: "correct", status: "needs_info", replyText: "Kya badalna hai? Naya amount, naam ya phone number boliye." },
    { kind: "needs_input", missing: "amount" },
    "क्या बदलना है?",
  );
}

// ---------- Individual Action Handlers ----------

async function runAddVendor(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  action: ParsedAction,
  language: AppLanguage,
  forceNew = false,
): Promise<ReturnType<typeof outcome>> {
  const name = action.name?.trim() || action.vendorName?.trim();
  if (!name) {
    await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "customer" } });
    return outcome(
      { type: "add_vendor", status: "needs_info", replyText: "Naye vendor ka naam kya hai?", question: "Vendor ka naam boliye." },
      { kind: "needs_input", missing: "customer" },
      "नए सप्लायर का नाम क्या है?",
    );
  }

  let dbPhone: string | null = null;
  if (action.phone) {
    const p = parsePhoneNumber(action.phone);
    if (!p.found || !p.valid) {
      await updateSession(merchant.id, session.id, {
        lastQuestion: { kind: "add_vendor_phone", name, suppliesItems: action.suppliesItems, leadDays: action.leadDays, language, forceNew },
      });
      return outcome(
        { type: "add_vendor", status: "needs_info", replyText: p.found ? p.reason : "Vendor ka 10-digit phone number boliye.", question: "Vendor ka phone number?" },
        { kind: "needs_input", missing: "phone" },
        "सप्लायर का सही 10 अंकों का फ़ोन नंबर बोलिए।",
      );
    }
    dbPhone = p.dbPhone;
  }

  if (!dbPhone) {
    await updateSession(merchant.id, session.id, {
      lastQuestion: { kind: "add_vendor_phone", name, suppliesItems: action.suppliesItems, leadDays: action.leadDays, language, forceNew },
    });
    const q = `${name} ka phone number kya hai? (WhatsApp order bhejne ke liye zaroori hai)`;
    return outcome(
      { type: "add_vendor", status: "needs_info", replyText: q, question: q },
      { kind: "needs_input", missing: "phone" },
      `${name} का फ़ोन नंबर क्या है?`,
    );
  }

  if (!forceNew) {
    const dup = await checkVendorDuplicate(merchant.id, name, dbPhone);
    if (dup.duplicate && dup.existing) {
      await updateSession(merchant.id, session.id, {
        lastQuestion: {
          kind: "add_vendor_duplicate",
          name,
          dbPhone,
          suppliesItems: action.suppliesItems,
          leadDays: action.leadDays,
          language,
          existingId: dup.existing.id,
          existingName: dup.existing.name,
        },
      });
      const q = `${dup.reason} Naya hi banana hai ya purana vendor "${dup.existing.name}" use karein?`;
      return outcome(
        {
          type: "add_vendor",
          status: "needs_info",
          replyText: q,
          question: q,
          chips: [
            { label: "Naya hi banao", value: "force_new" },
            { label: "Purana wala hai", value: `use_existing:${dup.existing.id}` },
          ],
        },
        { kind: "needs_input", missing: "customer" },
        "यह सप्लायर या नंबर पहले से मौजूद है।",
      );
    }
  }

  const linkedItems: Array<{ itemId: string; name: string }> = [];
  const unresolvedItems: string[] = [];
  for (const itemQuery of action.suppliesItems ?? []) {
    const resolved = await resolveItem(merchant.id, itemQuery);
    if (resolved.status === "found" || (resolved.status === "ambiguous" && resolved.candidates[0])) {
      const it = resolved.status === "found" ? resolved.item : resolved.candidates[0]!;
      if (!linkedItems.some((l) => l.itemId === it.id)) linkedItems.push({ itemId: it.id, name: it.name });
    } else {
      unresolvedItems.push(itemQuery);
    }
  }

  const built = await buildAddVendorDraftAction({
    merchant,
    sessionId: session.id,
    name,
    dbPhone,
    leadDays: action.leadDays ?? 2,
    language,
    linkedItems,
    unresolvedItems,
  });
  return outcome(built.action, built.legacy, built.speech);
}

async function runAddCustomer(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  action: ParsedAction,
  language: AppLanguage,
): Promise<ReturnType<typeof outcome>> {
  const name = action.name?.trim() || action.customerName?.trim();
  if (!name) {
    await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "customer" } });
    return outcome(
      { type: "add_customer", status: "needs_info", replyText: "Naye customer ka naam kya hai?", question: "Customer ka naam boliye." },
      { kind: "needs_input", missing: "customer" },
      "नए कस्टमर का नाम क्या है?",
    );
  }

  let dbPhone: string | null = null;
  if (action.phone) {
    const p = parsePhoneNumber(action.phone);
    if (!p.found || !p.valid) {
      await updateSession(merchant.id, session.id, { lastQuestion: { kind: "add_customer_phone", name, language } });
      return outcome(
        {
          type: "add_customer",
          status: "needs_info",
          replyText: p.found ? p.reason : "10-digit mobile number boliye ya 'skip' karein.",
          question: p.found ? p.reason : "Phone number?",
          chips: [{ label: "Skip (bina number)", value: "skip_phone" }],
        },
        { kind: "needs_input", missing: "phone", customerName: name },
        "सही 10 अंकों का मोबाइल नंबर बोलिए।",
      );
    }
    dbPhone = p.dbPhone;
  }

  const dup = await checkCustomerDuplicate(merchant.id, name, dbPhone ?? undefined);
  if (dup.duplicate && dup.existing) {
    await updateSession(merchant.id, session.id, {
      lastQuestion: {
        kind: "add_customer_duplicate",
        name,
        dbPhone,
        language,
        whatsappConsent: action.whatsappConsent ?? false,
        existingId: dup.existing.id,
        existingName: dup.existing.name,
      },
    });
    const q = `${dup.reason} Naya hi banana hai ya purana customer "${dup.existing.name}" use karein?`;
    return outcome(
      {
        type: "add_customer",
        status: "needs_info",
        replyText: q,
        question: q,
        chips: [
          { label: "Naya hi banao", value: "force_new" },
          { label: "Purana wala hai", value: `use_existing:${dup.existing.id}` },
        ],
      },
      { kind: "needs_input", missing: "customer", customerName: dup.existing.name },
      "यह कस्टमर या नंबर पहले से मौजूद है।",
    );
  }

  if (dbPhone && action.whatsappConsent === undefined) {
    await updateSession(merchant.id, session.id, {
      lastQuestion: { kind: "add_customer_consent", name, dbPhone, language },
    });
    const consentQ = "WhatsApp pe reminder bhej sakte hain?";
    return outcome(
      {
        type: "add_customer",
        status: "needs_info",
        replyText: `${name} (${formatPhoneGroups(dbPhone)}) — ${consentQ}`,
        question: consentQ,
        chips: [
          { label: "Haan, bhej sakte hain", value: "consent_yes" },
          { label: "Nahi", value: "consent_no" },
        ],
      },
      { kind: "needs_input", missing: "consent", customerName: name },
      "व्हाट्सऐप पर रिमाइंडर भेज सकते हैं?",
    );
  }

  const built = await buildAddCustomerDraftAction({
    merchant,
    sessionId: session.id,
    name,
    dbPhone,
    language,
    whatsappConsent: Boolean(action.whatsappConsent),
  });
  return outcome(built.action, built.legacy, built.speech);
}

async function runVendorOrder(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  action: ParsedAction,
): Promise<ReturnType<typeof outcome>> {
  const inv = await getInventory(merchant.id);
  const { vendors } = await listVendors(merchant.id);
  const vendorById = new Map(vendors.map((v) => [v.id, v]));

  let explicitVendor: VendorView | undefined;
  if (action.vendorName) {
    const vRes = await resolveVendor(merchant.id, action.vendorName);
    if (vRes.status === "not_found") {
      return outcome(
        {
          type: "vendor_order",
          status: "needs_info",
          replyText: `Vendor "${action.vendorName}" nahi mila. Sahi vendor naam boliye ya pehle vendor jodiye.`,
          question: "Vendor nahi mila.",
          chips: vendors.slice(0, 3).map((v) => ({ label: v.name, value: `${v.name} ko order bhejo` })),
        },
        { kind: "needs_input", missing: "customer" },
        "यह सप्लायर नहीं मिला।",
      );
    }
    if (vRes.status === "ambiguous") {
      return outcome(
        {
          type: "vendor_order",
          status: "needs_info",
          replyText: `Kaunsa vendor? ${vRes.candidates.map((v) => v.name).join(" ya ")}?`,
          chips: vRes.candidates.map((v) => ({ label: v.name, value: v.name })),
        },
        { kind: "needs_input", missing: "customer" },
        "कौन सा सप्लायर?",
      );
    }
    explicitVendor = vRes.vendor;
    if (!explicitVendor.phone) {
      return outcome(
        { type: "vendor_order", status: "blocked", replyText: `${explicitVendor.name} ka phone number nahi hai. Pehle number jodiye.` },
        { kind: "blocked", reason: `${explicitVendor.name} has no phone` },
        `${explicitVendor.name} का फ़ोन नंबर नहीं है।`,
      );
    }
  }

  const linesByVendor = new Map<string, { vendor: VendorView; items: Array<{ itemId: string; name: string; qty: number; unit: string; packSize: number; unitCost: number }> }>();

  if (action.lowStock) {
    const ctx = await loadRestock(merchant.id);
    for (const l of ctx.result.lines) {
      if (!l.supplierId) continue;
      if (explicitVendor && l.supplierId !== explicitVendor.id) continue;
      const v = vendorById.get(l.supplierId);
      if (!v || !v.phone) continue;
      const bucket = linesByVendor.get(v.id) ?? { vendor: v, items: [] };
      bucket.items.push({
        itemId: l.itemId,
        name: l.name,
        qty: l.suggestedQty,
        unit: l.unit,
        packSize: l.packSize,
        unitCost: l.unitCost,
      });
      linesByVendor.set(v.id, bucket);
    }
  } else {
    const requested = action.items?.length ? action.items : [];
    if (!requested.length) {
      return outcome(
        { type: "vendor_order", status: "needs_info", replyText: "Kaunsa saaman aur kitna mangwana hai?", question: "Items aur quantity boliye." },
        { kind: "needs_input", missing: "item" },
        "कौन सा सामान और कितना मँगवाना है?",
      );
    }

    for (const reqItem of requested) {
      const res = await resolveItem(merchant.id, reqItem.itemName);
      if (res.status === "not_found") {
        return outcome(
          { type: "vendor_order", status: "needs_info", replyText: `"${reqItem.itemName}" inventory mein nahi mila.` },
          { kind: "needs_input", missing: "item" },
          `${reqItem.itemName} इन्वेंटरी में नहीं मिला।`,
        );
      }
      const item = res.status === "found" ? res.item : res.candidates[0]!;
      const rawQty = reqItem.qty ?? 1;
      const unitCheck = resolveItemUnit(item, rawQty, reqItem.unit);
      if (!unitCheck.ok) {
        return outcome(
          { type: "vendor_order", status: "needs_info", replyText: unitCheck.reason, question: unitCheck.reason },
          { kind: "needs_input", missing: "item" },
          unitCheck.reason,
        );
      }

      const vendor = explicitVendor ?? (item.vendorId ? vendorById.get(item.vendorId) : undefined);
      if (!vendor) {
        return outcome(
          {
            type: "vendor_order",
            status: "needs_info",
            replyText: `${item.name} ka koi default vendor set nahi hai. Kis vendor ko order bhejna hai?`,
            chips: vendors.slice(0, 3).map((v) => ({ label: v.name, value: `${v.name} ko ${unitCheck.qty} ${item.unit} ${item.name} ka order bhejo` })),
          },
          { kind: "needs_input", missing: "customer" },
          `${item.name} का सप्लायर चुनिए।`,
        );
      }
      if (!vendor.phone) {
        return outcome(
          { type: "vendor_order", status: "blocked", replyText: `${vendor.name} ka phone number nahi hai. Pehle number jodiye.` },
          { kind: "blocked", reason: `${vendor.name} has no phone` },
          `${vendor.name} का फ़ोन नंबर नहीं है।`,
        );
      }
      const bucket = linesByVendor.get(vendor.id) ?? { vendor, items: [] };
      const existingLine = bucket.items.find((x) => x.itemId === item.id);
      if (existingLine) existingLine.qty = round2(existingLine.qty + unitCheck.qty);
      else {
        bucket.items.push({
          itemId: item.id,
          name: item.name,
          qty: unitCheck.qty,
          unit: item.unit,
          packSize: item.packSize,
          unitCost: item.lastCost ?? item.costPrice ?? item.sellPrice ?? 0,
        });
      }
      linesByVendor.set(vendor.id, bucket);
    }
  }

  const orderGroups = [...linesByVendor.values()];
  if (!orderGroups.length) {
    return outcome(
      { type: "vendor_order", status: "done", replyText: "Abhi koi low-stock item order karne ke liye nahi hai." },
      { kind: "done" },
      "अभी कोई कम स्टॉक आइटम नहीं है।",
    );
  }

  const built = await buildVendorOrderDraftAction({
    merchant,
    sessionId: session.id,
    orders: orderGroups.map((g) => ({
      vendorId: g.vendor.id,
      vendorName: g.vendor.name,
      vendorPhone: g.vendor.phone,
      leadDays: g.vendor.leadDays,
      items: g.items,
    })),
  });
  return outcome(built.action, built.legacy, built.speech);
}

async function runSalesQuery(merchant: MerchantContext, action: ParsedAction, transcript: string, language: AppLanguage) {
  const period = action.period ?? "today";
  const db = getDb();
  const now = new Date();
  const todayStart = startOfToday(now);

  if (period === "today") {
    const [summary, home, [split]] = await Promise.all([
      getSalesSnapshot(merchant.id),
      getHomeSummary(merchant),
      db<{ upi: number; cash: number }[]>`
        select coalesce(sum(amount) filter (where source <> 'cash'), 0) as upi,
               coalesce(sum(amount) filter (where source = 'cash'), 0) as cash
        from transactions
        where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone
          and paid_at >= ${todayStart} and paid_at <= ${now}`,
    ]);
    const upi = Number(split?.upi ?? 0);
    const cash = Number(split?.cash ?? 0);
    const ch = summary.changeVsSameWeekdayLastWeek;
    const cmpHi = ch === null
      ? ""
      : ch === 0
        ? ", पिछले हफ़्ते इसी दिन के बराबर रही"
        : `, पिछले हफ़्ते इसी दिन से ${Math.round(Math.abs(ch))}% ${ch > 0 ? "ज़्यादा" : "कम"} रही`;
    const answer = `आज की कुल बिक्री ${formatRupees(summary.todaySales)} रही (UPI ${formatRupees(upi)}, नकद ${formatRupees(cash)}, ${summary.todayPaymentsCount} लेन-देन)${cmpHi}।`;

    return outcome(
      {
        type: "sales_query",
        status: "done",
        replyText: answer,
        replySpeech: spokenExcerpt(answer),
        data: {
          period: "today",
          total: summary.todaySales,
          upi,
          cash,
          count: summary.todayPaymentsCount,
          changePct: ch,
          latestPayments: home.latestPayments,
        },
      },
      {
        kind: "sales",
        todaySales: summary.todaySales,
        changeVsSameWeekdayLastWeek: summary.changeVsSameWeekdayLastWeek,
        todayPaymentsCount: summary.todayPaymentsCount,
        upi,
        cash,
        answer,
      },
      spokenExcerpt(answer),
    );
  }

  const daysBack = period === "yesterday" ? 1 : period === "week" ? 7 : 30;
  const from = new Date(todayStart.getTime() - daysBack * 86_400_000);
  const to = period === "yesterday" ? todayStart : now;
  const [row] = await db<{ total: number; upi: number; cash: number; count: number }[]>`
    select coalesce(sum(amount), 0) as total,
           coalesce(sum(amount) filter (where source <> 'cash'), 0) as upi,
           coalesce(sum(amount) filter (where source = 'cash'), 0) as cash,
           count(*)::int as count
    from transactions
    where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone
      and paid_at >= ${from} and paid_at < ${to}`;

  const total = Number(row?.total ?? 0);
  const upi = Number(row?.upi ?? 0);
  const cash = Number(row?.cash ?? 0);
  const count = Number(row?.count ?? 0);
  const label = period === "yesterday" ? "कल" : period === "week" ? "पिछले 7 दिन" : "पिछले 30 दिन";
  const answer = `${label} की कुल बिक्री ${formatRupees(total)} रही (UPI ${formatRupees(upi)}, नकद ${formatRupees(cash)}, ${count} लेन-देन)।`;

  return outcome(
    {
      type: "sales_query",
      status: "done",
      replyText: answer,
      replySpeech: spokenExcerpt(answer),
      data: { period, total, upi, cash, count },
    },
    { kind: "sales", todaySales: total, changeVsSameWeekdayLastWeek: null, todayPaymentsCount: count, upi, cash, answer },
    spokenExcerpt(answer),
  );
}

async function dispatchSingleAction(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  action: ParsedAction,
  transcript: string,
  language: AppLanguage,
  context?: VoiceRequestContext,
): Promise<ReturnType<typeof outcome>> {
  const r = replies(language);

  switch (action.type) {
    case "confirm":
      return handleProposalApproveVoice(merchant, session, undefined, context);

    case "cancel":
      if (context?.focusedProposalId || session.offeredProposals?.length) {
        return handleProposalRejectVoice(merchant, session, undefined, context);
      }
      return outcome(
        { type: "cancel", status: "done", replyText: "Theek hai, kuch nahi kiya." },
        { kind: "done" },
        "ठीक है, कुछ नहीं किया।",
      );

    case "undo_last": {
      const undone = await undoLastAction(merchant, session.id);
      return outcome(
        { type: "undo_last", status: "done", replyText: undone.replyText, replySpeech: undone.replySpeech, data: undone },
        { kind: "done", data: undone },
        undone.replySpeech,
      );
    }

    case "help": {
      const replyText = "Main aapki madad kar sakta hoon: udhaar likhna ('Suresh ka 200 udhaar'), payment check ('500 aaya kya'), cash sale ('2 kilo chawal cash bika'), stock check/update, naya customer ya vendor jodna, aur WhatsApp order/reminder bhejna.";
      return outcome(
        {
          type: "help",
          status: "done",
          replyText,
          chips: [
            { label: "Aaj ki bikri", value: "Aaj kitna bika?" },
            { label: "Sujhav sunao", value: "Kya sujhav hain?" },
            { label: "Low stock", value: "Kya kya khatam ho raha hai?" },
          ],
        },
        { kind: "done" },
        "मैं उधार लिखने, पेमेंट जाँचने, स्टॉक, ग्राहक और ऑर्डर में मदद कर सकता हूँ।",
      );
    }

    case "navigate": {
      const screen = NAV_MAP[action.screen?.toLowerCase() ?? ""] ?? "home";
      const navReplies: Partial<Record<NavigateTo, { text: string; speech: string }>> = {
        restock: r.restock(),
        regulars: r.regulars(),
        briefing: r.briefing(),
        khata: { text: "Khata khol raha hoon.", speech: "खाता खोल रहा हूँ।" },
        vendors: { text: "Vendors list khol raha hoon.", speech: "वेंडर्स लिस्ट खोल रहा हूँ।" },
        inventory: { text: "Inventory khol raha hoon.", speech: "इन्वेंटरी खोल रहा हूँ।" },
        suggestions: { text: "AI sujhav khol raha hoon.", speech: "सुझाव खोल रहा हूँ।" },
        loan: { text: "Loan score dikha raha hoon.", speech: "लोन स्कोर दिखा रहा हूँ।" },
        dashboard: { text: "Dashboard khol raha hoon.", speech: "डैशबोर्ड खोल रहा हूँ।" },
      };
      const rep = navReplies[screen] ?? { text: `${screen} khol raha hoon.`, speech: `${screen} खोल रहा हूँ।` };
      return outcome(
        { type: "navigate", status: "done", replyText: rep.text, replySpeech: rep.speech, navigateTo: screen },
        { kind: "navigate", screen },
        rep.speech,
        screen,
      );
    }

    case "proposal_list":
      return handleProposalListVoiceFallback(merchant, session);

    case "proposal_approve":
      return handleProposalApproveVoice(merchant, session, action.ref ?? undefined, context);

    case "proposal_reject":
      return handleProposalRejectVoice(merchant, session, action.ref ?? undefined, context);

    case "proposal_edit":
      return handleProposalEditVoice(merchant, session, {
        ref: action.ref ?? undefined,
        field: action.field ?? undefined,
        value: action.value ?? undefined,
        itemName: action.itemName ?? undefined,
      }, context);

    case "stock_query": {
      const scope = action.scope ?? (action.itemName ? "one" : "low");
      const inv = await getInventory(merchant.id);
      if (scope === "low") {
        const low = inv.items.filter((i) => i.status === "low");
        const replyText = low.length
          ? `${low.length} items kam hain: ${low.slice(0, 5).map((i) => `${i.name} (${i.stock} ${i.unit})`).join(", ")}.`
          : "Sab items ka stock theek hai.";
        return outcome(
          {
            type: "stock_query",
            status: "done",
            replyText,
            data: { scope: "low", items: low.map((i) => ({ itemId: i.id, name: i.name, stock: i.stock, unit: i.unit, status: i.status })) },
          },
          { kind: "stock_query", items: low.map((i) => ({ itemId: i.id, name: i.name, stock: i.stock, unit: i.unit, status: i.status })) },
          low.length ? `${low.length} आइटम कम स्टॉक में हैं।` : "सब स्टॉक ठीक है।",
        );
      }
      if (scope === "dead") {
        const dead = inv.items.filter((i) => i.status === "dead");
        const replyText = dead.length
          ? `${dead.length} dead stock items: ${dead.slice(0, 5).map((i) => `${i.name} (${i.stock} ${i.unit})`).join(", ")}.`
          : "Koi dead stock nahi hai.";
        return outcome(
          {
            type: "stock_query",
            status: "done",
            replyText,
            data: { scope: "dead", items: dead.map((i) => ({ itemId: i.id, name: i.name, stock: i.stock, unit: i.unit, status: i.status })) },
          },
          { kind: "stock_query", items: dead.map((i) => ({ itemId: i.id, name: i.name, stock: i.stock, unit: i.unit, status: i.status })) },
        );
      }
      if (scope === "all") {
        const top = inv.items.slice(0, 8);
        const replyText = `Kul ${inv.items.length} items hain (${inv.items.filter((i) => i.status === "low").length} low stock).`;
        return outcome(
          {
            type: "stock_query",
            status: "done",
            replyText,
            data: { scope: "all", items: top.map((i) => ({ itemId: i.id, name: i.name, stock: i.stock, unit: i.unit, status: i.status })) },
          },
          { kind: "stock_query", items: top.map((i) => ({ itemId: i.id, name: i.name, stock: i.stock, unit: i.unit, status: i.status })) },
        );
      }

      const query = action.itemName ?? extractStockItemName(transcript);
      const res = query ? await resolveItem(merchant.id, query) : { status: "not_found" as const, candidates: [] };
      if (res.status === "not_found") {
        return outcome(
          { type: "stock_query", status: "needs_info", replyText: "Yeh item inventory mein nahi mila. Sahi naam boliye.", data: { scope: "one", items: [] } },
          { kind: "stock_query", items: [] },
          "यह आइटम इन्वेंटरी में नहीं मिला।",
        );
      }
      const item = res.status === "found" ? res.item : res.candidates[0]!;
      const row = { itemId: item.id, name: item.name, stock: item.stock, unit: item.unit, status: item.status };
      const replyText = `${item.name} abhi ${item.stock} ${item.unit} bacha hai${item.status === "low" ? " (low stock)" : ""}.`;
      return outcome(
        { type: "stock_query", status: "done", replyText, data: { scope: "one", items: [row] } },
        { kind: "stock_query", items: [row] },
        `${item.name} अभी ${item.stock} बचा है।`,
      );
    }

    case "price_query": {
      const query = action.itemName ?? extractStockItemName(transcript);
      const res = query ? await resolveItem(merchant.id, query) : { status: "not_found" as const, candidates: [] };
      if (res.status === "not_found") {
        return outcome(
          { type: "price_query", status: "needs_info", replyText: "Kis item ka rate puchna hai? Inventory mein nahi mila." },
          { kind: "needs_input", missing: "item" },
          "किस आइटम का रेट पूछना है?",
        );
      }
      const item = res.status === "found" ? res.item : res.candidates[0]!;
      const priceText = item.sellPrice !== null ? `${formatRupees(item.sellPrice)}/${item.unit}` : "set nahi hai";
      const costText = item.costPrice !== null ? ` (cost ${formatRupees(item.costPrice)})` : "";
      const replyText = `${item.name} ka selling rate ${priceText} hai${costText}.`;
      return outcome(
        { type: "price_query", status: "done", replyText, data: { item } },
        { kind: "done", data: { item } },
        `${item.name} का रेट ${item.sellPrice ?? ""} रुपये है।`,
      );
    }

    case "price_update": {
      const query = priceItemName(action.itemName ?? extractStockItemName(transcript));
      if (!query) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "item" } });
        return outcome(
          { type: "price_update", status: "needs_info", replyText: "Kis item ka rate badalna hai?", question: "Item ka naam?" },
          { kind: "needs_input", missing: "item" },
          "किस आइटम का रेट बदलना है?",
        );
      }
      const res = await resolveItem(merchant.id, query);
      if (res.status === "not_found") {
        return outcome(
          { type: "price_update", status: "needs_info", replyText: `"${query}" inventory mein nahi mila.` },
          { kind: "needs_input", missing: "item" },
          "यह आइटम इन्वेंटरी में नहीं मिला।",
        );
      }
      if (res.status === "ambiguous") {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "disambiguate_item", action, candidates: res.candidates } });
        return outcome(
          {
            type: "price_update",
            status: "needs_info",
            replyText: `Kaunsa item? ${res.candidates.map((c) => c.name).join(" ya ")}?`,
            chips: res.candidates.map((c) => ({ label: c.name, value: `select_item:${c.id}` })),
          },
          { kind: "needs_input", missing: "item" },
          "कौन सा आइटम?",
        );
      }
      const item = res.item;
      const delta = action.amount ?? undefined;
      let newSellPrice = action.newSellPrice ?? undefined;
      if (action.mode === "add" || action.mode === "remove") {
        if (item.sellPrice === null) {
          return outcome(
            { type: "price_update", status: "needs_info", replyText: `${item.name} ka abhi koi rate set nahi hai. Poora naya rate boliye.`, question: "Naya rate?" },
            { kind: "needs_input", missing: "amount" },
            `${item.name} का पूरा नया रेट बोलिए।`,
          );
        }
        if (delta !== undefined) newSellPrice = round2(item.sellPrice + (action.mode === "add" ? delta : -delta));
      } else if (newSellPrice === undefined && delta !== undefined) {
        newSellPrice = delta;
      }
      if (newSellPrice === undefined) {
        await updateSession(merchant.id, session.id, {
          lastQuestion: { kind: "missing_slot", action: { ...action, itemName: item.name, mode: null }, missing: "amount" },
        });
        const now = item.sellPrice !== null ? ` (abhi ${formatRupees(item.sellPrice)}/${item.unit})` : "";
        return outcome(
          { type: "price_update", status: "needs_info", replyText: `${item.name} ka naya rate kitna rakhna hai?${now}`, question: "Naya rate?" },
          { kind: "needs_input", missing: "amount" },
          `${item.name} का नया रेट कितना रखना है?`,
        );
      }
      const built = await buildPriceUpdateDraftAction({ merchant, sessionId: session.id, item, newSellPrice });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "stock_adjust": {
      const query = action.itemName ?? extractStockItemName(transcript);
      if (!query) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "item" } });
        return outcome(
          { type: "stock_adjust", status: "needs_info", replyText: "Kis item ka stock badalna hai?", question: "Item ka naam?" },
          { kind: "needs_input", missing: "item" },
          "किस आइटम का स्टॉक बदलना है?",
        );
      }
      const res = await resolveItem(merchant.id, query);
      if (res.status === "not_found") {
        return outcome(
          { type: "stock_adjust", status: "needs_info", replyText: `"${query}" inventory mein nahi mila.` },
          { kind: "needs_input", missing: "item" },
          "यह आइटम इन्वेंटरी में नहीं मिला।",
        );
      }
      if (res.status === "ambiguous") {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "disambiguate_item", action, candidates: res.candidates } });
        return outcome(
          {
            type: "stock_adjust",
            status: "needs_info",
            replyText: `Kaunsa item? ${res.candidates.map((c) => c.name).join(" ya ")}?`,
            chips: res.candidates.map((c) => ({ label: c.name, value: `select_item:${c.id}` })),
          },
          { kind: "needs_input", missing: "item" },
          "कौन सा आइटम?",
        );
      }
      const item = res.item;
      const qty = action.qty ?? action.amount;
      if (qty === undefined || qty === null) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "amount" } });
        return outcome(
          { type: "stock_adjust", status: "needs_info", replyText: `${item.name} ka stock kitna ${item.unit} karna hai?`, question: "Kitna stock?" },
          { kind: "needs_input", missing: "amount" },
          "कितना स्टॉक करना है?",
        );
      }
      const unitCheck = resolveItemUnit(item, qty, action.unit);
      if (!unitCheck.ok) {
        return outcome(
          { type: "stock_adjust", status: "needs_info", replyText: unitCheck.reason, question: unitCheck.reason },
          { kind: "needs_input", missing: "item" },
          unitCheck.reason,
        );
      }
      const built = await buildStockAdjustDraftAction({
        merchant,
        sessionId: session.id,
        item,
        mode: action.mode ?? "set",
        qty: unitCheck.qty,
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "stock_receive": {
      const query = action.itemName ?? action.items?.[0]?.itemName ?? extractStockItemName(transcript);
      if (!query) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "item" } });
        return outcome(
          { type: "stock_receive", status: "needs_info", replyText: "Kis item ka stock aaya hai?", question: "Item ka naam?" },
          { kind: "needs_input", missing: "item" },
          "किस आइटम का स्टॉक आया है?",
        );
      }
      const res = await resolveItem(merchant.id, query);
      if (res.status === "not_found") {
        return outcome(
          { type: "stock_receive", status: "needs_info", replyText: `"${query}" inventory mein nahi mila. Kis item ka maal aaya?` },
          { kind: "needs_input", missing: "item" },
          `${query} इन्वेंटरी में नहीं मिला।`,
        );
      }
      if (res.status === "ambiguous") {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "disambiguate_item", action, candidates: res.candidates } });
        return outcome(
          {
            type: "stock_receive",
            status: "needs_info",
            replyText: `Kaunsa "${query}" aaya?`,
            question: "Item select karein:",
            chips: res.candidates.slice(0, 4).map((c) => ({ label: c.name, value: `select_item:${c.id}` })),
          },
          { kind: "needs_input", missing: "item" },
          `कौन सा ${query} आया?`,
        );
      }
      const item = res.item;
      const qty = action.qty ?? action.items?.[0]?.qty;
      if (qty === undefined || qty === null || qty <= 0) {
        await updateSession(merchant.id, session.id, {
          lastQuestion: { kind: "missing_slot", action: { ...action, itemName: item.name }, missing: "amount" },
        });
        return outcome(
          { type: "stock_receive", status: "needs_info", replyText: `${item.name} kitna (${item.unit}) aaya hai?`, question: `${item.name} ki quantity?` },
          { kind: "needs_input", missing: "amount" },
          `${item.name} कितना आया है?`,
        );
      }
      const unitCheck = resolveItemUnit(item, qty, action.unit ?? action.items?.[0]?.unit);
      if (!unitCheck.ok) {
        return outcome(
          { type: "stock_receive", status: "needs_info", replyText: unitCheck.reason, question: unitCheck.reason },
          { kind: "needs_input", missing: "item" },
          unitCheck.reason,
        );
      }

      let resolvedVendorId: string | null = item.vendorId;
      let resolvedVendorName: string | null = item.vendorName;
      if (action.vendorName) {
        const vRes = await resolveVendor(merchant.id, action.vendorName);
        if (vRes.status !== "not_found") {
          const v = vRes.status === "found" ? vRes.vendor : vRes.candidates[0]!;
          resolvedVendorId = v.id;
          resolvedVendorName = v.name;
        }
      }

      let unitCost: number | undefined;
      if (action.unitCost !== undefined && action.unitCost !== null) {
        unitCost = action.unitCost;
      } else if (action.totalCost !== undefined && action.totalCost !== null) {
        unitCost = round2(action.totalCost / unitCheck.qty);
      }

      if (unitCost === undefined) {
        const defaultCost = item.lastCost ?? item.costPrice ?? null;
        await updateSession(merchant.id, session.id, {
          lastQuestion: {
            kind: "stock_receive_price",
            itemId: item.id,
            itemName: item.name,
            qty: unitCheck.qty,
            unit: item.unit,
            defaultCost,
            vendorId: resolvedVendorId,
            vendorName: resolvedVendorName,
          },
        });
        const qText = defaultCost !== null
          ? `Rate wahi ${formatRupees(defaultCost)}/${item.unit} hai?`
          : `${item.name} kis rate (${item.unit}) par aaya hai?`;
        return outcome(
          {
            type: "stock_receive",
            status: "needs_info",
            replyText: qText,
            question: qText,
            ...(defaultCost !== null
              ? {
                  chips: [
                    { label: `Haan, wahi (${formatRupees(defaultCost)})`, value: "same_cost" },
                    { label: "Naya rate boliye", value: "ask_new_cost" },
                  ],
                }
              : {}),
          },
          { kind: "needs_input", missing: "amount" },
          defaultCost !== null ? `रेट वही ${defaultCost} रुपये है?` : `${item.name} किस भाव से आया है?`,
        );
      }

      const built = await buildStockReceiveDraftAction({
        merchant,
        sessionId: session.id,
        item,
        qty: unitCheck.qty,
        unitCost,
        vendorId: resolvedVendorId,
        vendorName: resolvedVendorName,
        newSellPrice: action.newSellPrice ?? undefined,
        keepSellPrice: action.keepSellPrice ?? undefined,
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "inventory_cash_sale": {
      const segments = action.items?.length
        ? action.items.map((it) => ({ itemName: it.itemName, qty: it.qty ?? 1, ...(it.unit ? { unit: it.unit } : {}) }))
        : parseItemQuantitySegments(transcript);
      if (!segments.length) {
        return outcome(
          { type: "inventory_cash_sale", status: "needs_info", replyText: "Kaunsa saaman bika? Item aur quantity boliye." },
          { kind: "needs_input", missing: "item" },
          "कौन सा सामान बिका?",
        );
      }

      const byId = new Map<string, { item: InventoryItemView; qty: number }>();
      for (const seg of segments) {
        const res = await resolveItem(merchant.id, seg.itemName);
        if (res.status === "not_found") {
          return outcome(
            { type: "inventory_cash_sale", status: "needs_info", replyText: `"${seg.itemName}" inventory mein nahi mila.` },
            { kind: "needs_input", missing: "item" },
            `${seg.itemName} इन्वेंटरी में नहीं मिला।`,
          );
        }
        const item = res.status === "found" ? res.item : res.candidates[0]!;
        const unitCheck = resolveItemUnit(item, seg.qty, seg.unit);
        if (!unitCheck.ok) {
          return outcome(
            { type: "inventory_cash_sale", status: "needs_info", replyText: unitCheck.reason, question: unitCheck.reason },
            { kind: "needs_input", missing: "item" },
            unitCheck.reason,
          );
        }
        const prev = byId.get(item.id);
        byId.set(item.id, { item, qty: round2((prev?.qty ?? 0) + unitCheck.qty) });
      }

      const built = await buildCashSaleDraftAction({ merchant, sessionId: session.id, items: [...byId.values()] });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "add_vendor":
      return runAddVendor(merchant, session, action, language);

    case "vendor_order":
      return runVendorOrder(merchant, session, action);

    case "vendor_query": {
      const name = action.vendorName ?? action.name ?? action.customerName;
      if (!name) {
        return outcome(
          { type: "vendor_query", status: "needs_info", replyText: "Kis vendor ka number chahiye?" },
          { kind: "needs_input", missing: "customer" },
          "किस सप्लायर का नंबर चाहिए?",
        );
      }
      const vRes = await resolveVendor(merchant.id, name);
      if (vRes.status !== "not_found") {
        const v = vRes.status === "found" ? vRes.vendor : vRes.candidates[0]!;
        const phoneStr = v.phone ? formatPhoneGroups(v.phone) : "set nahi hai";
        const replyText = `${v.name} ka number ${phoneStr} hai (${v.itemCount} items, lead time ${v.leadDays} din).`;
        return outcome(
          {
            type: "vendor_query",
            status: "done",
            replyText,
            data: { vendor: { ...v, groupedPhone: v.phone ? formatPhoneGroups(v.phone) : null } },
          },
          { kind: "done", data: { vendor: v } },
          `${v.name} का नंबर ${v.phone ? phoneStr : "उपलब्ध नहीं"} है।`,
        );
      }
      return outcome(
        { type: "vendor_query", status: "needs_info", replyText: `Vendor "${name}" nahi mila.` },
        { kind: "needs_input", missing: "customer" },
        `${name} नहीं मिला।`,
      );
    }

    case "add_customer":
      return runAddCustomer(merchant, session, action, language);

    case "update_contact": {
      const name = action.name?.trim() || action.customerName?.trim() || action.vendorName?.trim();
      if (!name) {
        return outcome(
          { type: "update_contact", status: "needs_info", replyText: "Kiska number badalna hai? Naam boliye." },
          { kind: "needs_input", missing: "customer" },
          "किसका नंबर बदलना है?",
        );
      }
      const phone = action.phone ? parsePhoneNumber(action.phone) : parsePhoneNumber(transcript);
      if (!phone.found || !phone.valid) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "phone" } });
        return outcome(
          { type: "update_contact", status: "needs_info", replyText: phone.found ? phone.reason : `${name} ka naya 10-digit phone number boliye.` },
          { kind: "needs_input", missing: "phone" },
          "नया 10 अंकों का फ़ोन नंबर बोलिए।",
        );
      }
      let entity = action.entity;
      if (entity !== "customer") {
        const vRes = await resolveVendor(merchant.id, name);
        if (vRes.status !== "not_found") {
          const v = vRes.status === "found" ? vRes.vendor : vRes.candidates[0]!;
          const built = await buildUpdateContactDraftAction({
            merchant, sessionId: session.id, entity: "vendor", entityId: v.id, name: v.name, oldPhone: v.phone, newDbPhone: phone.dbPhone,
          });
          return outcome(built.action, built.legacy, built.speech);
        }
        entity = "customer";
      }
      const cRes = await resolveCustomer(merchant.id, name);
      if (cRes.status === "not_found") {
        return outcome(
          { type: "update_contact", status: "needs_info", replyText: `"${name}" nahi mila.` },
          { kind: "customer_not_found", spokenName: name },
          `${name} नहीं मिला।`,
        );
      }
      const c = cRes.status === "found" ? cRes.customer : cRes.candidates[0]!;
      const built = await buildUpdateContactDraftAction({
        merchant, sessionId: session.id, entity: "customer", entityId: c.customerId, name: c.name, oldPhone: c.phone, newDbPhone: phone.dbPhone,
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "khata_entry": {
      if (action.customerName === "__ALL__") {
        return outcome(
          { type: "khata_entry", status: "blocked", replyText: "Sabka udhaar ek saath maaf nahi kiya ja sakta. Ek-ek customer ke khate mein entry karein." },
          { kind: "blocked", reason: "Bulk forgiveness blocked" },
          "सबका उधार एक साथ माफ़ नहीं किया जा सकता।",
        );
      }
      const entryType = action.entryType ?? "credit";
      if (!action.customerName) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "customer" } });
        return outcome(
          { type: "khata_entry", status: "needs_info", replyText: r.askName().text, question: r.askName().text },
          { kind: "needs_input", missing: "customer", entryType },
          r.askName().speech,
        );
      }
      const res = await resolveCustomer(merchant.id, action.customerName);
      if (res.status === "not_found") {
        if (action.amount && action.amount > 0) {
          const chainedNext = { type: "khata_entry", amount: action.amount, entryType, note: transcript.slice(0, 200) };
          await updateSession(merchant.id, session.id, {
            lastQuestion: { kind: "offer_create_customer", spokenName: action.customerName, chainedNext },
            chainedNext,
          });
        }
        const question = `${action.customerName} naya customer hai — naya customer banayein?`;
        return outcome(
          {
            type: "khata_entry",
            status: "needs_info",
            replyText: question,
            question,
            chips: [
              { label: "Naya customer banao", value: "create_customer" },
              { label: "Naam dobara boliye", value: "retry_name" },
            ],
          },
          { kind: "customer_not_found", spokenName: action.customerName },
          `${action.customerName} नया कस्टमर है, नया कस्टमर बनाएँ?`,
        );
      }
      if (res.status === "ambiguous") {
        await updateSession(merchant.id, session.id, {
          lastQuestion: { kind: "disambiguate_customer", action, candidates: res.candidates },
        });
        const question = `Kaunsa ${action.customerName}? ${res.candidates.map((c) => c.name).join(" ya ")}?`;
        return outcome(
          {
            type: "khata_entry",
            status: "needs_info",
            replyText: question,
            question,
            chips: res.candidates.map((c) => ({ label: `${c.name} (${formatRupees(c.balance)})`, value: `select_customer:${c.customerId}` })),
          },
          { kind: "needs_input", missing: "customer", entryType, candidates: res.candidates.map(stripCand) },
          `कौन सा ${action.customerName}?`,
        );
      }
      if (!action.amount) {
        await updateSession(merchant.id, session.id, {
          lastQuestion: { kind: "missing_slot", action: { ...action, customerName: res.customer.name }, missing: "amount" },
        });
        return outcome(
          { type: "khata_entry", status: "needs_info", replyText: r.askAmount().text, question: r.askAmount().text },
          { kind: "needs_input", missing: "amount", entryType, customerName: res.customer.name, candidates: res.candidates.map(stripCand) },
          r.askAmount().speech,
        );
      }
      const built = await buildKhataDraftAction({
        merchant,
        sessionId: session.id,
        language,
        customer: res.customer,
        candidates: res.candidates,
        entryType,
        amount: action.amount,
        note: transcript.slice(0, 200),
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "khata_query": {
      const scope = action.scope ?? (action.customerName ? "one" : "total");
      if (scope === "top" || scope === "overdue") {
        const overview = await getKhataOverview(merchant.id, { sort: scope === "top" ? "highest" : "oldest" });
        const list = scope === "overdue" ? overview.customers.filter((c) => c.isOld) : overview.customers.slice(0, 5);
        const replyText = list.length
          ? `${scope === "top" ? "Sabse zyada udhaar" : "Purana udhaar (>15 din)"}: ${list.slice(0, 4).map((c) => `${c.name} ${formatRupees(c.balance)} (${c.daysOverdue}d)`).join(", ")}.`
          : "Abhi koi purana udhaar nahi hai.";
        return outcome(
          { type: "khata_query", status: "done", replyText, data: { scope, totalDue: overview.totalDue, customers: list } },
          { kind: "khata_total", totalDue: overview.totalDue, customersWithDues: overview.customersWithDues },
          list.length ? `${list[0]!.name} ka ${list[0]!.balance} रुपये बाकी है।` : "कोई बाकी नहीं है।",
        );
      }
      if (!action.customerName || scope === "total") {
        const overview = await getKhataOverview(merchant.id, { sort: "oldest" });
        const rep = r.khataTotal({ amount: overview.totalDue, count: overview.customersWithDues });
        return outcome(
          {
            type: "khata_query",
            status: "done",
            replyText: rep.text,
            replySpeech: rep.speech,
            data: { scope: "total", totalDue: overview.totalDue, customersWithDues: overview.customersWithDues, customers: overview.customers.slice(0, 5) },
            navigateTo: "khata",
          },
          { kind: "khata_total", totalDue: overview.totalDue, customersWithDues: overview.customersWithDues },
          rep.speech,
          "khata",
        );
      }
      const res = await resolveCustomer(merchant.id, action.customerName);
      if (res.status === "not_found") {
        return outcome(
          { type: "khata_query", status: "needs_info", replyText: r.newCustomer().text },
          { kind: "customer_not_found", spokenName: action.customerName },
          r.newCustomer().speech,
        );
      }
      const best = res.status === "found" ? res.customer : res.candidates[0]!;
      const khata = await getCustomerDue(merchant.id, best.customerId);
      const rep = khata.balance > 0
        ? r.khataBalance({ name: best.name, amount: khata.balance, days: khata.daysOverdue })
        : r.khataClear({ name: best.name });
      return outcome(
        {
          type: "khata_query",
          status: "done",
          replyText: rep.text,
          replySpeech: rep.speech,
          data: { scope: "one", customer: { customerId: best.customerId, name: best.name }, balance: khata.balance, daysOverdue: khata.daysOverdue },
        },
        { kind: "khata_balance", customer: { customerId: best.customerId, name: best.name }, balance: khata.balance, daysOverdue: khata.daysOverdue, candidates: res.candidates.map(stripCand) },
        rep.speech,
      );
    }

    case "udhaar_reminder": {
      if (action.all) {
        const overview = await getKhataOverview(merchant.id, { sort: "oldest" });
        const targets = overview.customers.filter((c) => c.daysOverdue > 15 && c.phone);
        if (!targets.length) {
          return outcome(
            { type: "udhaar_reminder", status: "done", replyText: "15 din se purana udhaar wala koi customer nahi mila." },
            { kind: "done" },
            "कोई पुराना उधार वाला ग्राहक नहीं मिला।",
          );
        }
        const total = targets.reduce((s, c) => s + c.balance, 0);
        const preview = { all: true, count: targets.length, total, customers: targets.map((t) => ({ name: t.name, balance: t.balance, daysOverdue: t.daysOverdue })) };
        const draft = await createAgentDraft({
          merchantId: merchant.id,
          sessionId: session.id,
          type: "udhaar_reminder",
          payload: { all: true, count: targets.length, total },
          preview,
        });
        const draftView = { id: draft.id, type: "udhaar_reminder", title: "Bulk Udhaar Reminder", preview, editableFields: [], warnings: [] };
        return outcome(
          { type: "udhaar_reminder", status: "needs_confirmation", replyText: `${targets.length} purane udhaar grahakon (kul ${formatRupees(total)}) ko WhatsApp reminder bhejun?`, draft: draftView },
          { kind: "draft", draft: draftView },
          `${targets.length} ग्राहकों को रिमाइंडर भेजूँ?`,
        );
      }

      if (!action.customerName) {
        return outcome(
          { type: "udhaar_reminder", status: "needs_info", replyText: r.askName().text, question: r.askName().text },
          { kind: "needs_input", missing: "customer" },
          r.askName().speech,
        );
      }
      const res = await resolveCustomer(merchant.id, action.customerName);
      if (res.status === "not_found") {
        return outcome(
          { type: "udhaar_reminder", status: "needs_info", replyText: r.newCustomer().text },
          { kind: "customer_not_found", spokenName: action.customerName },
          r.newCustomer().speech,
        );
      }
      if (res.status === "ambiguous") {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "disambiguate_customer", action, candidates: res.candidates } });
        const question = `Kaunsa ${action.customerName}? ${res.candidates.map((c) => c.name).join(" ya ")}?`;
        return outcome(
          {
            type: "udhaar_reminder",
            status: "needs_info",
            replyText: question,
            question,
            chips: res.candidates.map((c) => ({ label: c.name, value: `select_customer:${c.customerId}` })),
          },
          { kind: "needs_input", missing: "customer", candidates: res.candidates.map(stripCand) },
          `कौन सा ${action.customerName}?`,
        );
      }

      const best = res.customer;
      const khata = await getCustomerDue(merchant.id, best.customerId);
      if (khata.balance <= 0) {
        return outcome(
          { type: "udhaar_reminder", status: "done", replyText: r.khataClear({ name: best.name }).text },
          { kind: "khata_balance", customer: { customerId: best.customerId, name: best.name }, balance: 0, daysOverdue: 0, candidates: res.candidates.map(stripCand) },
          r.khataClear({ name: best.name }).speech,
        );
      }
      if (!best.phone) {
        return outcome(
          { type: "udhaar_reminder", status: "blocked", replyText: r.reminderNoPhone({ name: best.name }).text },
          { kind: "blocked", reason: "No phone" },
          r.reminderNoPhone({ name: best.name }).speech,
        );
      }
      const [custMeta] = await getDb()<{ language: string }[]>`select language from customers where id = ${best.customerId}`;
      const built = await buildUdhaarReminderDraftAction({
        merchant,
        sessionId: session.id,
        customer: { customerId: best.customerId, name: best.name, phone: best.phone, language: custMeta?.language ?? "hi" },
        candidates: res.candidates,
        balance: khata.balance,
        daysOverdue: khata.daysOverdue,
        customAmount: action.amount ?? undefined,
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "payment_check": {
      if (!action.amount) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "amount" } });
        return outcome(
          { type: "payment_check", status: "needs_info", replyText: r.askAmount().text, question: r.askAmount().text },
          { kind: "needs_input", missing: "amount" },
          r.askAmount().speech,
        );
      }
      const check = await checkPayment(merchant.id, action.amount, action.withinMinutes ?? PAYMENT_WINDOW_MINUTES);
      await updateSession(merchant.id, session.id, {
        lastPaymentCheck: {
          amount: action.amount,
          ...(action.customerName ? { customerName: action.customerName } : {}),
          status: check.status,
          at: new Date().toISOString(),
        },
      });
      const match = check.matches[0];
      let reply = r.paymentNotReceived();
      if (check.status === "received" && match) {
        reply = check.verified
          ? r.paymentVerified({ amount: match.amount })
          : r.paymentReceived({ amount: match.amount, name: match.isWalkIn ? "walk-in customer" : match.name, minutesAgo: match.minutesAgo });
      } else if (check.status === "pending") reply = r.paymentPending();
      else if (check.status === "failed") reply = r.paymentFailed();

      return outcome(
        { type: "payment_check", status: "done", replyText: reply.text, replySpeech: reply.speech, data: check },
        { kind: "payment_check", ...check },
        reply.speech,
      );
    }

    case "payment_followup": {
      const amt = action.amount ?? session.lastPaymentCheck?.amount;
      const cName = action.customerName ?? session.lastPaymentCheck?.customerName;
      if (!cName) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action, missing: "customer" } });
        return outcome(
          { type: "payment_followup", status: "needs_info", replyText: "Kis customer ko payment ka reminder bhejna hai?", question: "Customer ka naam?" },
          { kind: "needs_input", missing: "customer" },
          "किस ग्राहक को पेमेंट का रिमाइंडर भेजना है?",
        );
      }
      const res = await resolveCustomer(merchant.id, cName);
      if (res.status === "not_found") {
        return outcome(
          { type: "payment_followup", status: "needs_info", replyText: `Customer "${cName}" nahi mila. Sahi naam boliye.` },
          { kind: "customer_not_found", spokenName: cName },
          "यह कस्टमर नहीं मिला।",
        );
      }
      const cust = res.status === "found" ? res.customer : res.candidates[0]!;
      const finalAmt = amt && amt > 0 ? amt : cust.balance > 0 ? cust.balance : undefined;
      if (!finalAmt) {
        await updateSession(merchant.id, session.id, { lastQuestion: { kind: "missing_slot", action: { ...action, customerName: cust.name }, missing: "amount" } });
        return outcome(
          { type: "payment_followup", status: "needs_info", replyText: `${cust.name} se kitne rupaye ka payment reminder bhejna hai?` },
          { kind: "needs_input", missing: "amount", customerName: cust.name },
          "कितने रुपये का पेमेंट रिमाइंडर भेजना है?",
        );
      }
      const [custMeta] = await getDb()<{ language: string }[]>`select language from customers where id = ${cust.customerId}`;
      const built = await buildPaymentFollowupDraftAction({
        merchant,
        sessionId: session.id,
        customerId: cust.customerId,
        customerName: cust.name,
        phone: cust.phone,
        language: custMeta?.language ?? "hi",
        amount: finalAmt,
      });
      return outcome(built.action, built.legacy, built.speech);
    }

    case "sales_query":
      return runSalesQuery(merchant, action, transcript, language);

    case "summary": {
      try {
        const { summary } = await briefingForVoice(merchant);
        return outcome(
          { type: "summary", status: "done", replyText: summary, replySpeech: spokenExcerpt(summary), navigateTo: "briefing" },
          { kind: "navigate", screen: "briefing" },
          spokenExcerpt(summary),
          "briefing",
        );
      } catch {
        const rep = r.briefing();
        return outcome(
          { type: "summary", status: "done", replyText: rep.text, replySpeech: rep.speech, navigateTo: "briefing" },
          { kind: "navigate", screen: "briefing" },
          rep.speech,
          "briefing",
        );
      }
    }

    case "customer_query": {
      const name = action.customerName ?? action.name;
      if (!name) {
        return outcome(
          { type: "customer_query", status: "needs_info", replyText: "Kis customer ke baare mein puchna hai?" },
          { kind: "needs_input", missing: "customer" },
          "किस ग्राहक के बारे में पूछना है?",
        );
      }
      const res = await resolveCustomer(merchant.id, name);
      if (res.status !== "not_found") {
        const c = res.status === "found" ? res.customer : res.candidates[0]!;
        const [visitRow] = await getDb()<{ days_since: number | null; visits: number; avg_bill: number | null }[]>`
          select ((now() at time zone 'Asia/Kolkata')::date - max((paid_at at time zone 'Asia/Kolkata')::date))::int as days_since,
                 count(distinct (paid_at at time zone 'Asia/Kolkata')::date)::int as visits,
                 avg(amount)::float as avg_bill
          from transactions
          where merchant_id = ${merchant.id} and customer_id = ${c.customerId} and status = 'SUCCESS' and not undone`;
        const days = visitRow?.days_since;
        const due = await getCustomerDue(merchant.id, c.customerId);
        const answer = days !== null && days !== undefined
          ? `${c.name} आखिरी बार ${days} दिन पहले आए थे${visitRow?.avg_bill ? ` (औसत बिल ${formatRupees(Math.round(visitRow.avg_bill))})` : ""}।${due.balance > 0 ? ` बाकी उधार ${formatRupees(due.balance)} है।` : " कोई उधार बाकी नहीं है।"}`
          : `${c.name} की अभी तक कोई विज़िट रिकॉर्ड नहीं है।`;
        return outcome(
          {
            type: "customer_query",
            status: "done",
            replyText: answer,
            replySpeech: spokenExcerpt(answer),
            data: { customer: c, daysSince: days ?? null, visits: visitRow?.visits ?? 0, balance: due.balance },
          },
          { kind: "ask", answer, sources: [{ type: "customer", title: `Customer: ${c.name}` }] },
          spokenExcerpt(answer),
        );
      }
      const rag = await askShopAssistant(merchant, transcript, { withAudio: false, language });
      return outcome(
        { type: "customer_query", status: "done", replyText: rag.answer, replySpeech: spokenExcerpt(rag.answer), data: { sources: rag.sources } },
        { kind: "ask", answer: rag.answer, sources: rag.sources },
        spokenExcerpt(rag.answer),
      );
    }

    case "ask": {
      if (action.screen === "restock" || /kal ke liye.*mangwana|kya mangwana/i.test(transcript)) {
        try {
          const { today, result } = await loadRestock(merchant.id);
          const festLines = result.lines.filter((l) => l.kind === "festival");
          const pick = (festLines.length ? festLines : result.lines).slice(0, 3);
          const orderBy = pick.length ? pick.map((l) => l.orderBy).reduce((a, b) => (b < a ? b : a)) : null;
          const facts: RestockFacts = {
            festival: result.festival && festLines.length
              ? { text: result.festival.name, speech: festivalSpeechName(result.festival.name), daysLeft: result.festival.daysLeft }
              : null,
            items: pick.map((l) => ({ ...shortItemName(l.category, l.name), qty: l.suggestedQty, unit: l.unit })),
            orderBy,
            today,
          };
          const rep = r.restock(facts);
          return outcome(
            { type: "ask", status: "done", replyText: rep.text, replySpeech: rep.speech, navigateTo: "restock", data: { facts } },
            { kind: "navigate", screen: "restock" },
            rep.speech,
            "restock",
          );
        } catch {
          const rep = r.restock();
          return outcome(
            { type: "ask", status: "done", replyText: rep.text, replySpeech: rep.speech, navigateTo: "restock" },
            { kind: "navigate", screen: "restock" },
            rep.speech,
            "restock",
          );
        }
      }
      const rag = await askShopAssistant(merchant, action.question || transcript, { withAudio: false, language });
      return outcome(
        { type: "ask", status: "done", replyText: rag.answer, replySpeech: spokenExcerpt(rag.answer), data: { sources: rag.sources } },
        { kind: "ask", answer: rag.answer, sources: rag.sources },
        spokenExcerpt(rag.answer),
      );
    }

    case "correct":
      if (action.field === "sellPrice" && Number(action.value) > 0) {
        return dispatchSingleAction(
          merchant,
          session,
          fillFromFocus({ type: "price_update", itemName: extractStockItemName(transcript), newSellPrice: Number(action.value), confidence: 0.8 }, session, transcript),
          transcript,
          language,
          context,
        );
      }
      return outcome(
        { type: "correct", status: "needs_info", replyText: "Abhi koi pending draft nahi hai jismein badlav karein. Naya command boliye." },
        { kind: "unknown" },
        "अभी कोई पेंडिंग ड्राफ़्ट नहीं है।",
      );

    default:
      return outcome(
        { type: "unknown", status: "done", replyText: r.unknown().text, replySpeech: r.unknown().speech },
        { kind: "unknown" },
        r.unknown().speech,
      );
  }
}

export async function handleCommandPlan(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  plan: MultiCommandPlan,
  transcript: string,
  context?: VoiceRequestContext,
): Promise<{
  actions: AgentActionResult[];
  legacyResult: AgentResult;
  replyText: string;
  replySpeech: string;
  navigateTo?: NavigateTo;
}> {
  const language = plan.language;
  const firstAction = plan.actions[0]!;
  const pendingDraft = await getPendingDraft(merchant.id, session.id);

  // 1) If a pending draft is waiting and user replied YES / NO / correction
  if (pendingDraft) {
    const latin = toLatinKey(transcript);
    const hasDigits = /\d|[०-९]/.test(transcript);
    const fallbackYn = classifyConfirmReject(transcript);
    const softConfirm =
      !hasDigits &&
      firstAction.type === "unknown" &&
      (fallbackYn === "confirm" ||
        (/\b(han|ha|haa|haan|yes|ok|okay|thik|theek|sahi|pakka|bilkul|likh|dal|daal|jod|bhej|save|confirm|karo|kardo|kar\s+do|kar\s+de|kar\s+du|kar\s+dun|likh\s+do|likh\s+de|likh\s+dun)\b/.test(latin) &&
          !/\b(nahi|nahin|nai|na|no|nope|mat|cancel|radd|chhodo|hatao|rehne|badlo|change)\b/.test(latin)));
    const softCancel =
      !hasDigits &&
      firstAction.type === "unknown" &&
      (fallbackYn === "cancel" ||
        /\b(nahi|nahin|nai|no|nope|cancel|radd|mat\s+karo|mat\s+likho|mat\s+bhejo|rehne\s+do|chhodo|hatao)\b/.test(latin));

    if (firstAction.type === "confirm" || softConfirm) {
      const res = await confirmDraft(merchant, pendingDraft.id);
      if (res.nextActions?.length) {
        const nextFirst = res.nextActions[0]!;
        return {
          actions: [
            { type: "confirm", status: "done", replyText: res.replyText, data: { confirmedDraftId: res.draftId, ...res.executed } },
            ...res.nextActions,
          ],
          legacyResult: nextFirst.draft ? { kind: "draft", draft: nextFirst.draft } : { kind: "done", data: res.executed },
          replyText: res.replyText,
          replySpeech: res.replySpeech,
        };
      }
      return {
        actions: [{ type: "confirm", status: "done", replyText: res.replyText, replySpeech: res.replySpeech, data: { confirmedDraftId: res.draftId, ...res.executed } }],
        legacyResult: { kind: "done", data: res.executed },
        replyText: res.replyText,
        replySpeech: res.replySpeech,
      };
    }
    if (firstAction.type === "cancel" || softCancel) {
      const res = await cancelDraft(merchant, pendingDraft.id);
      return {
        actions: [{ type: "cancel", status: "done", replyText: res.replyText, replySpeech: res.replySpeech, data: { cancelledDraftId: res.draftId } }],
        legacyResult: { kind: "done", data: res },
        replyText: res.replyText,
        replySpeech: res.replySpeech,
      };
    }
    // "nahi, 15 kar do" while a rate draft is open → correct that draft instead of opening a second one.
    const sameRateDraft =
      pendingDraft.type === "price_update" &&
      firstAction.type === "price_update" &&
      plan.actions.length === 1 &&
      !firstAction.mode &&
      (!firstAction.itemName || toLatinKey(String(pendingDraft.payload.itemName ?? "")).includes(toLatinKey(firstAction.itemName).split(" ")[0] ?? ""));
    if (firstAction.type === "correct" || sameRateDraft) {
      const corrAction: ParsedAction = sameRateDraft
        ? { type: "correct", field: "sellPrice", value: firstAction.newSellPrice ?? firstAction.amount ?? null, confidence: 0.9 }
        : firstAction;
      const corr = await handleCorrectionOnDraft(merchant, session, pendingDraft, corrAction, transcript, language);
      return {
        actions: [corr.action],
        legacyResult: corr.legacy,
        replyText: corr.action.replyText,
        replySpeech: corr.speech,
      };
    }
  }

  // 2) Answer an open multi-turn slot-filling question if applicable
  if (session.lastQuestion) {
    const answered = await handlePendingQuestion(merchant, session, transcript, language);
    if (answered) {
      return {
        actions: [answered.action],
        legacyResult: answered.legacy,
        replyText: answered.action.replyText,
        replySpeech: answered.speech,
        ...(answered.navigateTo ? { navigateTo: answered.navigateTo } : {}),
      };
    }
  }

  // 3) Run 1..3 extracted actions in order
  const actions: AgentActionResult[] = [];
  let legacyResult: AgentResult = { kind: "unknown" };
  let navigateTo: NavigateTo | undefined;
  let firstSpeech = "";

  for (const [idx, act] of plan.actions.slice(0, 3).entries()) {
    const followed = idx === 0 ? inferFollowUp(act, session, transcript, parseAmount(transcript)) : act;
    const out = await dispatchSingleAction(merchant, session, fillFromFocus(followed, session, transcript), transcript, language, context);
    actions.push(out.action);
    if (idx === 0) {
      legacyResult = out.legacy;
      firstSpeech = out.speech;
      if (out.navigateTo) navigateTo = out.navigateTo;
    }
  }

  const replyText = actions.map((a) => a.replyText).join(" ");
  const replySpeech = actions.length === 1 ? firstSpeech : spokenExcerpt(replyText);

  return {
    actions,
    legacyResult,
    replyText,
    replySpeech,
    ...(navigateTo ? { navigateTo } : {}),
  };
}
