/**
 * Executes confirmed agent_drafts via EXISTING services (never imports executors directly),
 * cancels drafts, and handles undo_last for any voice-executed action within the undo window.
 */
import { logAudit } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { badRequest, conflict, notFound } from "../../lib/errors";
import type { MerchantContext } from "../../lib/merchant";
import { emitToMerchant } from "../../lib/realtime";
import { istDate } from "../../lib/time";
import { createCustomer, softDeleteCustomerIfUnused, updateCustomerContact } from "../customers";
import {
  adjustInventory,
  getInventory,
  receiveStock,
  recordCashSale,
  undoCashSale,
  undoStockReceive,
  updateInventoryItem,
  updateItemSellPrice,
} from "../inventory";
import { createKhataEntry, undoKhataEntry } from "../khata";
import { createPaymentFollowup } from "../paymentFollowup";
import { approveProposal, createProposal, createProposalWithMeta, undoProposal } from "../proposals";
import { scheduleRagReindex } from "../rag/indexer";
import { remindAll } from "../reminders";
import { addDays } from "../restock/engine";
import { createVendor, linkItemsToVendor, softDeleteVendorIfUnused, updateVendor } from "../vendors";
import { buildKhataDraftAction } from "./draftBuilders";
import { formatPhoneGroups, parsePhoneNumber } from "./phones";
import { formatRupees } from "./replies";
import { loadDraftById, loadSession, markDraftStatus, updateSession, type LastExecuted } from "./sessions";
import type { AgentActionResult } from "./types";

async function recordVoiceAudit(merchantId: string, action: string, entity: string, entityId: string, details: Record<string, unknown>) {
  await logAudit(merchantId, "merchant", action, entity, entityId, { ...details, via: "voice" });
}

export type ConfirmResult = {
  draftId: string;
  type: string;
  status: "confirmed";
  executed: Record<string, unknown>;
  replyText: string;
  replySpeech: string;
  nextActions?: AgentActionResult[];
};

export async function confirmDraft(
  merchant: MerchantContext,
  draftId: string,
  edits: Record<string, unknown> = {},
): Promise<ConfirmResult> {
  const draft = await loadDraftById(merchant.id, draftId);
  if (!draft) throw notFound("Draft");
  if (draft.status !== "pending") {
    throw conflict("DRAFT_NOT_PENDING", `Draft is already ${draft.status}`);
  }

  const p = draft.payload;
  let executed: Record<string, unknown> = {};
  let lastExec: LastExecuted | null = null;
  let replyText = "Theek hai, ho gaya.";
  let replySpeech = "ठीक है, हो गया।";
  let nextActions: AgentActionResult[] | undefined;

  switch (draft.type) {
    case "khata_entry": {
      const customerId = String(edits.customerId ?? p.customerId);
      const type = (edits.entryType ?? p.type) as "credit" | "payment";
      const amount = Number(edits.amount ?? p.amount);
      const note = typeof edits.note === "string" && edits.note.trim() ? edits.note.trim() : String(p.note ?? "Voice khata");
      if (!(amount > 0)) throw badRequest("INVALID_AMOUNT", "Amount must be positive");
      const res = await createKhataEntry(merchant.id, { customerId, type, amount, note, source: "voice" });
      emitToMerchant(merchant.id, "khata:updated", {
        customerId: res.entry.customerId,
        customerName: res.customerName,
        balance: res.newBalance,
        entryId: res.entry.id,
        source: "voice",
      });
      executed = { kind: "khata_entry", ...res };
      lastExec = {
        kind: "khata_entry",
        refId: res.entry.id,
        label: `${res.customerName} ${formatRupees(amount)}`,
        at: new Date().toISOString(),
      };
      replyText = `${res.customerName} ke khate mein ${formatRupees(amount)} ${type === "credit" ? "udhaar" : "jama"} likh diya. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `${res.customerName} के खाते में ${amount} रुपये लिख दिया।`;
      break;
    }

    case "inventory_cash_sale": {
      const rawItems = Array.isArray(edits.items)
        ? (edits.items as Array<{ itemId: string; qty: number }>)
        : (p.items as Array<{ itemId: string; qty: number }>);
      const validLines = rawItems.filter((it) => Number(it.qty) > 0);
      if (!validLines.length) throw badRequest("EMPTY_ITEMS", "At least one item is required");
      const sale = await recordCashSale(merchant.id, validLines);
      executed = { kind: "cash_sale", ...sale };
      lastExec = {
        kind: "cash_sale",
        refId: sale.saleId,
        label: `Cash sale ${formatRupees(sale.amount)}`,
        at: new Date().toISOString(),
      };
      replyText = `${formatRupees(sale.amount)} ki cash sale likh di. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `${sale.amount} रुपये की नकद बिक्री लिख दी।`;
      break;
    }

    case "stock_adjust": {
      const itemId = String(p.itemId);
      const current = Number(p.currentStock ?? 0);
      let delta = Number(p.delta);
      let targetStock = Number(p.targetStock);
      if (typeof edits.targetStock === "number" && Number.isFinite(edits.targetStock)) {
        const inv = await getInventory(merchant.id);
        const live = inv.items.find((i) => i.id === itemId);
        const liveQty = live?.stock ?? current;
        targetStock = edits.targetStock;
        delta = Math.round((targetStock - liveQty) * 100) / 100;
      } else if (typeof edits.delta === "number" && Number.isFinite(edits.delta)) {
        delta = edits.delta;
      }
      if (delta === 0) throw badRequest("INVALID_DELTA", "Stock already matches target quantity");
      const reason = p.reason === "restock" ? "restock" : "correction";
      const updated = await adjustInventory(merchant.id, { itemId, delta, reason });
      executed = { kind: "stock_adjust", item: updated, delta };
      lastExec = {
        kind: "stock_adjust",
        refId: itemId,
        label: `${updated.name} stock ${updated.stock}`,
        at: new Date().toISOString(),
        meta: { delta },
      };
      replyText = `${updated.name} ka stock ${updated.stock} ${updated.unit} ho gaya.`;
      replySpeech = `${updated.name} का स्टॉक ${updated.stock} हो गया।`;
      break;
    }

    case "price_update": {
      const itemId = String(p.itemId);
      const oldSellPrice = typeof p.oldSellPrice === "number" ? p.oldSellPrice : null;
      const newSellPrice = typeof edits.newSellPrice === "number" && Number.isFinite(edits.newSellPrice) && edits.newSellPrice > 0
        ? edits.newSellPrice
        : Number(p.newSellPrice);
      if (!(newSellPrice > 0)) throw badRequest("INVALID_PRICE", "Selling rate must be more than 0");
      const updated = await updateItemSellPrice(merchant.id, itemId, newSellPrice, "voice_price_update");
      executed = { kind: "price_update", item: updated, oldSellPrice, newSellPrice };
      lastExec = {
        kind: "price_update",
        refId: itemId,
        label: `${updated.name} rate ${formatRupees(newSellPrice)}`,
        at: new Date().toISOString(),
        meta: { oldSellPrice, newSellPrice },
      };
      replyText = `${updated.name} ka rate ${formatRupees(newSellPrice)}/${updated.unit} ho gaya. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `${updated.name} का रेट ${newSellPrice} रुपये हो गया।`;
      break;
    }

    case "stock_receive": {
      const itemId = String(p.itemId);
      const qty = typeof edits.qty === "number" && Number.isFinite(edits.qty) && edits.qty > 0 ? edits.qty : Number(p.qty);
      const unitCost = typeof edits.unitCost === "number" && Number.isFinite(edits.unitCost) && edits.unitCost >= 0
        ? edits.unitCost
        : Number(p.unitCost);
      const vendorId = typeof p.vendorId === "string" && p.vendorId ? p.vendorId : null;

      const applySell = typeof edits.applySuggestedPrice === "boolean"
        ? edits.applySuggestedPrice
        : typeof edits.newSellPrice === "number"
          ? true
          : Boolean(p.applySuggestedPrice);
      const candidateSell = typeof edits.newSellPrice === "number" && Number.isFinite(edits.newSellPrice) && edits.newSellPrice > 0
        ? edits.newSellPrice
        : typeof p.newSellPrice === "number" && p.newSellPrice > 0
          ? p.newSellPrice
          : undefined;
      const newSellPrice = applySell ? candidateSell : undefined;

      const res = await receiveStock(merchant.id, {
        itemId,
        qty,
        unitCost,
        vendorId,
        ...(newSellPrice !== undefined ? { newSellPrice } : {}),
      }, "voice");

      executed = { kind: "stock_receive", ...res };
      lastExec = {
        kind: "stock_receive",
        refId: res.purchase.id,
        label: `${res.item.name} +${qty} ${res.item.unit} @ ${formatRupees(unitCost)}`,
        at: new Date().toISOString(),
        meta: { itemId: res.item.id },
      };
      const sellPart = newSellPrice !== undefined ? `, selling rate ${formatRupees(newSellPrice)}` : "";
      replyText = `${res.item.name} mein ${qty} ${res.item.unit} joda (@ ${formatRupees(unitCost)}, avg cost ${formatRupees(res.pricing.newAvgCost)}${sellPart}). Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `${res.item.name} में ${qty} ${res.item.unit} जोड़ दिया, नया औसत भाव ${res.pricing.newAvgCost} रुपये।`;
      break;
    }

    case "add_customer": {
      const name = String(edits.name ?? p.name ?? "").trim();
      if (!name) throw badRequest("NAME_REQUIRED", "Customer name is required");
      let phone: string | undefined = typeof p.phone === "string" && p.phone ? p.phone : undefined;
      if (typeof edits.phone === "string") {
        const clean = edits.phone.trim();
        if (!clean) phone = undefined;
        else {
          const parsed = parsePhoneNumber(clean);
          if (!parsed.found || !parsed.valid) {
            throw badRequest("INVALID_PHONE", parsed.found ? parsed.reason : "Invalid phone number");
          }
          phone = parsed.dbPhone;
        }
      }
      const language = (p.language === "mr" || p.language === "en" ? p.language : "hi") as "hi" | "mr" | "en";
      const optedIn = typeof edits.whatsappConsent === "boolean" ? edits.whatsappConsent : Boolean(p.whatsappConsent);
      const created = await createCustomer(merchant.id, { name, ...(phone ? { phone } : {}), language, optedIn });
      scheduleRagReindex(merchant.id, { customerId: created.id });
      executed = { kind: "add_customer", customer: created };
      lastExec = {
        kind: "add_customer",
        refId: created.id,
        label: `Customer ${created.name}`,
        at: new Date().toISOString(),
      };
      replyText = `Customer "${created.name}" jod diya gaya${created.phone ? ` (${formatPhoneGroups(created.phone)})` : ""}.`;
      replySpeech = `कस्टमर ${created.name} जोड़ दिया गया।`;

      // Chained action (e.g. khata_entry waiting for this new customer)
      const chained = p.chainedNext as { type?: string; amount?: number; entryType?: "credit" | "payment"; note?: string } | undefined;
      if (chained?.type === "khata_entry" && chained.amount && chained.amount > 0) {
        const custCand = {
          customerId: created.id,
          name: created.name,
          initials: created.initials,
          phone: created.phone,
          balance: 0,
          score: 0,
        };
        const built = await buildKhataDraftAction({
          merchant,
          sessionId: draft.sessionId,
          language,
          customer: custCand,
          candidates: [custCand],
          entryType: chained.entryType ?? "credit",
          amount: chained.amount,
          note: chained.note ?? `${created.name} ka ${chained.amount} udhaar`,
        });
        nextActions = [built.action];
        replyText = `${created.name} jod diya. ${built.action.replyText}`;
        replySpeech = `${created.name} जोड़ दिया। ${built.speech}`;
      }
      break;
    }

    case "add_vendor": {
      const name = String(edits.name ?? p.name ?? "").trim();
      if (!name) throw badRequest("NAME_REQUIRED", "Vendor name is required");
      let phone = String(p.phone ?? "");
      if (typeof edits.phone === "string" && edits.phone.trim()) {
        const parsed = parsePhoneNumber(edits.phone);
        if (!parsed.found || !parsed.valid) {
          throw badRequest("INVALID_PHONE", parsed.found ? parsed.reason : "Invalid phone number");
        }
        phone = parsed.dbPhone;
      }
      const leadDays = typeof edits.leadDays === "number" ? edits.leadDays : Number(p.leadDays ?? 2);
      const language = (p.language === "mr" || p.language === "en" ? p.language : "hi") as "hi" | "mr" | "en";
      const vendor = await createVendor(merchant.id, { name, phone: phone || null, language, leadDays });

      const linkedItems = Array.isArray(p.linkedItems) ? (p.linkedItems as Array<{ itemId: string; name: string }>) : [];
      const linkedRestores = await linkItemsToVendor(merchant.id, vendor.id, linkedItems.map((i) => i.itemId));
      if (linkedItems.length) {
        emitToMerchant(merchant.id, "inventory:updated", { action: "vendor_linked", itemIds: linkedItems.map((i) => i.itemId) });
      }
      scheduleRagReindex(merchant.id, { vendorId: vendor.id, itemIds: linkedItems.map((i) => i.itemId) });
      executed = { kind: "add_vendor", vendor, linkedItems };
      lastExec = {
        kind: "add_vendor",
        refId: vendor.id,
        label: `Vendor ${vendor.name}`,
        at: new Date().toISOString(),
        meta: { linkedRestores },
      };
      replyText = `Vendor "${vendor.name}" jod diya gaya${linkedItems.length ? ` (${linkedItems.map((i) => i.name).join(", ")} linked)` : ""}.`;
      replySpeech = `सप्लायर ${vendor.name} जोड़ दिया गया।`;
      break;
    }

    case "update_contact": {
      const entity = p.entity === "vendor" ? "vendor" : "customer";
      const entityId = String(p.entityId);
      let newPhone = String(p.newPhone ?? "");
      if (typeof edits.phone === "string" && edits.phone.trim()) {
        const parsed = parsePhoneNumber(edits.phone);
        if (!parsed.found || !parsed.valid) {
          throw badRequest("INVALID_PHONE", parsed.found ? parsed.reason : "Invalid phone number");
        }
        newPhone = parsed.dbPhone;
      }
      if (entity === "vendor") {
        const updated = await updateVendor(merchant.id, entityId, { phone: newPhone });
        scheduleRagReindex(merchant.id, { vendorId: entityId });
        executed = { kind: "update_contact", entity, vendor: updated };
      } else {
        const updated = await updateCustomerContact(merchant.id, entityId, { phone: newPhone });
        scheduleRagReindex(merchant.id, { customerId: entityId });
        executed = { kind: "update_contact", entity, customer: updated };
      }
      lastExec = {
        kind: "update_contact",
        refId: entityId,
        label: `${p.name} phone updated`,
        at: new Date().toISOString(),
        meta: { entity, previousPhone: p.previousPhone ?? null },
      };
      replyText = `${p.name} ka number ${formatPhoneGroups(newPhone)} update ho gaya.`;
      replySpeech = `${p.name} का नंबर बदल दिया गया।`;
      break;
    }

    case "udhaar_reminder": {
      if (p.all === true) {
        const res = await remindAll(merchant);
        emitToMerchant(merchant.id, "proposal:updated", { status: "sent", type: "udhaar_reminder" });
        executed = { kind: "udhaar_reminder_all", ...res };
        lastExec = {
          kind: "proposals_bulk",
          refId: res.proposalIds[0] ?? "",
          label: `${res.count} reminders`,
          at: new Date().toISOString(),
          meta: { proposalIds: res.proposalIds },
        };
        replyText = `${res.count} grahakon ko WhatsApp reminder bhej diya. Wapas lene ke liye 'wapas karo' boliye.`;
        replySpeech = `${res.count} ग्राहकों को रिमाइंडर भेज दिया।`;
        break;
      }

      const customerId = String(p.customerId);
      const amount = typeof edits.amount === "number" && edits.amount > 0 ? edits.amount : Number(p.amount);
      const customAmount = typeof edits.amount === "number" && edits.amount > 0 ? edits.amount : (typeof p.customAmount === "number" ? p.customAmount : undefined);
      const messageText = typeof edits.message === "string" && edits.message.trim() ? edits.message.trim() : String(p.message);
      const { proposal } = await createProposalWithMeta({
        merchantId: merchant.id,
        type: "udhaar_reminder",
        customerId,
        reason: `${formatRupees(amount)} baaki, ${Number(p.daysOverdue ?? 0)} din se`,
        priority: amount * Math.max(1, Number(p.daysOverdue ?? 1)),
        createdBy: "merchant",
        allowResend: true,
        payload: {
          amount,
          ...(customAmount ? { custom_amount: customAmount } : {}),
          days_overdue: Number(p.daysOverdue ?? 0),
          message: messageText,
          template: p.template,
          template_language: p.template_language ?? "hi",
          values: { amount, days: Number(p.daysOverdue ?? 0) },
        },
      });
      const approved = await approveProposal(merchant, proposal.id, {
        ...(typeof edits.message === "string" ? { message: messageText } : {}),
        ...(customAmount ? { amount: customAmount } : {}),
      });
      await recordVoiceAudit(merchant.id, "proposal_approved_voice", "proposal", approved.proposal.id, { detail: "approved via voice" });
      emitToMerchant(merchant.id, "proposal:updated", { proposalId: approved.proposal.id, status: approved.proposal.status, type: "udhaar_reminder" });
      executed = { kind: "udhaar_reminder", ...approved };
      lastExec = {
        kind: "proposal",
        refId: approved.proposal.id,
        label: `${p.customerName} reminder`,
        at: new Date().toISOString(),
      };
      replyText = `Theek hai, ${p.customerName} ji ko reminder bhej diya. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `ठीक है, ${p.customerName} जी को रिमाइंडर भेज दिया।`;
      break;
    }

    case "payment_followup": {
      const amount = typeof edits.amount === "number" && edits.amount > 0 ? edits.amount : Number(p.amount);
      const prop = await createPaymentFollowup(merchant, {
        amount,
        customerName: typeof p.customerName === "string" ? p.customerName : undefined,
        customerId: typeof p.customerId === "string" ? p.customerId : undefined,
        phone: typeof p.recipientPhone === "string" ? p.recipientPhone : undefined,
      });
      const messageEdit = typeof edits.message === "string" && edits.message.trim() ? edits.message.trim() : undefined;
      const approved = await approveProposal(merchant, prop.id, {
        ...(messageEdit ? { message: messageEdit } : {}),
        ...(typeof edits.amount === "number" ? { amount: edits.amount } : {}),
      });
      await recordVoiceAudit(merchant.id, "proposal_approved_voice", "proposal", approved.proposal.id, { detail: "approved via voice" });
      emitToMerchant(merchant.id, "proposal:updated", { proposalId: approved.proposal.id, status: approved.proposal.status, type: "payment_followup" });
      executed = { kind: "payment_followup", ...approved };
      lastExec = {
        kind: "proposal",
        refId: approved.proposal.id,
        label: `${p.customerName} payment followup`,
        at: new Date().toISOString(),
      };
      replyText = `Theek hai, ${p.customerName} ji ko payment reminder bhej diya. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `ठीक है, ${p.customerName} जी को पेमेंट रिमाइंडर भेज दिया।`;
      break;
    }

    case "vendor_order": {
      const orders = Array.isArray(p.orders) ? (p.orders as Array<{
        vendorId: string;
        vendorName: string;
        deliverBy?: string;
        total: number;
        message: string;
        items: Array<{ itemId: string; name: string; qty: number; unit: string; packSize: number; unitCost: number; cost: number }>;
      }>) : [];
      if (!orders.length) throw badRequest("EMPTY_ORDER", "No order lines to send");

      const approvedIds: string[] = [];
      const approvedProposals = [];
      const today = istDate();
      for (const ord of orders) {
        const orderLines = ord.items.map((it) => ({
          item_id: it.itemId,
          name: it.name,
          qty: it.qty,
          unit: it.unit,
          pack_size: it.packSize,
          unit_cost: it.unitCost,
          cost: it.cost,
          kind: "manual" as const,
        }));
        const deliverBy = ord.deliverBy ?? addDays(today, 2);
        const messageText = typeof edits.message === "string" && orders.length === 1 ? edits.message.trim() : ord.message;
        const prop = await createProposal({
          merchantId: merchant.id,
          type: "restock_order",
          supplierId: ord.vendorId,
          reason: `${ord.vendorName} ko ${orderLines.length} item (${formatRupees(ord.total)})`,
          priority: Math.round(ord.total),
          createdBy: "merchant",
          allowResend: true,
          payload: {
            supplier: ord.vendorName,
            items: orderLines,
            total: ord.total,
            estimated_cost: ord.total,
            festival: null,
            orderBy: today,
            deliver_by: deliverBy,
            message: messageText,
            preview_message: ord.message,
          },
        });
        const approved = await approveProposal(merchant, prop.id, typeof edits.message === "string" && orders.length === 1 ? { message: messageText } : {});
        await recordVoiceAudit(merchant.id, "proposal_approved_voice", "proposal", approved.proposal.id, { detail: "approved via voice" });
        emitToMerchant(merchant.id, "proposal:updated", { proposalId: approved.proposal.id, status: approved.proposal.status, type: "restock_order" });
        approvedIds.push(approved.proposal.id);
        approvedProposals.push(approved.proposal);
      }

      emitToMerchant(merchant.id, "stock:updated", { proposalId: approvedIds[0], items: [] });
      executed = { kind: "vendor_order", proposalIds: approvedIds, proposals: approvedProposals };
      lastExec = approvedIds.length === 1
        ? { kind: "proposal", refId: approvedIds[0]!, label: `${orders[0]!.vendorName} order`, at: new Date().toISOString() }
        : { kind: "proposals_bulk", refId: approvedIds[0]!, label: `${approvedIds.length} vendor orders`, at: new Date().toISOString(), meta: { proposalIds: approvedIds } };
      replyText = `Theek hai, ${orders.map((o) => o.vendorName).join(", ")} ko WhatsApp order bhej diya. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `ठीक है, ऑर्डर भेज दिया।`;
      break;
    }

    case "proposal_approve":
    case "proposal_edit": {
      const proposalId = String(p.proposalId);
      const proposalEdits = (p.edits ?? {}) as Record<string, unknown>;
      const mergedEdits = { ...proposalEdits, ...edits };
      const approved = await approveProposal(merchant, proposalId, mergedEdits as never);
      await recordVoiceAudit(merchant.id, "proposal_approved_voice", "proposal", proposalId, { detail: "approved via voice" });
      emitToMerchant(merchant.id, "proposal:updated", {
        proposalId: approved.proposal.id,
        status: approved.proposal.status,
        type: approved.proposal.type,
      });
      executed = { kind: "proposal", ...approved };
      lastExec = { kind: "proposal", refId: proposalId, label: approved.proposal.title, at: new Date().toISOString() };
      const targetName = approved.proposal.customer?.name ?? approved.proposal.supplier?.name ?? "";
      replyText = targetName
        ? `Theek hai, ${targetName} ji wala kaam bhej diya. Wapas lene ke liye 'wapas karo' boliye.`
        : `Theek hai, sujhav bhej diya. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `ठीक है, भेज दिया।`;
      break;
    }

    case "proposal_bulk_approve": {
      const ids = Array.isArray(p.proposalIds) ? (p.proposalIds as string[]) : [];
      const approvedIds: string[] = [];
      for (const id of ids) {
        try {
          const res = await approveProposal(merchant, id);
          await recordVoiceAudit(merchant.id, "proposal_approved_voice", "proposal", id, { detail: "approved via voice (bulk)" });
          emitToMerchant(merchant.id, "proposal:updated", { proposalId: res.proposal.id, status: res.proposal.status, type: res.proposal.type });
          approvedIds.push(id);
        } catch {
          // Skip proposals that are no longer pending
        }
      }
      executed = { kind: "proposals_bulk", count: approvedIds.length, proposalIds: approvedIds };
      lastExec = {
        kind: "proposals_bulk",
        refId: approvedIds[0] ?? "",
        label: `${approvedIds.length} suggestions`,
        at: new Date().toISOString(),
        meta: { proposalIds: approvedIds },
      };
      replyText = `Theek hai, ${approvedIds.length} sujhav bhej diye. Wapas lene ke liye 'wapas karo' boliye.`;
      replySpeech = `ठीक है, ${approvedIds.length} सुझाव भेज दिए।`;
      break;
    }

    default:
      throw badRequest("UNSUPPORTED_DRAFT", `Unsupported draft type: ${draft.type}`);
  }

  await markDraftStatus(merchant.id, draft.id, "confirmed", executed);
  await updateSession(merchant.id, draft.sessionId, {
    pendingDraftId: nextActions?.[0]?.draft?.id ?? null,
    lastExecuted: lastExec,
    ...(nextActions ? {} : { chainedNext: null }),
  });

  return {
    draftId: draft.id,
    type: draft.type,
    status: "confirmed",
    executed,
    replyText,
    replySpeech,
    ...(nextActions ? { nextActions } : {}),
  };
}

export async function cancelDraft(merchant: MerchantContext, draftId: string) {
  const draft = await loadDraftById(merchant.id, draftId);
  if (!draft) throw notFound("Draft");
  if (draft.status !== "pending") throw conflict("DRAFT_NOT_PENDING", `Draft is already ${draft.status}`);
  await markDraftStatus(merchant.id, draft.id, "cancelled");
  await updateSession(merchant.id, draft.sessionId, { pendingDraftId: null, lastQuestion: null, chainedNext: null });
  return {
    draftId: draft.id,
    type: draft.type,
    status: "cancelled" as const,
    replyText: "Theek hai, cancel kar diya.",
    replySpeech: "ठीक है, रद्द कर दिया।",
  };
}

export async function undoLastAction(merchant: MerchantContext, sessionId?: string | null) {
  let targetSession = sessionId ? await loadSession(merchant.id, sessionId) : undefined;
  let lastExec = targetSession?.lastExecuted ?? null;

  if (!lastExec) {
    // Fallback to latest confirmed draft for this merchant within 10 minutes
    const [row] = await getDb()<{ session_id: string; id: string; type: string; executed_ref: Record<string, unknown> | null }[]>`
      select session_id, id, type, executed_ref from agent_drafts
      where merchant_id = ${merchant.id} and status = 'confirmed' and updated_at > now() - interval '10 minutes'
      order by updated_at desc limit 1`;
    if (row) {
      targetSession = await loadSession(merchant.id, row.session_id);
      lastExec = targetSession?.lastExecuted ?? null;
    }
  }

  if (!lastExec) {
    return {
      undone: false as const,
      replyText: "Abhi wapas lene ke liye koi haal ka kaam nahi hai.",
      replySpeech: "अभी वापस लेने के लिए कोई हाल का काम नहीं है।",
    };
  }

  let result: Record<string, unknown> = {};
  let replyText = "Theek hai, pichhla kaam wapas le liya.";
  let replySpeech = "ठीक है, पिछला काम वापस ले लिया।";

  switch (lastExec.kind) {
    case "khata_entry": {
      const r = await undoKhataEntry(merchant.id, lastExec.refId);
      emitToMerchant(merchant.id, "khata:updated", {
        customerId: r.entry.customerId,
        balance: r.newBalance,
        entryId: r.entry.id,
        undone: true,
      });
      result = r;
      replyText = `Khata entry wapas le li. Balance ab ${formatRupees(r.newBalance)} hai.`;
      replySpeech = `खाता एंट्री वापस ले ली।`;
      break;
    }
    case "cash_sale": {
      result = await undoCashSale(merchant.id, lastExec.refId);
      replyText = "Cash sale wapas le li, stock aur galla theek kar diya.";
      replySpeech = "नकद बिक्री वापस ले ली।";
      break;
    }
    case "stock_adjust": {
      const origDelta = Number(lastExec.meta?.delta ?? 0);
      if (origDelta !== 0) {
        const inv = await adjustInventory(merchant.id, { itemId: lastExec.refId, delta: -origDelta, reason: "correction" });
        result = inv;
        replyText = `${inv.name} ka stock wapas ${inv.stock} ${inv.unit} kar diya.`;
        replySpeech = `स्टॉक वापस कर दिया।`;
      }
      break;
    }
    case "price_update": {
      const old = lastExec.meta?.oldSellPrice;
      const item = typeof old === "number" && old > 0
        ? await updateItemSellPrice(merchant.id, lastExec.refId, old, "voice_undo")
        : await updateInventoryItem(merchant.id, lastExec.refId, { sellPrice: null });
      result = item;
      replyText = item.sellPrice !== null
        ? `${item.name} ka rate wapas ${formatRupees(item.sellPrice)}/${item.unit} kar diya.`
        : `${item.name} ka rate hata diya (pehle set nahi tha).`;
      replySpeech = `${item.name} का रेट पहले जैसा कर दिया।`;
      break;
    }
    case "stock_receive": {
      const u = await undoStockReceive(merchant.id, lastExec.refId);
      result = u;
      replyText = `${u.item.name} ka stock receive wapas le liya (stock ${u.item.stock} ${u.item.unit}, purana rate restore ho gaya).`;
      replySpeech = `${u.item.name} का स्टॉक और भाव पहले जैसा कर दिया।`;
      break;
    }
    case "proposal": {
      const r = await undoProposal(merchant.id, lastExec.refId);
      emitToMerchant(merchant.id, "proposal:updated", { proposalId: r.proposal.id, status: r.proposal.status, type: r.proposal.type });
      result = r;
      const notice = (r.undo?.details as { notice?: string } | undefined)?.notice;
      replyText = notice ? `Wapas liya: ${notice}.` : "Theek hai, bheja gaya message/order wapas le liya.";
      replySpeech = "ठीक है, वापस ले लिया।";
      break;
    }
    case "proposals_bulk": {
      const ids = Array.isArray(lastExec.meta?.proposalIds) ? (lastExec.meta!.proposalIds as string[]) : [];
      const undone: string[] = [];
      for (const id of ids) {
        try {
          const r = await undoProposal(merchant.id, id);
          emitToMerchant(merchant.id, "proposal:updated", { proposalId: r.proposal.id, status: r.proposal.status, type: r.proposal.type });
          undone.push(id);
        } catch {
          // ignore
        }
      }
      result = { undone };
      replyText = `${undone.length} sujhav wapas le liye.`;
      replySpeech = `${undone.length} सुझाव वापस ले लिए।`;
      break;
    }
    case "add_customer": {
      const r = await softDeleteCustomerIfUnused(merchant.id, lastExec.refId);
      if (!r.deleted) throw conflict("CANNOT_UNDO_CUSTOMER", r.reason);
      scheduleRagReindex(merchant.id, {});
      result = r;
      replyText = `${lastExec.label} hata diya gaya.`;
      replySpeech = `कस्टमर हटा दिया गया।`;
      break;
    }
    case "add_vendor": {
      const restores = Array.isArray(lastExec.meta?.linkedRestores)
        ? (lastExec.meta!.linkedRestores as Array<{ itemId: string; previousVendorId: string | null }>)
        : [];
      const r = await softDeleteVendorIfUnused(merchant.id, lastExec.refId, restores);
      if (!r.deleted) throw conflict("CANNOT_UNDO_VENDOR", r.reason);
      scheduleRagReindex(merchant.id, {});
      result = r;
      replyText = `${lastExec.label} hata diya gaya.`;
      replySpeech = `सप्लायर हटा दिया गया।`;
      break;
    }
    case "update_contact": {
      const prevPhone = (lastExec.meta?.previousPhone as string | null | undefined) ?? null;
      if (lastExec.meta?.entity === "vendor") {
        result = await updateVendor(merchant.id, lastExec.refId, { phone: prevPhone });
      } else {
        result = await updateCustomerContact(merchant.id, lastExec.refId, { phone: prevPhone });
      }
      replyText = "Phone number wapas pehle jaisa kar diya.";
      replySpeech = "फ़ोन नंबर पहले जैसा कर दिया।";
      break;
    }
  }

  if (targetSession) {
    await updateSession(merchant.id, targetSession.id, { lastExecuted: null });
  }
  return { undone: true as const, kind: lastExec.kind, label: lastExec.label, replyText, replySpeech, result };
}
