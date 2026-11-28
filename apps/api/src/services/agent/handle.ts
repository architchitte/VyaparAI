/**
 * Agent router: intent → existing services → reply template.
 * READ-ONLY: nothing here writes to the database. A khata entry comes back as a DRAFT card;
 * the app saves it via POST /khata/entries only after the merchant says "Haan, save karo".
 */
import type { MerchantContext } from "../../lib/merchant";
import { istParts } from "../../lib/time";
import { searchCustomers, type CustomerCandidate } from "../customers";
import { briefingForVoice } from "../briefing";
import { getSalesSnapshot } from "../home";
import { getCustomerDue, getKhataOverview } from "../khata";
import { checkPayment, type PaymentCheck } from "../payments";
import { festivalSpeechName, loadRestock, shortItemName } from "../restock";
import type { Intent } from "./intent";
import { replies, type Reply, type RestockFacts } from "./replies";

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

export type AgentResult =
  | KhataDraft
  | { kind: "needs_input"; missing: "amount" | "customer"; entryType?: "credit" | "payment"; customerName?: string; candidates?: Omit<CustomerCandidate, "score">[] }
  | { kind: "customer_not_found"; spokenName: string }
  | ({ kind: "payment_check" } & PaymentCheck)
  | { kind: "khata_balance"; customer: { customerId: string; name: string }; balance: number; daysOverdue: number; candidates: Omit<CustomerCandidate, "score">[] }
  | { kind: "khata_total"; totalDue: number; customersWithDues: number }
  | { kind: "sales"; todaySales: number; changeVsSameWeekdayLastWeek: number | null; todayPaymentsCount: number }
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

async function handleSales(merchant: MerchantContext, intent: Intent): Promise<AgentOutcome> {
  const summary = await getSalesSnapshot(merchant.id);
  // the comparison is with the same weekday last week ("pichle shanivaar se")
  const p = istParts();
  const todayWeekday = new Date(Date.UTC(p.year, p.month, p.day)).getUTCDay();
  return {
    result: {
      kind: "sales",
      todaySales: summary.todaySales,
      changeVsSameWeekdayLastWeek: summary.changeVsSameWeekdayLastWeek,
      todayPaymentsCount: summary.todayPaymentsCount,
    },
    reply: replies(intent.language).salesToday({
      amount: summary.todaySales,
      pct: summary.changeVsSameWeekdayLastWeek,
      weekday: todayWeekday,
    }),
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
    case "sales_query": return handleSales(merchant, intent);
    case "restock_query": return handleRestock(merchant, intent);
    case "regulars_query": return navigate("regulars", r.regulars());
    case "briefing": return handleBriefing(merchant, intent);
    default: return { result: { kind: "unknown" }, reply: r.unknown() };
  }
}
