/**
 * Part 4: Accept / Reject / Edit Copilot Suggestions (proposals) by voice.
 * Priority for implicit "haan" / "nahi":
 *   1. Pending agent draft in session (handled before this module)
 *   2. context.focusedProposalId from the app
 *   3. session.offeredProposals (if length === 1, use it; if > 1, ask "Kaunsa?" with chips)
 *   4. Explicit reference ("pehla", "doosra", "Deepak wala", "restock wala", "sab bhej do")
 */
import { logAudit } from "../../lib/audit";
import { getDb } from "../../lib/db";
import type { MerchantContext } from "../../lib/merchant";
import { emitToMerchant } from "../../lib/realtime";
import { getCustomerDue } from "../khata";
import { draftMessage, LINK_PREVIEW, renderMessage, rupees } from "../messages";
import { lintOutgoingMessage } from "../messages/lint";
import { toLatinKey } from "../names";
import { approveProposal, getProposal, listProposals, rejectProposal, type ProposalView } from "../proposals";
import { createAgentDraft, updateSession, type AgentSessionRecord, type OfferedProposal } from "./sessions";
import type { AgentActionResult, AgentResult, DraftView, VoiceRequestContext } from "./types";

function toOffer(p: ProposalView, index: number, readAloud = false): OfferedProposal {
  return {
    index,
    proposalId: p.id,
    type: p.type,
    category: p.category,
    title: p.title,
    customerName: p.customer?.name ?? null,
    supplierName: p.supplier?.name ?? null,
    amount: p.preview.amount ?? p.preview.offerAmount ?? (typeof p.payload.total === "number" ? p.payload.total : null),
    readAloud,
  };
}

function shortProposalHindi(p: ProposalView): string {
  const amt = p.preview.amount ?? p.preview.offerAmount ?? (typeof p.payload.total === "number" ? p.payload.total : null);
  if (p.type === "udhaar_reminder") {
    return `${p.customer?.name ?? "Customer"} ji ko ${amt ? rupees(amt) : ""} ka reminder`;
  }
  if (p.type === "payment_followup") {
    return `${p.customer?.name ?? "Customer"} ji ko ${amt ? rupees(amt) : ""} ka payment follow-up`;
  }
  if (p.type === "restock_order") {
    const items = Array.isArray(p.preview.items) ? (p.preview.items as Array<{ name: string; qty: number; unit?: string }>) : [];
    const first = items[0] ? `${items[0].name} (${items[0].qty} ${items[0].unit ?? ""})`.trim() : "stock";
    return `${p.supplier?.name ?? "Vendor"} ko ${first} ka order${amt ? ` (${rupees(amt)})` : ""}`;
  }
  return p.title;
}

const ORDINALS: Array<{ words: string[]; index: number }> = [
  { words: ["first", "1", "pehla", "pahla", "pehle", "pahila", "ek number"], index: 1 },
  { words: ["second", "2", "doosra", "dusra", "doosre", "dusre", "do number"], index: 2 },
  { words: ["third", "3", "teesra", "tisra", "teesre", "tisre", "teen number"], index: 3 },
];

export async function listPendingProposalsForVoice(
  merchant: MerchantContext,
  session: AgentSessionRecord,
): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const pending = await listProposals(merchant.id, { status: "pending", limit: 3 });
  if (!pending.length) {
    await updateSession(merchant.id, session.id, { offeredProposals: null, lastQuestion: null });
    return {
      action: {
        type: "proposal_list",
        status: "done",
        replyText: "Abhi koi pending sujhav nahi hai. Sab kaam complete hai!",
        data: { proposals: [] },
      },
      legacy: { kind: "done", data: { proposals: [] } },
      speech: "अभी कोई पेंडिंग सुझाव नहीं है।",
    };
  }

  const offers = pending.map((p, idx) => toOffer(p, idx + 1, true));
  await updateSession(merchant.id, session.id, { offeredProposals: offers, lastQuestion: null });

  const labels = ["Pehla", "Doosra", "Teesra"];
  const parts = pending.map((p, i) => `${labels[i] ?? `${i + 1}.`}: ${shortProposalHindi(p)}.`);
  const replyText = `${pending.length} sujhav hain. ${parts.join(" ")}`;
  const speech = `${pending.length} सुझाव हैं। ${parts[0]}`;

  return {
    action: {
      type: "proposal_list",
      status: "done",
      replyText,
      replySpeech: speech,
      data: {
        proposals: pending,
        offers,
        focusedProposalId: pending[pending.length - 1]!.id,
      },
    },
    legacy: { kind: "done", data: { proposals: pending } },
    speech,
  };
}

async function resolveTargetProposals(
  merchantId: string,
  session: AgentSessionRecord,
  ref: string | undefined,
  context?: VoiceRequestContext,
): Promise<
  | { kind: "single"; proposal: ProposalView; readAloud: boolean }
  | { kind: "all"; proposals: ProposalView[] }
  | { kind: "ambiguous"; offers: OfferedProposal[]; proposals: ProposalView[] }
  | { kind: "none" }
> {
  const pending = await listProposals(merchantId, { status: "pending", limit: 20 });
  if (!pending.length) return { kind: "none" };

  const cleanRef = ref ? toLatinKey(ref).trim() : "";
  const sessionOffers = session.offeredProposals ?? [];
  const offerById = new Map(sessionOffers.map((o) => [o.proposalId, o]));

  if (cleanRef && /\b(all|sab|sabko|sabhi|saare|sare|every)\b/.test(cleanRef)) {
    return { kind: "all", proposals: pending };
  }

  // Ordinal match against sessionOffers first, else pending list
  for (const ord of ORDINALS) {
    if (cleanRef && ord.words.some((w) => cleanRef === w || cleanRef.includes(w))) {
      const matchOffer = sessionOffers.find((o) => o.index === ord.index);
      const target = matchOffer
        ? pending.find((p) => p.id === matchOffer.proposalId)
        : pending[ord.index - 1];
      if (target) return { kind: "single", proposal: target, readAloud: Boolean(offerById.get(target.id)?.readAloud) };
    }
  }

  // Category / entity name match ("Deepak wala reminder", "Gupta Traders wala order", "restock wala")
  if (cleanRef && !/^(this|ye|yeh|isko|use|usko)$/.test(cleanRef)) {
    if (/\b(restock|order|stock|mangwa)\b/.test(cleanRef) && !/\b(reminder|udhaar|payment)\b/.test(cleanRef)) {
      const restockMatches = pending.filter((p) => p.type === "restock_order");
      if (restockMatches.length === 1) {
        const p = restockMatches[0]!;
        return { kind: "single", proposal: p, readAloud: Boolean(offerById.get(p.id)?.readAloud) };
      }
      if (restockMatches.length > 1) {
        return {
          kind: "ambiguous",
          proposals: restockMatches.slice(0, 3),
          offers: restockMatches.slice(0, 3).map((p, idx) => toOffer(p, idx + 1, Boolean(offerById.get(p.id)?.readAloud))),
        };
      }
    }

    const nameMatches = pending.filter((p) => {
      const cname = toLatinKey(p.customer?.name ?? "");
      const sname = toLatinKey(p.supplier?.name ?? "");
      const refTokens = cleanRef.split(/\s+/).filter((t) => t.length >= 3 && !["wala", "wali", "wale", "ka", "ki", "ko", "reminder", "order", "message"].includes(t));
      return refTokens.some((tok) => (cname && cname.includes(tok)) || (sname && sname.includes(tok)));
    });
    if (nameMatches.length === 1) {
      const p = nameMatches[0]!;
      return { kind: "single", proposal: p, readAloud: Boolean(offerById.get(p.id)?.readAloud) };
    }
    if (nameMatches.length > 1) {
      return {
        kind: "ambiguous",
        proposals: nameMatches.slice(0, 3),
        offers: nameMatches.slice(0, 3).map((p, idx) => toOffer(p, idx + 1, Boolean(offerById.get(p.id)?.readAloud))),
      };
    }
  }

  // Priority 2: context.focusedProposalId
  if (context?.focusedProposalId) {
    const focused = pending.find((p) => p.id === context.focusedProposalId);
    if (focused) {
      return { kind: "single", proposal: focused, readAloud: true };
    }
  }

  // Priority 3: session.offeredProposals
  if (sessionOffers.length === 1) {
    const target = pending.find((p) => p.id === sessionOffers[0]!.proposalId);
    if (target) return { kind: "single", proposal: target, readAloud: Boolean(sessionOffers[0]!.readAloud) };
  }
  if (sessionOffers.length > 1) {
    const valid = sessionOffers
      .map((o) => pending.find((p) => p.id === o.proposalId))
      .filter((p): p is ProposalView => Boolean(p));
    if (valid.length === 1) return { kind: "single", proposal: valid[0]!, readAloud: Boolean(offerById.get(valid[0]!.id)?.readAloud) };
    if (valid.length > 1) {
      return {
        kind: "ambiguous",
        proposals: valid.slice(0, 3),
        offers: valid.slice(0, 3).map((p, i) => toOffer(p, i + 1, Boolean(offerById.get(p.id)?.readAloud))),
      };
    }
  }

  // No focus and no single offer -> ask with top 3 pending proposals
  const top = pending.slice(0, 3);
  return {
    kind: "ambiguous",
    proposals: top,
    offers: top.map((p, i) => toOffer(p, i + 1, false)),
  };
}

export async function approveProposalDirect(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  proposal: ProposalView,
  edits: Record<string, unknown> = {},
): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const res = await approveProposal(merchant, proposal.id, edits as never);
  await logAudit(merchant.id, "merchant", "proposal_approved_voice", "proposal", proposal.id, {
    type: proposal.type,
    detail: "approved via voice",
  });
  emitToMerchant(merchant.id, "proposal:updated", {
    proposalId: res.proposal.id,
    status: res.proposal.status,
    type: res.proposal.type,
  });
  await updateSession(merchant.id, session.id, {
    offeredProposals: null,
    lastQuestion: null,
    lastExecuted: {
      kind: "proposal",
      refId: res.proposal.id,
      label: res.proposal.title,
      at: new Date().toISOString(),
    },
  });

  const name = res.proposal.customer?.name ?? res.proposal.supplier?.name ?? "";
  const what = res.proposal.type === "restock_order" ? "order" : "reminder";
  const replyText = name
    ? `Theek hai, ${name} ji ko ${what} bhej diya. Wapas lene ke liye 'wapas karo' boliye.`
    : `Theek hai, sujhav bhej diya. Wapas lene ke liye 'wapas karo' boliye.`;
  const speech = name ? `ठीक है, ${name} जी को ${what === "order" ? "ऑर्डर" : "रिमाइंडर"} भेज दिया।` : `ठीक है, भेज दिया।`;

  return {
    action: {
      type: "proposal_approve",
      status: "done",
      replyText,
      replySpeech: speech,
      data: { proposal: res.proposal, execution: res.execution, approvedViaVoice: true },
    },
    legacy: { kind: "done", data: { proposal: res.proposal, execution: res.execution } },
    speech,
  };
}

export async function handleProposalApproveVoice(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  ref: string | undefined,
  context?: VoiceRequestContext,
): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const resolved = await resolveTargetProposals(merchant.id, session, ref, context);
  if (resolved.kind === "none") {
    return {
      action: { type: "proposal_approve", status: "done", replyText: "Abhi koi pending sujhav nahi hai." },
      legacy: { kind: "done" },
      speech: "अभी कोई पेंडिंग सुझाव नहीं है।",
    };
  }

  if (resolved.kind === "all") {
    const total = resolved.proposals.reduce((s, p) => {
      const amt = p.preview.amount ?? p.preview.offerAmount ?? (typeof p.payload.total === "number" ? p.payload.total : 0);
      return s + Number(amt || 0);
    }, 0);
    const preview = {
      count: resolved.proposals.length,
      total,
      titles: resolved.proposals.map((p) => p.title),
    };
    const draft = await createAgentDraft({
      merchantId: merchant.id,
      sessionId: session.id,
      type: "proposal_bulk_approve",
      payload: { proposalIds: resolved.proposals.map((p) => p.id), count: resolved.proposals.length, total },
      preview,
    });
    const replyText = `${resolved.proposals.length} sujhav (kul ${rupees(total)}) bhejun? Haan boliye.`;
    const speech = `${resolved.proposals.length} सुझाव भेजूँ? हाँ बोलिए।`;
    const draftView: DraftView = {
      id: draft.id,
      type: "proposal_bulk_approve",
      title: "Approve All Suggestions",
      preview,
      editableFields: [],
      warnings: [],
    };
    return {
      action: { type: "proposal_approve", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
      legacy: { kind: "draft", draft: draftView },
      speech,
    };
  }

  if (resolved.kind === "ambiguous") {
    await updateSession(merchant.id, session.id, {
      offeredProposals: resolved.offers,
      lastQuestion: { kind: "proposal_disambiguate", mode: "approve", offers: resolved.offers },
    });
    const question = `Kaunsa? ${resolved.offers.map((o) => `${o.index}) ${o.title}`).join(" ")}`;
    return {
      action: {
        type: "proposal_approve",
        status: "needs_info",
        replyText: question,
        question,
        chips: resolved.offers.map((o) => ({ label: `${o.index}) ${o.title}`, value: `${o.index}` })),
        data: { proposals: resolved.proposals },
      },
      legacy: { kind: "needs_input", missing: "customer" },
      speech: "कौन सा सुझाव भेजना है?",
    };
  }

  const p = resolved.proposal;
  // Safety rule: restock orders must be read aloud or shown in focus before voice approval
  if (p.type === "restock_order" && !resolved.readAloud) {
    const items = Array.isArray(p.preview.items) ? (p.preview.items as Array<{ name: string; qty: number; unit?: string }>) : [];
    const listText = items.map((i) => `${i.name} ${i.qty} ${i.unit ?? ""}`.trim()).join(", ");
    const total = typeof p.payload.total === "number" ? p.payload.total : Number(p.payload.estimated_cost ?? 0);
    const offer = toOffer(p, 1, true);
    await updateSession(merchant.id, session.id, { offeredProposals: [offer], lastQuestion: null });
    const draft = await createAgentDraft({
      merchantId: merchant.id,
      sessionId: session.id,
      type: "proposal_approve",
      payload: { proposalId: p.id },
      preview: { title: p.title, supplierName: p.supplier?.name, items, total, message: p.preview.message },
    });
    const replyText = `${p.supplier?.name ?? "Vendor"} ko order: ${listText} (Total ${rupees(total)}). Bhejun? Haan boliye.`;
    const speech = `${p.supplier?.name ?? "सप्लायर"} को ऑर्डर भेजूँ? हाँ बोलिए।`;
    const draftView: DraftView = {
      id: draft.id,
      type: "proposal_approve",
      title: "Restock Order",
      preview: draft.preview,
      editableFields: [],
      warnings: [],
    };
    return {
      action: { type: "proposal_approve", status: "needs_confirmation", replyText, replySpeech: speech, draft: draftView },
      legacy: { kind: "draft", draft: draftView },
      speech,
    };
  }

  return approveProposalDirect(merchant, session, p);
}

export async function handleProposalRejectVoice(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  ref: string | undefined,
  context?: VoiceRequestContext,
): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const resolved = await resolveTargetProposals(merchant.id, session, ref, context);
  if (resolved.kind === "none") {
    return {
      action: { type: "proposal_reject", status: "done", replyText: "Abhi koi pending sujhav nahi hai." },
      legacy: { kind: "done" },
      speech: "अभी कोई पेंडिंग सुझाव नहीं है।",
    };
  }
  if (resolved.kind === "ambiguous") {
    await updateSession(merchant.id, session.id, {
      offeredProposals: resolved.offers,
      lastQuestion: { kind: "proposal_disambiguate", mode: "reject", offers: resolved.offers },
    });
    const question = `Kaunsa hatana hai? ${resolved.offers.map((o) => `${o.index}) ${o.title}`).join(" ")}`;
    return {
      action: {
        type: "proposal_reject",
        status: "needs_info",
        replyText: question,
        question,
        chips: resolved.offers.map((o) => ({ label: `${o.index}) ${o.title}`, value: `reject:${o.index}` })),
      },
      legacy: { kind: "needs_input", missing: "customer" },
      speech: "कौन सा सुझाव हटाना है?",
    };
  }

  const targets = resolved.kind === "all" ? resolved.proposals : [resolved.proposal];
  for (const prop of targets) {
    await rejectProposal(merchant.id, prop.id, "rejected via voice");
    emitToMerchant(merchant.id, "proposal:updated", { proposalId: prop.id, status: "rejected", type: prop.type });
  }
  await updateSession(merchant.id, session.id, { offeredProposals: null, lastQuestion: null });
  const label = targets.length === 1 ? targets[0]!.title : `${targets.length} sujhav`;
  const replyText = `Theek hai, ${label} hata diya (nahi bheja).`;
  return {
    action: { type: "proposal_reject", status: "done", replyText, data: { rejectedIds: targets.map((t) => t.id) } },
    legacy: { kind: "done", data: { rejectedIds: targets.map((t) => t.id) } },
    speech: "ठीक है, रद्द कर दिया।",
  };
}

export async function handleProposalEditVoice(
  merchant: MerchantContext,
  session: AgentSessionRecord,
  input: { ref?: string; field?: string; value?: string | number; itemName?: string },
  context?: VoiceRequestContext,
): Promise<{ action: AgentActionResult; legacy: AgentResult; speech: string }> {
  const resolved = await resolveTargetProposals(merchant.id, session, input.ref, context);
  if (resolved.kind === "none") {
    return {
      action: { type: "proposal_edit", status: "done", replyText: "Edit karne ke liye koi pending sujhav nahi mila." },
      legacy: { kind: "done" },
      speech: "कोई पेंडिंग सुझाव नहीं मिला।",
    };
  }
  if (resolved.kind !== "single") {
    const offers = resolved.kind === "ambiguous" ? resolved.offers : resolved.proposals.slice(0, 3).map((p, i) => toOffer(p, i + 1));
    const question = `Kis sujhav mein badlav karna hai? ${offers.map((o) => `${o.index}) ${o.title}`).join(" ")}`;
    return {
      action: {
        type: "proposal_edit",
        status: "needs_info",
        replyText: question,
        question,
        chips: offers.map((o) => ({ label: `${o.index}) ${o.title}`, value: `${o.index}` })),
      },
      legacy: { kind: "needs_input", missing: "customer" },
      speech: "किस सुझाव में बदलाव करना है?",
    };
  }

  const prop = resolved.proposal;
  const numVal = typeof input.value === "number" ? input.value : Number(input.value);

  if ((prop.type === "udhaar_reminder" || prop.type === "payment_followup") && Number.isFinite(numVal) && numVal > 0) {
    const fullProp = await getProposal(merchant.id, prop.id);
    const custName = fullProp.customer?.name ?? String(fullProp.payload.customerName ?? "Customer");
    const custLang = (fullProp.payload.template_language === "mr" || fullProp.payload.template_language === "en"
      ? fullProp.payload.template_language
      : "hi") as "hi" | "mr" | "en";
    let dueDays = Number(fullProp.payload.days_overdue ?? 0);
    let custPhone: string | null = typeof fullProp.payload.phone === "string" ? fullProp.payload.phone : null;
    if (fullProp.customer?.id) {
      const due = await getCustomerDue(merchant.id, fullProp.customer.id);
      if (due.daysOverdue) dueDays = due.daysOverdue;
      const [cRow] = await getDb()<{ phone: string | null }[]>`select phone from customers where id = ${fullProp.customer.id}`;
      custPhone = cRow?.phone ?? custPhone;
    }

    const facts = { kind: prop.type as "udhaar_reminder" | "payment_followup", customerName: custName, shopName: merchant.shopName, language: custLang };
    const tpl = typeof fullProp.payload.template === "string" ? fullProp.payload.template : undefined;
    const drafted = tpl
      ? { template: tpl, message: renderMessage(tpl, { amount: numVal, days: dueDays, link: LINK_PREVIEW }, custLang) }
      : await draftMessage(facts, { amount: numVal, days: dueDays, link: LINK_PREVIEW });
    const lint = lintOutgoingMessage({
      kind: prop.type,
      text: drafted.message,
      language: custLang,
      recipientName: custName,
      recipientPhone: custPhone,
      shopName: merchant.shopName,
      amount: numVal,
      days: dueDays,
    });
    const finalMsg = lint.ok
      ? drafted.message
      : renderMessage(
          (await draftMessage(facts, { amount: numVal, days: dueDays, link: LINK_PREVIEW })).template,
          { amount: numVal, days: dueDays, link: LINK_PREVIEW },
          custLang,
        );

    const preview = {
      title: fullProp.title,
      customerName: custName,
      amount: numVal,
      message: finalMsg,
      checked: lint.ok,
      allowlisted: lint.allowlisted,
    };
    const draft = await createAgentDraft({
      merchantId: merchant.id,
      sessionId: session.id,
      type: "proposal_edit",
      payload: { proposalId: prop.id, edits: { amount: numVal, message: finalMsg } },
      preview,
    });
    const draftView: DraftView = {
      id: draft.id,
      type: "proposal_edit",
      title: "Edited Reminder",
      preview,
      editableFields: [
        { key: "amount", label: "Amount (₹)", type: "number", value: numVal },
        { key: "message", label: "WhatsApp Message", type: "text", value: finalMsg },
      ],
      warnings: lint.note ? [lint.note] : [],
      lint,
    };
    const replyText = `${custName} ko ${rupees(numVal)} ka reminder bhejun? Haan boliye.`;
    return {
      action: { type: "proposal_edit", status: "needs_confirmation", replyText, draft: draftView },
      legacy: { kind: "draft", draft: draftView },
      speech: `${custName} को ${numVal} रुपये का रिमाइंडर भेजूँ?`,
    };
  }

  if (prop.type === "restock_order" && Number.isFinite(numVal) && numVal > 0) {
    const items = Array.isArray(prop.preview.items) ? (prop.preview.items as Array<{ item_id: string; name: string; qty: number; unit?: string }>) : [];
    const targetItem = input.itemName
      ? items.find((i) => toLatinKey(i.name).includes(toLatinKey(input.itemName!)))
      : items[0];
    if (!targetItem) {
      return {
        action: { type: "proposal_edit", status: "needs_info", replyText: "Is order mein yeh item nahi mila." },
        legacy: { kind: "needs_input", missing: "item" },
        speech: "इस ऑर्डर में यह आइटम नहीं मिला।",
      };
    }
    const editedItems = items.map((i) => ({ itemId: i.item_id, qty: i.item_id === targetItem.item_id ? Math.round(numVal) : i.qty }));
    const preview = {
      title: prop.title,
      supplierName: prop.supplier?.name,
      items: items.map((i) => ({ ...i, qty: i.item_id === targetItem.item_id ? Math.round(numVal) : i.qty })),
    };
    const draft = await createAgentDraft({
      merchantId: merchant.id,
      sessionId: session.id,
      type: "proposal_edit",
      payload: { proposalId: prop.id, edits: { items: editedItems } },
      preview,
    });
    const draftView: DraftView = {
      id: draft.id,
      type: "proposal_edit",
      title: "Edited Restock Order",
      preview,
      editableFields: [],
      warnings: [],
    };
    const replyText = `${targetItem.name} ${Math.round(numVal)} ${targetItem.unit ?? ""} karke order bhejun? Haan boliye.`;
    return {
      action: { type: "proposal_edit", status: "needs_confirmation", replyText, draft: draftView },
      legacy: { kind: "draft", draft: draftView },
      speech: `${targetItem.name} बदलकर ऑर्डर भेजूँ?`,
    };
  }

  return {
    action: { type: "proposal_edit", status: "needs_info", replyText: "Kya badalna hai? Naya amount ya quantity boliye." },
    legacy: { kind: "needs_input", missing: "amount" },
    speech: "क्या बदलना है? नई रकम या मात्रा बोलिए।",
  };
}
