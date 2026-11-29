/**
 * Comprehensive Voice Command Test Suite (Part 3 + Part 4E):
 *   npm run test:commands [-- --live-only | --mock-only | --no-seed | --category=khata | --pace=0]
 *
 * Runs 199 categorized cases in BOTH MOCK_LLM=false and MOCK_LLM=true modes against
 * a running API on freshly seeded data, plus 12 end-to-end multi-turn DB flows.
 */
import fs from "node:fs";
import path from "node:path";
import { createSql, type Sql } from "../apps/api/src/lib/db";
import { ensureDevAdminToken } from "./lib/envFile";
import { localApi, localBase, printTable, runNpm } from "./lib/runner";

type Flags = { mockPaytm: boolean; mockWhatsapp: boolean; mockVoice: boolean; mockLlm: boolean };

type CommandCase = {
  id: string;
  category: string;
  tag?: "demo-critical";
  text: string;
  expectedAction?: string;
  allowedActions?: string[];
  expectedStatus?: string;
  allowedStatuses?: string[];
  expectedActions?: string[];
  minActions?: number;
  expectedNavigate?: string;
  useFocusedProposal?: boolean;
  expectedData?: {
    itemMatch?: string;
    stock?: number;
    sellPrice?: number;
    scope?: string;
    balance?: number;
    status?: string;
    amount?: number;
    period?: string;
    hasUpiCash?: boolean;
    vendorName?: string;
    groupedPhone?: string;
  };
  expectedDraft?: {
    type?: string;
    amount?: number;
    entryType?: string;
    minItems?: number;
    targetStock?: number;
    delta?: number;
    unitCost?: number;
    phoneGrouped?: string;
    newPhoneGrouped?: string;
    whatsappConsent?: boolean;
    minLinkedItems?: number;
    leadDays?: number;
    lintOk?: boolean;
    minWarnings?: number;
  };
};

type ActionOut = {
  type: string;
  status: string;
  replyText: string;
  data?: Record<string, unknown>;
  draft?: {
    id: string;
    type: string;
    preview: Record<string, unknown>;
    warnings: string[];
    lint?: { ok: boolean; errors?: string[] };
  };
  question?: string;
  chips?: Array<{ label: string; value: string }>;
  navigateTo?: string;
};

type VoiceOut = {
  transcript: string;
  language: string;
  sessionId: string;
  actions: ActionOut[];
  intent: { intent: string; confidence: number };
  intentSource: "llm" | "fallback";
  llmError?: { kind: string; message: string };
  result: Record<string, unknown>;
  replyText: string;
  navigateTo?: string;
  timings: { sttMs: number; llmMs: number; actionMs: number; ttsMs: number; totalMs: number };
};

type CaseEval = {
  id: string;
  category: string;
  tag?: string;
  text: string;
  ok: boolean;
  reason?: string;
  source: string;
  ms: number;
};

type FlowEval = {
  name: string;
  ok: boolean;
  detail: string;
  ms: number;
};

const args = process.argv.slice(2);
const liveOnly = args.includes("--live-only");
const mockOnly = args.includes("--mock-only");
const noSeed = args.includes("--no-seed");
const catFilter = args.find((a) => a.startsWith("--category="))?.split("=")[1] ?? null;
const paceMs = Number(args.find((a) => a.startsWith("--pace="))?.split("=")[1] ?? 0);

const CASES_PATH = path.join(__dirname, "..", "apps", "api", "tests", "commands", "cases.json");

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

async function seedAndReindex(skipSeed: boolean): Promise<void> {
  if (skipSeed) return;
  const r = await runNpm("seed", ["--reset"]);
  if (r.code !== 0) throw new Error(`seed --reset failed:\n${r.output}`);
  const rx = await runNpm("rag:reindex");
  if (rx.code !== 0) console.warn(`Warning: rag:reindex failed:\n${rx.output}`);
}

async function callVoice(
  text: string,
  opts?: { sessionId?: string; context?: Record<string, unknown> },
): Promise<VoiceOut> {
  const res = await localApi<VoiceOut>("POST", "/voice/command", {
    text,
    tts: false,
    ...(opts?.sessionId ? { sessionId: opts.sessionId } : {}),
    ...(opts?.context ? { context: opts.context } : {}),
  });
  if (res.status !== 200 || !res.data) {
    throw new Error(`POST /voice/command failed (${res.status}): ${JSON.stringify(res.error ?? res.data)}`);
  }
  return res.data;
}

function evaluateCase(c: CommandCase, out: VoiceOut): { ok: boolean; reason?: string } {
  const actions = out.actions ?? [];
  const first = actions[0];
  if (!first) return { ok: false, reason: "empty actions array" };

  if (c.minActions && actions.length < c.minActions) {
    return { ok: false, reason: `expected >= ${c.minActions} actions, got ${actions.length} (${actions.map((a) => a.type).join(",")})` };
  }

  if (c.expectedActions) {
    const got = actions.map((a) => a.type);
    const matches = c.expectedActions.every((exp, idx) => got[idx] === exp);
    if (!matches) {
      return { ok: false, reason: `actions [${got.join(",")}] !== expected [${c.expectedActions.join(",")}]` };
    }
  }

  if (c.expectedAction && first.type !== c.expectedAction) {
    return { ok: false, reason: `action=${first.type}, expected=${c.expectedAction} (reply: ${first.replyText.slice(0, 60)})` };
  }

  if (c.allowedActions && !c.allowedActions.includes(first.type)) {
    return { ok: false, reason: `action=${first.type}, allowed=[${c.allowedActions.join(",")}]` };
  }

  if (c.expectedStatus && first.status !== c.expectedStatus) {
    return { ok: false, reason: `status=${first.status}, expected=${c.expectedStatus} (type=${first.type}, reply: ${first.replyText.slice(0, 70)})` };
  }

  if (c.allowedStatuses && !c.allowedStatuses.includes(first.status)) {
    return { ok: false, reason: `status=${first.status}, allowed=[${c.allowedStatuses.join(",")}]` };
  }

  if (c.expectedNavigate && first.navigateTo !== c.expectedNavigate && out.navigateTo !== c.expectedNavigate) {
    return { ok: false, reason: `navigateTo=${first.navigateTo ?? out.navigateTo}, expected=${c.expectedNavigate}` };
  }

  if (c.expectedData) {
    const d = (first.data ?? {}) as Record<string, unknown>;
    if (c.expectedData.scope && d.scope !== c.expectedData.scope) {
      return { ok: false, reason: `data.scope=${d.scope}, expected=${c.expectedData.scope}` };
    }
    if (c.expectedData.itemMatch) {
      const items = (Array.isArray(d.items) ? d.items : d.item ? [d.item] : []) as Array<{ name?: string; stock?: number; sellPrice?: number }>;
      const match = items.find((i) => (i.name ?? "").toLowerCase().includes(c.expectedData!.itemMatch!.toLowerCase()));
      if (!match) return { ok: false, reason: `item "${c.expectedData.itemMatch}" not found in data` };
      if (c.expectedData.stock !== undefined && Number(match.stock) !== c.expectedData.stock) {
        return { ok: false, reason: `stock=${match.stock}, expected=${c.expectedData.stock}` };
      }
      if (c.expectedData.sellPrice !== undefined && Number(match.sellPrice) !== c.expectedData.sellPrice) {
        return { ok: false, reason: `sellPrice=${match.sellPrice}, expected=${c.expectedData.sellPrice}` };
      }
    }
    if (c.expectedData.balance !== undefined && Number(d.balance) !== c.expectedData.balance) {
      return { ok: false, reason: `balance=${d.balance}, expected=${c.expectedData.balance}` };
    }
    if (c.expectedData.status && d.status !== c.expectedData.status) {
      return { ok: false, reason: `payment.status=${d.status}, expected=${c.expectedData.status}` };
    }
    if (c.expectedData.amount !== undefined && Number(d.amount) !== c.expectedData.amount) {
      return { ok: false, reason: `data.amount=${d.amount}, expected=${c.expectedData.amount}` };
    }
    if (c.expectedData.period && d.period !== c.expectedData.period) {
      return { ok: false, reason: `period=${d.period}, expected=${c.expectedData.period}` };
    }
    if (c.expectedData.hasUpiCash && (d.upi === undefined || d.cash === undefined)) {
      return { ok: false, reason: `missing upi/cash split on sales_query` };
    }
    if (c.expectedData.vendorName) {
      const v = d.vendor as { name?: string } | undefined;
      if (!v?.name?.toLowerCase().includes(c.expectedData.vendorName.toLowerCase())) {
        return { ok: false, reason: `vendor=${v?.name}, expected=${c.expectedData.vendorName}` };
      }
    }
    if (c.expectedData.groupedPhone) {
      const v = d.vendor as { groupedPhone?: string } | undefined;
      if (v?.groupedPhone !== c.expectedData.groupedPhone) {
        return { ok: false, reason: `groupedPhone=${v?.groupedPhone}, expected=${c.expectedData.groupedPhone}` };
      }
    }
  }

  if (c.expectedDraft) {
    const dr = first.draft;
    if (!dr) return { ok: false, reason: `missing draft object` };
    const p = dr.preview;
    if (c.expectedDraft.type && dr.type !== c.expectedDraft.type) {
      return { ok: false, reason: `draft.type=${dr.type}, expected=${c.expectedDraft.type}` };
    }
    if (c.expectedDraft.amount !== undefined && Math.round(Number(p.amount)) !== c.expectedDraft.amount) {
      return { ok: false, reason: `draft.amount=${p.amount}, expected=${c.expectedDraft.amount}` };
    }
    if (c.expectedDraft.entryType && p.entryType !== c.expectedDraft.entryType) {
      return { ok: false, reason: `draft.entryType=${p.entryType}, expected=${c.expectedDraft.entryType}` };
    }
    if (c.expectedDraft.minItems !== undefined) {
      const arr = Array.isArray(p.items) ? p.items : [];
      if (arr.length < c.expectedDraft.minItems) {
        return { ok: false, reason: `draft.items.length=${arr.length}, expected >= ${c.expectedDraft.minItems}` };
      }
    }
    if (c.expectedDraft.targetStock !== undefined && Number(p.targetStock) !== c.expectedDraft.targetStock) {
      return { ok: false, reason: `draft.targetStock=${p.targetStock}, expected=${c.expectedDraft.targetStock}` };
    }
    if (c.expectedDraft.delta !== undefined && Number(p.delta) !== c.expectedDraft.delta) {
      return { ok: false, reason: `draft.delta=${p.delta}, expected=${c.expectedDraft.delta}` };
    }
    if (c.expectedDraft.unitCost !== undefined && Math.round(Number(p.unitCost) * 100) / 100 !== c.expectedDraft.unitCost) {
      return { ok: false, reason: `draft.unitCost=${p.unitCost}, expected=${c.expectedDraft.unitCost}` };
    }
    if (c.expectedDraft.phoneGrouped && (p.groupedPhone ?? p.phoneGrouped) !== c.expectedDraft.phoneGrouped) {
      return { ok: false, reason: `draft.phoneGrouped=${p.groupedPhone ?? p.phoneGrouped}, expected=${c.expectedDraft.phoneGrouped}` };
    }
    if (c.expectedDraft.newPhoneGrouped && p.newPhoneGrouped !== c.expectedDraft.newPhoneGrouped) {
      return { ok: false, reason: `draft.newPhoneGrouped=${p.newPhoneGrouped}, expected=${c.expectedDraft.newPhoneGrouped}` };
    }
    if (c.expectedDraft.whatsappConsent !== undefined && p.whatsappConsent !== c.expectedDraft.whatsappConsent) {
      return { ok: false, reason: `draft.whatsappConsent=${p.whatsappConsent}, expected=${c.expectedDraft.whatsappConsent}` };
    }
    if (c.expectedDraft.minLinkedItems !== undefined) {
      const linked = Array.isArray(p.linkedItems) ? p.linkedItems : [];
      if (linked.length < c.expectedDraft.minLinkedItems) {
        return { ok: false, reason: `linkedItems=${linked.length}, expected >= ${c.expectedDraft.minLinkedItems}` };
      }
    }
    if (c.expectedDraft.leadDays !== undefined && Number(p.leadDays) !== c.expectedDraft.leadDays) {
      return { ok: false, reason: `leadDays=${p.leadDays}, expected=${c.expectedDraft.leadDays}` };
    }
    if (c.expectedDraft.lintOk && !dr.lint?.ok) {
      return { ok: false, reason: `draft.lint failed: ${dr.lint?.errors?.join("; ") ?? "missing lint"}` };
    }
    if (c.expectedDraft.minWarnings !== undefined && dr.warnings.length < c.expectedDraft.minWarnings) {
      return { ok: false, reason: `warnings.length=${dr.warnings.length}, expected >= ${c.expectedDraft.minWarnings}` };
    }
  }

  return { ok: true };
}

async function ensurePendingProposals(merchantId: string, db: Sql): Promise<string[]> {
  await localApi("POST", "/dev/jobs/udhaarScan/run");
  await localApi("POST", "/dev/jobs/restockScan/run");
  const rows = await db<{ id: string }[]>`
    select id from proposals where merchant_id = ${merchantId} and status = 'pending' order by priority desc, created_at desc`;
  return rows.map((r) => r.id);
}

async function runMultiTurnFlows(merchantId: string, db: Sql): Promise<FlowEval[]> {
  const results: FlowEval[] = [];

  const runFlow = async (name: string, fn: () => Promise<string>) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail, ms: Date.now() - t0 });
    } catch (err) {
      results.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err), ms: Date.now() - t0 });
    }
  };

  // Flow 1: Unknown customer khata -> "haan" -> phone -> created -> khata draft -> "haan" -> DB verified
  await runFlow("Flow 1: Unknown customer -> add phone -> khata -> confirm (DB)", async () => {
    const r1 = await callVoice("Vikramaditya ka 200 udhaar likh do");
    if (r1.actions[0]?.status !== "needs_info") throw new Error(`step1 status=${r1.actions[0]?.status}`);
    const sid = r1.sessionId;
    const r2 = await callVoice("haan", { sessionId: sid });
    if (r2.actions[0]?.status !== "needs_info") throw new Error(`step2 status=${r2.actions[0]?.status}`);
    const r3 = await callVoice("9820012345", { sessionId: sid });
    if (r3.actions[0]?.type !== "khata_entry" || r3.actions[0]?.status !== "needs_confirmation") {
      throw new Error(`step3=${r3.actions[0]?.type}:${r3.actions[0]?.status} (${r3.replyText})`);
    }
    const r4 = await callVoice("haan", { sessionId: sid });
    if (r4.actions[0]?.type !== "confirm" || r4.actions[0]?.status !== "done") throw new Error(`step4 confirm failed`);

    const [cust] = await db<{ id: string; phone: string | null }[]>`
      select id, phone from customers where merchant_id = ${merchantId} and name = 'Vikramaditya' and not archived`;
    if (!cust || cust.phone !== "919820012345") throw new Error(`DB customer phone=${cust?.phone}`);
    const [entry] = await db<{ amount: number; type: string }[]>`
      select amount::float, type from khata_entries where merchant_id = ${merchantId} and customer_id = ${cust.id} and not undone`;
    if (!entry || entry.amount !== 200 || entry.type !== "credit") throw new Error(`DB khata entry missing`);
    return `created customer ${cust.id} (${cust.phone}) + ₹200 udhaar`;
  });

  // Flow 2: Add vendor -> "haan" -> DB suppliers + items.supplier_id linked
  await runFlow("Flow 2: Add vendor + link items -> confirm (DB)", async () => {
    const r1 = await callVoice("naya vendor jodo Balaji Traders, number 9876543210, chawal aur dal deta hai");
    if (r1.actions[0]?.type !== "add_vendor" || r1.actions[0]?.status !== "needs_confirmation") {
      throw new Error(`step1=${r1.actions[0]?.type}:${r1.actions[0]?.status}`);
    }
    const r2 = await callVoice("haan", { sessionId: r1.sessionId });
    if (r2.actions[0]?.status !== "done") throw new Error(`confirm failed`);
    const [sup] = await db<{ id: string; phone: string | null }[]>`
      select id, phone from suppliers where merchant_id = ${merchantId} and name = 'Balaji Traders'`;
    if (!sup || sup.phone !== "919876543210") throw new Error(`DB supplier missing or wrong phone=${sup?.phone}`);
    const linked = await db<{ name: string }[]>`
      select name from items where merchant_id = ${merchantId} and supplier_id = ${sup.id}`;
    if (linked.length < 2) throw new Error(`expected >= 2 linked items, got ${linked.length}`);
    return `vendor ${sup.id} phone=${sup.phone}, linked=${linked.map((i) => i.name).join(", ")}`;
  });

  // Flow 3: Duplicate vendor phone rejected
  await runFlow("Flow 3: Duplicate vendor phone check", async () => {
    const r1 = await callVoice("naya vendor jodo Duplicate Agro, number 9876543210");
    if (r1.actions[0]?.status !== "needs_info") {
      throw new Error(`expected needs_info duplicate prompt, got ${r1.actions[0]?.status} (${r1.replyText})`);
    }
    if (!/pehle se|duplicate|maujood|already/i.test(r1.replyText)) {
      throw new Error(`unexpected duplicate reply: ${r1.replyText}`);
    }
    return `duplicate flagged cleanly: ${r1.replyText}`;
  });

  // Flow 4: Vendor WhatsApp order -> exact preview + lint -> "haan" -> proposal + message
  await runFlow("Flow 4: Vendor order + lint -> confirm -> proposal/message (DB)", async () => {
    const before = await db<{ c: number }[]>`select count(*)::int as c from messages where merchant_id = ${merchantId}`;
    const r1 = await callVoice("Gupta Traders ko 20 kilo chawal aur 10 litre tel ka order bhejo");
    const d1 = r1.actions[0]?.draft;
    if (!d1 || d1.type !== "vendor_order" || !d1.lint?.ok) throw new Error(`draft/lint failed: ${r1.replyText}`);
    const r2 = await callVoice("haan", { sessionId: r1.sessionId });
    if (r2.actions[0]?.status !== "done") throw new Error(`confirm failed`);
    const after = await db<{ c: number }[]>`select count(*)::int as c from messages where merchant_id = ${merchantId}`;
    if ((after[0]?.c ?? 0) <= (before[0]?.c ?? 0)) throw new Error(`expected queued/sent message row in DB`);
    return `lint OK & message created (count ${(before[0]?.c ?? 0)} -> ${after[0]?.c})`;
  });

  // Flow 5 & 6: Khata draft -> correction "nahi, 300 tha" (in-place same draft ID) -> confirm -> undo
  await runFlow("Flow 5 & 6: Draft correction (same ID) -> confirm -> undo (DB)", async () => {
    const r1 = await callVoice("Suresh ka 200 udhaar likh do");
    const d1 = r1.actions[0]?.draft;
    if (!d1 || Number(d1.preview.amount) !== 200) throw new Error(`step1 failed`);
    const sid = r1.sessionId;
    const r2 = await callVoice("nahi, 300 tha", { sessionId: sid });
    const d2 = r2.actions[0]?.draft;
    if (!d2 || d2.id !== d1.id || Number(d2.preview.amount) !== 300) {
      throw new Error(`in-place correction failed (id=${d2?.id} vs ${d1.id}, amt=${d2?.preview?.amount})`);
    }
    const r3 = await callVoice("haan", { sessionId: sid });
    const exec = (r3.actions[0]?.data ?? {}) as { entry?: { id: string } };
    const entryId = exec.entry?.id;
    if (!entryId) throw new Error(`confirm missing entry.id`);
    const [eRow] = await db<{ amount: number; undone: boolean }[]>`select amount::float, undone from khata_entries where id = ${entryId}`;
    if (!eRow || eRow.amount !== 300 || eRow.undone) throw new Error(`DB row mismatch before undo`);

    const r4 = await callVoice("wapas karo", { sessionId: sid });
    if (r4.actions[0]?.type !== "undo_last") throw new Error(`undo action=${r4.actions[0]?.type}`);
    const [eAfter] = await db<{ undone: boolean }[]>`select undone from khata_entries where id = ${entryId}`;
    if (!eAfter?.undone) throw new Error(`DB entry not undone after wapas karo`);
    return `updated same draft ${d1.id} -> 300 -> saved -> undone`;
  });

  // Flow 7: Stock adjust set -> confirm -> undo
  await runFlow("Flow 7: Stock set 20 -> confirm -> undo (DB)", async () => {
    const r1 = await callVoice("chawal ka stock 20 kilo kar do");
    if (r1.actions[0]?.draft?.type !== "stock_adjust") throw new Error(`step1 failed`);
    const sid = r1.sessionId;
    await callVoice("haan", { sessionId: sid });
    const [s1] = await db<{ current_qty: number }[]>`
      select s.current_qty::float from stock s join items i on i.id = s.item_id
      where s.merchant_id = ${merchantId} and i.name = 'Chawal (Rice, 1kg)'`;
    if (Number(s1?.current_qty) !== 20) throw new Error(`stock after set=${s1?.current_qty}, expected 20`);
    await callVoice("wapas karo", { sessionId: sid });
    const [s2] = await db<{ current_qty: number }[]>`
      select s.current_qty::float from stock s join items i on i.id = s.item_id
      where s.merchant_id = ${merchantId} and i.name = 'Chawal (Rice, 1kg)'`;
    if (Number(s2?.current_qty) !== 45) throw new Error(`stock after undo=${s2?.current_qty}, expected 45`);
    return `Chawal 45 -> 20 -> undo -> 45`;
  });

  // Flow 8: Update contact phone -> confirm -> DB updated
  await runFlow("Flow 8: Update contact phone -> confirm (DB)", async () => {
    const r1 = await callVoice("Suresh ka number badlo 9811122233");
    if (r1.actions[0]?.draft?.type !== "update_contact") throw new Error(`step1 failed`);
    await callVoice("haan", { sessionId: r1.sessionId });
    const [c] = await db<{ phone: string | null }[]>`
      select phone from customers where merchant_id = ${merchantId} and name = 'Suresh Patil'`;
    if (c?.phone !== "919811122233") throw new Error(`DB Suresh phone=${c?.phone}`);
    return `Suresh phone updated -> ${c.phone}`;
  });

  // Flow 9: Cash sale (Devanagari + "हाँ, लिख दूँ।") -> confirm -> undo
  await runFlow("Flow 9: Cash sale (Devanagari + Haan likh dun) -> confirm -> undo (DB)", async () => {
    const r1 = await callVoice("सुन, अभी मैंने 1 kg चावल बेचा।");
    if (r1.actions[0]?.draft?.type !== "inventory_cash_sale") throw new Error(`step1 failed: ${r1.replyText}`);
    const sid = r1.sessionId;
    const r2 = await callVoice("हाँ, लिख दूँ।", { sessionId: sid });
    if (r2.actions[0]?.type !== "confirm" || r2.actions[0]?.status !== "done") {
      throw new Error(`confirm failed on "हाँ, लिख दूँ।": ${r2.actions[0]?.type}:${r2.actions[0]?.status} (${r2.replyText})`);
    }
    const [s1] = await db<{ current_qty: number }[]>`
      select s.current_qty::float from stock s join items i on i.id = s.item_id
      where s.merchant_id = ${merchantId} and i.name = 'Chawal (Rice, 1kg)'`;
    if (Number(s1?.current_qty) !== 44) throw new Error(`stock after sale=${s1?.current_qty}, expected 44`);
    await callVoice("wapas karo", { sessionId: sid });
    const [s2] = await db<{ current_qty: number }[]>`
      select s.current_qty::float from stock s join items i on i.id = s.item_id
      where s.merchant_id = ${merchantId} and i.name = 'Chawal (Rice, 1kg)'`;
    if (Number(s2?.current_qty) !== 45) throw new Error(`stock after undo=${s2?.current_qty}, expected 45`);
    return `Chawal 45 -> 44 -> undo -> 45`;
  });

  // Ensure fresh pending proposals for Part 4 Flows 10-12
  await ensurePendingProposals(merchantId, db);

  // Flow 10: Part 4 proposal list -> ordinal approve -> undo
  await runFlow("Flow 10: Part 4 proposal list -> pehla wala -> undo", async () => {
    const listOut = await callVoice("kya sujhav hain");
    const offered = ((listOut.actions[0]?.data as { offers?: Array<{ proposalId: string; type: string }> })?.offers ?? []);
    if (!offered.length) throw new Error(`no pending suggestions returned`);
    const sid = listOut.sessionId;
    const appOut = await callVoice("pehla wala bhej do", { sessionId: sid });
    const a0 = appOut.actions[0]!;
    if (a0.type !== "proposal_approve") throw new Error(`got type=${a0.type}`);
    if (a0.status === "needs_confirmation") await callVoice("haan", { sessionId: sid });
    const [pRow] = await db<{ status: string }[]>`select status from proposals where id = ${offered[0]!.proposalId}`;
    if (!pRow || pRow.status === "pending") throw new Error(`proposal still pending after approve`);
    await callVoice("wapas karo", { sessionId: sid });
    return `approved & undid proposal ${offered[0]!.proposalId}`;
  });

  // Flow 11: Part 4 focused proposal -> "haan bhej de" -> undo
  await runFlow("Flow 11: Part 4 focused proposal approve -> undo", async () => {
    const pendingIds = await ensurePendingProposals(merchantId, db);
    const targetId = pendingIds[0];
    if (!targetId) throw new Error(`no pending proposal`);
    const appOut = await callVoice("haan bhej de", { context: { screen: "suggestions", focusedProposalId: targetId } });
    if (appOut.actions[0]?.type !== "proposal_approve") throw new Error(`got ${appOut.actions[0]?.type}`);
    if (appOut.actions[0]?.status === "needs_confirmation") await callVoice("haan", { sessionId: appOut.sessionId });
    const [pRow] = await db<{ status: string }[]>`select status from proposals where id = ${targetId}`;
    if (!pRow || pRow.status === "pending") throw new Error(`focused proposal still pending`);
    await callVoice("wapas karo", { sessionId: appOut.sessionId });
    return `focused proposal ${targetId} -> ${pRow.status} -> undone`;
  });

  // Flow 12: Part 4 bulk double confirm ("sab bhej do" -> draft -> "haan")
  await runFlow("Flow 12: Part 4 bulk double-confirm safety", async () => {
    const pendingBefore = await ensurePendingProposals(merchantId, db);
    if (!pendingBefore.length) throw new Error(`no pending proposals for bulk test`);
    const r1 = await callVoice("sab bhej do");
    if (r1.actions[0]?.status !== "needs_confirmation" || r1.actions[0]?.draft?.type !== "proposal_bulk_approve") {
      throw new Error(`expected bulk double-confirm draft, got ${r1.actions[0]?.status}`);
    }
    const stillPending = await db<{ c: number }[]>`select count(*)::int as c from proposals where merchant_id = ${merchantId} and status = 'pending'`;
    if ((stillPending[0]?.c ?? 0) !== pendingBefore.length) throw new Error(`bulk executed BEFORE confirmation!`);
    const r2 = await callVoice("haan", { sessionId: r1.sessionId });
    if (r2.actions[0]?.status !== "done") throw new Error(`bulk confirm failed`);
    return `bulk double-confirmed ${pendingBefore.length} proposals safely`;
  });

  // Flow 13: Stock receive with purchase price change -> confirm -> undo (DB)
  await runFlow("Flow 13: Stock receive price change -> confirm -> undo", async () => {
    const r1 = await callVoice("10 kilo chawal aaya, 54 rupaye kilo");
    const a1 = r1.actions[0];
    if (a1?.type !== "stock_receive" || a1?.status !== "needs_confirmation" || Number(a1?.draft?.preview?.unitCost) !== 54) {
      throw new Error(`step1=${a1?.type}:${a1?.status} (${a1?.replyText})`);
    }
    const r2 = await callVoice("haan", { sessionId: r1.sessionId });
    if (r2.actions[0]?.status !== "done") throw new Error(`confirm failed: ${r2.replyText}`);
    const [sp] = await db<{ id: string; unit_cost: number; undone: boolean }[]>`
      select id, unit_cost, undone from stock_purchases
      where merchant_id = ${merchantId} and not undone
      order by received_at desc limit 1`;
    if (!sp || Number(sp.unit_cost) !== 54) throw new Error(`purchase row missing after confirm`);
    await callVoice("wapas karo", { sessionId: r1.sessionId });
    const [reverted] = await db<{ undone: boolean }[]>`select undone from stock_purchases where id = ${sp.id}`;
    if (!reverted?.undone) throw new Error(`purchase not marked undone after undo_last`);
    return `received @ 54, verified DB row ${sp.id}, undone cleanly`;
  });

  return results;
}

async function runModeSuite(
  modeName: "LIVE_LLM (MOCK_LLM=false)" | "FALLBACK (MOCK_LLM=true)",
  mockLlm: boolean,
  cases: CommandCase[],
  merchantId: string,
  db: Sql,
): Promise<{ ok: boolean; overallPct: number; criticalPct: number; flowsOk: boolean }> {
  console.log(`\n======================================================================`);
  console.log(`MODE: ${modeName}`);
  console.log(`======================================================================`);

  await seedAndReindex(noSeed);
  await localApi("POST", "/dev/mode", { mockPaytm: true, mockWhatsapp: true, mockVoice: true, mockLlm, pauseJobs: true });

  const nonProposalCases = cases.filter((c) => c.category !== "proposals" && (!catFilter || c.category === catFilter));
  const proposalCases = cases.filter((c) => c.category === "proposals" && (!catFilter || catFilter === "proposals"));

  const evals: CaseEval[] = [];
  let idx = 0;
  for (const c of nonProposalCases) {
    idx++;
    const t0 = Date.now();
    try {
      const out = await callVoice(c.text);
      const res = evaluateCase(c, out);
      evals.push({
        id: c.id,
        category: c.category,
        tag: c.tag,
        text: c.text,
        ok: res.ok,
        reason: res.reason,
        source: out.intentSource,
        ms: Date.now() - t0,
      });
    } catch (err) {
      evals.push({
        id: c.id,
        category: c.category,
        tag: c.tag,
        text: c.text,
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
        source: "error",
        ms: Date.now() - t0,
      });
    }
    const lastEval = evals[evals.length - 1]!;
    if (!lastEval.ok) console.log(`  FAIL [${lastEval.id}] "${lastEval.text}" -> ${lastEval.reason}`);
    if (idx % 25 === 0 || idx === nonProposalCases.length) {
      const passedSoFar = evals.filter((e) => e.ok).length;
      console.log(`  [${idx}/${nonProposalCases.length}] passed ${passedSoFar}/${idx}`);
    }
    if (!mockLlm && paceMs > 0) await sleep(paceMs);
  }

  if (proposalCases.length) {
    let pendingIds = await ensurePendingProposals(merchantId, db);
    for (const c of proposalCases) {
      if (c.useFocusedProposal && !pendingIds.length) {
        pendingIds = await ensurePendingProposals(merchantId, db);
      }
      const focusedId = c.useFocusedProposal ? pendingIds[0] : undefined;
      const t0 = Date.now();
      try {
        const out = await callVoice(c.text, focusedId ? { context: { screen: "suggestions", focusedProposalId: focusedId } } : undefined);
        const res = evaluateCase(c, out);
        evals.push({
          id: c.id,
          category: c.category,
          tag: c.tag,
          text: c.text,
          ok: res.ok,
          reason: res.reason,
          source: out.intentSource,
          ms: Date.now() - t0,
        });
      } catch (err) {
        evals.push({
          id: c.id,
          category: c.category,
          tag: c.tag,
          text: c.text,
          ok: false,
          reason: err instanceof Error ? err.message : String(err),
          source: "error",
          ms: Date.now() - t0,
        });
      }
      if (!mockLlm && paceMs > 0) await sleep(paceMs);
    }
  }

  // Category matrix
  const byCat = new Map<string, CaseEval[]>();
  for (const e of evals) {
    const arr = byCat.get(e.category) ?? [];
    arr.push(e);
    byCat.set(e.category, arr);
  }

  const rows: string[][] = [];
  for (const [category, list] of byCat) {
    const passed = list.filter((x) => x.ok).length;
    const avgMs = Math.round(list.reduce((s, x) => s + x.ms, 0) / list.length);
    const llmHits = list.filter((x) => x.source === "llm").length;
    rows.push([
      category,
      `${passed}/${list.length}`,
      `${Math.round((passed / list.length) * 100)}%`,
      `${llmHits}/${list.length}`,
      `${avgMs}ms`,
    ]);
  }
  console.log(`\nPer-category results (${modeName}):`);
  printTable(["Category", "Passed", "Rate", "LLM hits", "Avg ms"], rows);

  const totalPassed = evals.filter((e) => e.ok).length;
  const overallPct = Math.round((totalPassed / Math.max(1, evals.length)) * 1000) / 10;
  const critical = evals.filter((e) => e.tag === "demo-critical");
  const criticalPassed = critical.filter((e) => e.ok).length;
  const criticalPct = critical.length ? Math.round((criticalPassed / critical.length) * 1000) / 10 : 100;

  console.log(`\nSummary (${modeName}): overall ${totalPassed}/${evals.length} (${overallPct}%) · demo-critical ${criticalPassed}/${critical.length} (${criticalPct}%)`);

  const slowest = [...evals].sort((a, b) => b.ms - a.ms).slice(0, 5);
  console.log(`Slowest 5: ${slowest.map((s) => `${s.id} (${s.ms}ms)`).join(", ")}`);

  const failures = evals.filter((e) => !e.ok);
  if (failures.length) {
    console.log(`\nFailures (${failures.length}):`);
    for (const f of failures) {
      console.log(`  FAIL [${f.id}] "${f.text}" -> ${f.reason}`);
    }
  }

  // Run 12 multi-turn end-to-end DB flows (cases above left items/stock/customers/khata intact)
  let flowsOk = true;
  if (!catFilter) {
    console.log(`\nMulti-turn DB flows (${modeName}):`);
    const flows = await runMultiTurnFlows(merchantId, db);
    for (const f of flows) {
      console.log(`  ${f.ok ? "PASS" : "FAIL"} [${f.ms}ms] ${f.name} — ${f.detail}`);
    }
    flowsOk = flows.every((f) => f.ok);
  }

  return {
    ok: overallPct >= 90 && criticalPct === 100 && flowsOk,
    overallPct,
    criticalPct,
    flowsOk,
  };
}

async function main() {
  const base = localBase();
  const { created } = ensureDevAdminToken();
  if (created) await sleep(2500);

  const health = await localApi<{ ok?: boolean; demoMerchantId?: string | null }>("GET", "/health").catch(() => null);
  if (!health?.data) throw new Error(`API not reachable at ${base}. Start npm run dev:api first.`);

  const modeRes = await localApi<{ flags: Flags; pauseJobs?: boolean }>("GET", "/dev/mode");
  if (modeRes.status !== 200 || !modeRes.data) throw new Error(`GET /dev/mode failed (${modeRes.status})`);
  const originalFlags = { ...modeRes.data.flags, pauseJobs: modeRes.data.pauseJobs ?? false };

  const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8")) as CommandCase[];
  const db = createSql({ max: 1 });
  const merchantId = health.data.demoMerchantId || process.env.DEMO_MERCHANT_ID || "aa396511-2040-41b3-9b74-a4600f27856e";

  // Stash any active test_phone_overrides so phone storage & duplicate checks run deterministically
  const [stashedOverride] = await db<{ phone: string }[]>`
    select phone from test_phone_overrides where merchant_id = ${merchantId}`.catch(() => []);
  if (stashedOverride) {
    await db`delete from test_phone_overrides where merchant_id = ${merchantId}`;
  }

  let liveOk = true;
  let mockOk = true;

  try {
    if (!mockOnly) {
      const rLive = await runModeSuite("LIVE_LLM (MOCK_LLM=false)", false, cases, merchantId, db);
      liveOk = rLive.ok;
    }
    if (!liveOnly) {
      const rMock = await runModeSuite("FALLBACK (MOCK_LLM=true)", true, cases, merchantId, db);
      mockOk = rMock.ok;
    }
  } finally {
    await seedAndReindex(noSeed).catch(() => {});
    if (stashedOverride) {
      await db`insert into test_phone_overrides (merchant_id, phone) values (${merchantId}, ${stashedOverride.phone}) on conflict (merchant_id) do update set phone = excluded.phone`;
      await db`update customers set phone = phone where merchant_id = ${merchantId}`;
      await db`update suppliers set phone = phone where merchant_id = ${merchantId}`;
    }
    await localApi("POST", "/dev/mode", originalFlags).catch(() => {});
    await db.end({ timeout: 5 });
  }

  if (!liveOk || !mockOk) {
    console.error(`\nFAILED threshold check (liveOk=${liveOk}, mockOk=${mockOk})`);
    process.exit(1);
  }
  console.log(`\nALL COMMAND TESTS PASSED IN BOTH LIVE LLM AND MOCK MODES.`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
