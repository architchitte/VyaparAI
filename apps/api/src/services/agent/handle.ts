/**
 * Agent router: intent → existing services → reply template.
 * READ-ONLY: nothing here writes to the database. A khata entry comes back as a DRAFT card;
 * the app saves it via POST /khata/entries only after the merchant says "Haan, save karo".
 */
import type { MerchantContext } from "../../lib/merchant";
import { searchCustomers, type CustomerCandidate } from "../customers";
import { askShopAssistant } from "../assistant";
import { briefingForVoice } from "../briefing";
import { getHomeSummary, getSalesSnapshot } from "../home";
import { getInventory } from "../inventory";
import { getCustomerDue, getKhataOverview } from "../khata";
import { checkPayment, type PaymentCheck } from "../payments";
import { festivalSpeechName, loadRestock, shortItemName } from "../restock";
import type { Intent } from "./intent";
import { extractStockItemName, matchInventoryItem, parseCashSaleSegments } from "./inventoryParse";
import { formatRupees, replies, type Reply, type RestockFacts } from "./replies";

/** "Paisa aaya kya?" looks this far back. */
const PAYMENT_WINDOW_MINUTES = 10;

export type NavigateTo = "restock" | "regulars" | "briefing" | "khata";

export type KhataDraft = {
  kind: "khata_draft";
  customer: Omit<CustomerCandidate, "score">;
  /** Other matches for "Not this Suresh? Change". */
  candidates: Omit<CustomerCandidate, "score">[];
  entryType: "credit" | "payment";
  amount: number;
  currentBalance: number;
  newBalancePreview: number;
  warning: "PAYMENT_EXCEEDS_BALANCE" | null;
  /** What the app sends after confirmation. Not saved yet! */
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

export type AgentResult =
  | KhataDraft
  | { kind: "needs_input"; missing: "amount" | "customer" | "item"; entryType?: "credit" | "payment"; customerName?: string; candidates?: Omit<CustomerCandidate, "score">[] }
  | { kind: "customer_not_found"; spokenName: string }
  | ({ kind: "payment_check" } & PaymentCheck)
  | { kind: "khata_balance"; customer: { customerId: string; name: string }; balance: number; daysOverdue: number; candidates: Omit<CustomerCandidate, "score">[] }
  | { kind: "khata_total"; totalDue: number; customersWithDues: number }
  | {
      kind: "sales";
      todaySales: number;
      changeVsSameWeekdayLastWeek: number | null;
      todayPaymentsCount: number;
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
      save: { method: "POST"; path: "/inventory/adjust"; body: { itemId: string; delta: number; reason: "correction" } };
    }
  | {
      kind: "ask";
      answer: string;
      sources: Array<{ type: string; title: string }>;
    }
  | {
      /** Voice "Vedant ko reminder bhejo": read-only draft; the app calls POST /khata/:customerId/remind after "haan". */
      kind: "reminder_draft";
      customer: { customerId: string; name: string };
      balance: number;
      daysOverdue: number;
      candidates: Omit<CustomerCandidate, "score">[];
    }
  | { kind: "navigate"; screen: NavigateTo }
  | { kind: "unknown" };

export type AgentOutcome = { result: AgentResult; reply: Reply; navigateTo?: NavigateTo };

const strip = ({ score: _score, ...c }: CustomerCandidate) => c;

async function handleKhataEntry(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const r = replies(intent.language);
  const entryType = intent.entryType ?? "credit";
  if (!intent.customerName) {
    return { result: { kind: "needs_input", missing: "customer", entryType }, reply: r.askName() };
  }
  const candidates = await searchCustomers(merchant.id, intent.customerName);
  const best = candidates[0];
  if (!best) {
    return { result: { kind: "customer_not_found", spokenName: intent.customerName }, reply: r.newCustomer() };
  }
  if (!intent.amount) {
    return {
      result: { kind: "needs_input", missing: "amount", entryType, customerName: best.name, candidates: candidates.map(strip) },
      reply: r.askAmount(),
    };
  }
  const delta = entryType === "credit" ? intent.amount : -intent.amount;
  const newBalancePreview = best.balance + delta;
  const draft: KhataDraft = {
    kind: "khata_draft",
    customer: strip(best),
    candidates: candidates.map(strip),
    entryType,
    amount: intent.amount,
    currentBalance: best.balance,
    newBalancePreview,
    warning: newBalancePreview < 0 ? "PAYMENT_EXCEEDS_BALANCE" : null,
    save: {
      method: "POST",
      path: "/khata/entries",
      body: { customerId: best.customerId, type: entryType, amount: intent.amount, note: transcript.slice(0, 200), source: "voice" },
    },
  };
  return {
    result: draft,
    reply: draft.warning
      ? r.paymentExceeds({ name: best.name, amount: intent.amount, balance: best.balance })
      : r.khataConfirm({ name: best.name, amount: intent.amount, type: entryType, newBalance: newBalancePreview }),
  };
}

async function handlePaymentCheck(merchant: MerchantContext, intent: Intent): Promise<AgentOutcome> {
  const r = replies(intent.language);
  if (!intent.amount) return { result: { kind: "needs_input", missing: "amount" }, reply: r.askAmount() };
  const check = await checkPayment(merchant.id, intent.amount, PAYMENT_WINDOW_MINUTES);
  const match = check.matches[0];
  let reply: Reply;
  if (check.status === "received" && match) {
    reply = check.verified
      ? r.paymentVerified({ amount: match.amount })
      : r.paymentReceived({ amount: match.amount, name: match.isWalkIn ? "walk-in customer" : match.name, minutesAgo: match.minutesAgo });
  } else if (check.status === "pending") reply = r.paymentPending();
  else if (check.status === "failed") reply = r.paymentFailed();
  else reply = r.paymentNotReceived();
  return { result: { kind: "payment_check", ...check }, reply };
}

async function handleKhataQuery(merchant: MerchantContext, intent: Intent): Promise<AgentOutcome> {
  const r = replies(intent.language);
  if (!intent.customerName) {
    const overview = await getKhataOverview(merchant.id, { sort: "oldest" });
    return {
      result: { kind: "khata_total", totalDue: overview.totalDue, customersWithDues: overview.customersWithDues },
      reply: r.khataTotal({ amount: overview.totalDue, count: overview.customersWithDues }),
      navigateTo: "khata",
    };
  }
  const candidates = await searchCustomers(merchant.id, intent.customerName);
  const best = candidates[0];
  if (!best) return { result: { kind: "customer_not_found", spokenName: intent.customerName }, reply: r.newCustomer() };
  const khata = await getCustomerDue(merchant.id, best.customerId);
  return {
    result: {
      kind: "khata_balance",
      customer: { customerId: best.customerId, name: best.name },
      balance: khata.balance,
      daysOverdue: khata.daysOverdue,
      candidates: candidates.map(strip),
    },
    reply: khata.balance > 0
      ? r.khataBalance({ name: best.name, amount: khata.balance, days: khata.daysOverdue })
      : r.khataClear({ name: best.name }),
  };
}

/** "Vedant ko reminder bhejo": who + how much, as a draft. Nothing is sent here (handle.ts is read-only). */
async function handleReminder(merchant: MerchantContext, intent: Intent): Promise<AgentOutcome> {
  const r = replies(intent.language);
  if (!intent.customerName) return { result: { kind: "needs_input", missing: "customer" }, reply: r.askName() };
  const candidates = await searchCustomers(merchant.id, intent.customerName);
  const best = candidates[0];
  if (!best) return { result: { kind: "customer_not_found", spokenName: intent.customerName }, reply: r.newCustomer() };
  const khata = await getCustomerDue(merchant.id, best.customerId);
  const customer = { customerId: best.customerId, name: best.name };
  if (khata.balance <= 0) {
    return {
      result: { kind: "khata_balance", customer, balance: khata.balance, daysOverdue: khata.daysOverdue, candidates: candidates.map(strip) },
      reply: r.khataClear({ name: best.name }),
    };
  }
  if (!best.phone) return { result: { kind: "unknown" }, reply: r.reminderNoPhone({ name: best.name }) };
  return {
    result: { kind: "reminder_draft", customer, balance: khata.balance, daysOverdue: khata.daysOverdue, candidates: candidates.map(strip) },
    reply: r.reminderConfirm({ name: best.name, amount: khata.balance }),
  };
}

async function handleSales(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const [summary, rag] = await Promise.all([
    getSalesSnapshot(merchant.id),
    askShopAssistant(merchant, transcript || "aaj ki bikri kaisi rahi", { withAudio: false, language: intent.language }),
  ]);
  return {
    result: {
      kind: "sales",
      todaySales: summary.todaySales,
      changeVsSameWeekdayLastWeek: summary.changeVsSameWeekdayLastWeek,
      todayPaymentsCount: summary.todayPaymentsCount,
      answer: rag.answer,
      sources: rag.sources,
    },
    reply: { text: rag.answer, speech: spokenExcerpt(rag.answer) },
  };
}

/** "Kal ke liye kya mangwana hai?" → festival + top items + order-by date (read-only), opens Restock. */
async function handleRestock(merchant: MerchantContext, intent: Intent): Promise<AgentOutcome> {
  const r = replies(intent.language);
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
    return navigate("restock", r.restock(facts));
  } catch (err) {
    console.warn(`[agent] restock reply without data: ${err instanceof Error ? err.message : err}`);
    return navigate("restock", r.restock());
  }
}

/** "Aaj ka hisaab sunao" → first 2 sentences of today's briefing (Hindi), opens the Briefing screen. */
async function handleBriefing(merchant: MerchantContext, intent: Intent): Promise<AgentOutcome> {
  try {
    const { summary } = await briefingForVoice(merchant);
    return navigate("briefing", { text: summary, speech: summary });
  } catch (err) {
    console.warn(`[agent] briefing reply without data: ${err instanceof Error ? err.message : err}`);
    return navigate("briefing", replies(intent.language).briefing());
  }
}

const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

async function handleInventoryCashSale(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const segments = intent.items?.length ? intent.items : parseCashSaleSegments(transcript);
  if (!segments.length) {
    return {
      result: { kind: "needs_input", missing: "item" },
      reply: { text: "Kaunsa saaman bika? Item aur quantity boliye.", speech: "कौन सा सामान बिका? आइटम और मात्रा बोलिए।" },
    };
  }

  const inv = await getInventory(merchant.id);
  const byId = new Map<string, CashSaleDraftItem>();
  for (const seg of segments) {
    const matched = matchInventoryItem(seg.itemName, inv.items);
    if (!matched || matched.sellPrice === null) continue;
    const prev = byId.get(matched.id);
    const qty = round((prev?.qty ?? 0) + seg.qty);
    const lineTotal = round(qty * matched.sellPrice);
    byId.set(matched.id, { itemId: matched.id, name: matched.name, qty, unit: matched.unit, lineTotal });
  }

  const items = [...byId.values()];
  if (!items.length) {
    return {
      result: { kind: "needs_input", missing: "item" },
      reply: { text: "Inventory mein yeh item nahi mila. Sahi naam boliye.", speech: "इन्वेंटरी में यह आइटम नहीं मिला। सही नाम बोलिए।" },
    };
  }

  const amount = round(items.reduce((s, i) => s + i.lineTotal, 0));
  const summaryText = items.map((i) => `${i.qty} ${i.unit} ${i.name}`).join(", ");
  return {
    result: {
      kind: "inventory_cash_sale",
      draft: { items, amount },
      save: {
        method: "POST",
        path: "/inventory/cash-sale",
        body: { items: items.map(({ itemId, qty }) => ({ itemId, qty })) },
      },
    },
    reply: {
      text: `${summaryText} = ${formatRupees(amount)} cash sale likhun?`,
      speech: `कुल ${amount} रुपये की नकद बिक्री लिखूँ?`,
    },
  };
}

async function handleStockQuery(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const query = intent.itemName ?? extractStockItemName(transcript);
  const inv = await getInventory(merchant.id);
  const matched = query ? matchInventoryItem(query, inv.items) : undefined;
  if (!matched) {
    return {
      result: { kind: "stock_query", items: [] },
      reply: { text: "Yeh item inventory mein nahi mila.", speech: "यह आइटम इन्वेंटरी में नहीं मिला।" },
    };
  }
  return {
    result: {
      kind: "stock_query",
      items: [{ itemId: matched.id, name: matched.name, stock: matched.stock, unit: matched.unit, status: matched.status }],
    },
    reply: {
      text: `${matched.name} abhi ${matched.stock} ${matched.unit} bacha hai${matched.status === "low" ? " (low stock)" : ""}.`,
      speech: `${matched.name} अभी ${matched.stock} बचा है।`,
    },
  };
}

async function handleStockAdjust(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const query = intent.itemName ?? extractStockItemName(transcript);
  if (!query) {
    return {
      result: { kind: "needs_input", missing: "item" },
      reply: { text: "Kis item ka stock badalna hai?", speech: "किस आइटम का स्टॉक बदलना है?" },
    };
  }
  const inv = await getInventory(merchant.id);
  const matched = matchInventoryItem(query, inv.items);
  if (!matched) {
    return {
      result: { kind: "needs_input", missing: "item" },
      reply: { text: "Yeh item inventory mein nahi mila.", speech: "यह आइटम इन्वेंटरी में नहीं मिला।" },
    };
  }
  if (intent.amount === undefined) {
    return {
      result: { kind: "needs_input", missing: "amount" },
      reply: replies(intent.language).askAmount(),
    };
  }
  const targetStock = intent.amount;
  const delta = round(targetStock - matched.stock);
  return {
    result: {
      kind: "stock_adjust_draft",
      item: { itemId: matched.id, name: matched.name, currentStock: matched.stock, targetStock, delta, unit: matched.unit },
      save: {
        method: "POST",
        path: "/inventory/adjust",
        body: { itemId: matched.id, delta, reason: "correction" },
      },
    },
    reply: {
      text: `${matched.name} ka stock ${targetStock} ${matched.unit} karun? (abhi ${matched.stock} hai)`,
      speech: `स्टॉक ${targetStock} करूँ? अभी ${matched.stock} है।`,
    },
  };
}

function spokenExcerpt(text: string): string {
  const clean = text.replace(/₹/g, "").replace(/\s+/g, " ").trim();
  if (clean.length <= 88) return clean;
  const first = clean.split(/(?<=[।!?.])\s+/)[0] ?? clean;
  if (first.length <= 88) return first;
  return clean.slice(0, 88).replace(/\s+\S*$/, "");
}

async function handleAsk(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const res = await askShopAssistant(merchant, transcript, { withAudio: false, language: intent.language });
  return {
    result: { kind: "ask", answer: res.answer, sources: res.sources },
    reply: { text: res.answer, speech: spokenExcerpt(res.answer) },
  };
}

/** Screens that get real data in Tasks 6–8: short spoken reply + open the screen. */
function navigate(screen: NavigateTo, reply: Reply): AgentOutcome {
  return { result: { kind: "navigate", screen }, reply, navigateTo: screen };
}

export async function handleIntent(merchant: MerchantContext, intent: Intent, transcript: string): Promise<AgentOutcome> {
  const r = replies(intent.language);
  switch (intent.intent) {
    case "khata_entry": return handleKhataEntry(merchant, intent, transcript);
    case "payment_check": return handlePaymentCheck(merchant, intent);
    case "khata_query": return handleKhataQuery(merchant, intent);
    case "sales_query": return handleSales(merchant, intent, transcript);
    case "restock_query": return handleRestock(merchant, intent);
    case "regulars_query": return navigate("regulars", r.regulars());
    case "briefing": return handleBriefing(merchant, intent);
    case "inventory_cash_sale": return handleInventoryCashSale(merchant, intent, transcript);
    case "stock_query": return handleStockQuery(merchant, intent, transcript);
    case "stock_adjust": return handleStockAdjust(merchant, intent, transcript);
    case "udhaar_reminder": return handleReminder(merchant, intent);
    case "ask": return handleAsk(merchant, intent, transcript);
    default: return { result: { kind: "unknown" }, reply: r.unknown() };
  }
}
