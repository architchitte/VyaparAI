/**
 * Regulars Radar (feature 4): lapsed regular customers → win-back offer proposals.
 * Lapsed = SQL lapsed_regulars() (≥ 6 visit days in 90, gone > 2× their usual gap, opted in, not
 * contacted in 14 days). A customer whose latest win-back (last 30 days) came from the radar stays
 * on the list with that status (pending / sent / won_back) even after they leave lapsed_regulars.
 */
import type { RegularCustomer, RegularsResponse } from "../contracts/regulars";
import { logAudit } from "../lib/audit";
import { getDb } from "../lib/db";
import { badRequest } from "../lib/errors";
import type { MerchantContext } from "../lib/merchant";
import { emitToMerchant } from "../lib/realtime";
import { startOfDay } from "../lib/time";
import { draftMessage, fixedTemplate, offerCode, renderMessage, messageLanguage } from "./messages";
import { createProposal, type CreateProposalInput } from "./proposals";

export const WINBACK_WINDOW_DAYS = 30;
const MIN_VISIT_DAYS = 6;

type LapsedRow = {
  customer_id: string; name: string; phone: string | null; visit_days: number; usual_gap: number | null;
  days_since: number; monthly_spend: number; priority: number;
};
type StatsRow = { customer_id: string; visit_days: number; usual_gap: number | null; days_since: number; monthly_spend: number; avg_bill: number };
type WinbackRow = { id: string; customer_id: string; status: string; payload: Record<string, unknown>; created_at: Date };

/** Snapshot stored on radar proposals (payload.radar) so the card survives leaving lapsed_regulars. */
type RadarSnapshot = { usualGapDays: number; visitDays: number; monthlySpend: number; daysSince: number };

/** 5% of the average bill, rounded to ₹5 (at least ₹5), never above the shop's limit. */
export function offerFor(avgBill: number, maxOffer: number): number {
  const rounded = Math.max(5, Math.round((avgBill * 0.05) / 5) * 5);
  return Math.min(rounded, maxOffer);
}

const gapText = (gap: number) => String(Math.max(1, Math.round(gap)));

export function winbackReason(gap: number, daysSince: number) {
  return {
    reason: `Har ${gapText(gap)} din aate the, ${daysSince} din se nahi aaye`,
    reasonEn: `Came every ${gapText(gap)} days, not seen for ${daysSince} days`,
  };
}

function priorityLevel(daysSince: number, gap: number): RegularCustomer["priority"] {
  const ratio = daysSince / Math.max(gap, 1);
  return ratio >= 5 ? "high" : ratio >= 3.5 ? "medium" : "low";
}

function radarStatus(status: string | undefined): RegularCustomer["status"] {
  if (status === "pending" || status === "approved") return "pending";
  if (status === "sent") return "sent";
  if (status === "won_back") return "won_back";
  return "new";
}

/** Customers that already have an active win-back: pending/approved, or sent in the last 30 days. */
export async function activeWinbacks(merchantId: string): Promise<Map<string, string>> {
  const rows = await getDb()<{ id: string; customer_id: string }[]>`
    select distinct on (customer_id) id, customer_id from proposals
    where merchant_id = ${merchantId} and type = 'winback_offer' and customer_id is not null
      and (status in ('pending', 'approved')
           or (status = 'sent' and coalesce(executed_at, created_at) > now() - make_interval(days => ${WINBACK_WINDOW_DAYS})))
    order by customer_id, created_at desc`;
  return new Map(rows.map((r) => [r.customer_id, r.id]));
}

async function lapsedWithStats(merchantId: string) {
  const db = getDb();
  const [lapsed, stats] = await Promise.all([
    db<LapsedRow[]>`select * from lapsed_regulars(${merchantId})`,
    db<StatsRow[]>`select * from customer_visit_stats(${merchantId}, 90)`,
  ]);
  return { lapsed, stats: new Map(stats.map((s) => [s.customer_id, s])) };
}

/** Pending win-back proposal for one lapsed customer (offer + drafted message). */
async function winbackInput(
  merchant: MerchantContext,
  row: LapsedRow,
  avgBill: number,
  createdBy: "agent" | "merchant",
): Promise<CreateProposalInput> {
  const [customer] = await getDb()<{ language: string }[]>`
    select language from customers where merchant_id = ${merchant.id} and id = ${row.customer_id}`;
  const gap = Number(row.usual_gap ?? 1);
  const offer = offerFor(avgBill, merchant.maxOfferAmount);
  const drafted = await draftMessage(
    { kind: "winback_offer", customerName: row.name, shopName: merchant.shopName, language: customer?.language ?? "hi" },
    { offer, code: offerCode(offer) },
  );
  const { reason, reasonEn } = winbackReason(gap, row.days_since);
  const radar: RadarSnapshot = { usualGapDays: gap, visitDays: Number(row.visit_days), monthlySpend: Number(row.monthly_spend), daysSince: row.days_since };
  return {
    merchantId: merchant.id,
    type: "winback_offer",
    customerId: row.customer_id,
    reason,
    priority: Number(row.priority),
    createdBy,
    payload: {
      offer_amount: offer, message: drafted.message, template: drafted.template, template_language: drafted.template_language,
      values: drafted.values, message_source: drafted.source, reasonEn, radar,
    },
  };
}

/**
 * regularsScan (all lapsed) and POST /regulars/propose (chosen ids). A customer that already has an
 * active win-back gets its existing proposal id back instead of a duplicate.
 */
export async function proposeWinbacks(
  merchant: MerchantContext,
  opts: { customerIds?: string[]; createdBy: "agent" | "merchant" },
): Promise<{ created: string[]; existing: string[]; proposalIds: string[]; names: string[] }> {
  const { lapsed, stats } = await lapsedWithStats(merchant.id);
  const active = await activeWinbacks(merchant.id);
  const lapsedById = new Map(lapsed.map((r) => [r.customer_id, r]));
  const wanted = opts.customerIds ? [...new Set(opts.customerIds)] : lapsed.map((r) => r.customer_id);
  const unknown = wanted.filter((id) => !lapsedById.has(id) && !active.has(id));
  if (unknown.length) throw badRequest("UNKNOWN_CUSTOMER", "Not a lapsed regular", { customerIds: unknown });

  const out = { created: [] as string[], existing: [] as string[], proposalIds: [] as string[], names: [] as string[] };
  for (const id of wanted) {
    const activeId = active.get(id);
    if (activeId) {
      out.existing.push(activeId);
      out.proposalIds.push(activeId);
      continue;
    }
    const row = lapsedById.get(id)!;
    const proposal = await createProposal(await winbackInput(merchant, row, Number(stats.get(id)?.avg_bill ?? 0), opts.createdBy));
    out.created.push(proposal.id);
    out.proposalIds.push(proposal.id);
    out.names.push(row.name);
  }
  return out;
}

/** GET /regulars (shape: contracts/regulars.ts). */
export async function getRegulars(merchant: MerchantContext): Promise<RegularsResponse> {
  const db = getDb();
  const [{ lapsed, stats }, latest, [rate]] = await Promise.all([
    lapsedWithStats(merchant.id),
    db<WinbackRow[]>`
      select distinct on (customer_id) id, customer_id, status, payload, created_at from proposals
      where merchant_id = ${merchant.id} and type = 'winback_offer' and customer_id is not null
        and created_at > now() - make_interval(days => ${WINBACK_WINDOW_DAYS})
      order by customer_id, created_at desc`,
    db<{ sent: number; won: number }[]>`
      select count(*) filter (where status in ('sent', 'won_back'))::int as sent,
             count(*) filter (where status = 'won_back')::int as won
      from proposals
      where merchant_id = ${merchant.id} and type = 'winback_offer' and customer_id is not null
        and created_at > now() - make_interval(days => ${WINBACK_WINDOW_DAYS})`,
  ]);
  const latestBy = new Map(latest.map((w) => [w.customer_id, w]));
  const lapsedIds = new Set(lapsed.map((r) => r.customer_id));

  // Radar customers that left lapsed_regulars (contacted / came back) but whose radar offer is live.
  const extraIds = latest
    .filter((w) => !lapsedIds.has(w.customer_id) && w.payload?.radar && ["pending", "approved", "sent", "won_back"].includes(w.status))
    .map((w) => w.customer_id);
  const ids = [...lapsedIds, ...extraIds];

  const [names, visits] = ids.length
    ? await Promise.all([
        db<{ id: string; name: string; language: string }[]>`select id, name, language from customers where merchant_id = ${merchant.id} and id in ${db(ids)}`,
        db<{ customer_id: string; d: string }[]>`
          select distinct customer_id, to_char((paid_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as d
          from transactions
          where merchant_id = ${merchant.id} and status = 'SUCCESS' and not undone and customer_id in ${db(ids)}
            and paid_at >= ${startOfDay(29)}
          order by d`,
      ])
    : [[], []];
  const nameBy = new Map(names.map((n) => [n.id, n]));
  const timeline = new Map<string, string[]>();
  for (const v of visits) timeline.set(v.customer_id, [...(timeline.get(v.customer_id) ?? []), v.d]);

  const toCustomer = (customerId: string, base: RadarSnapshot): RegularCustomer => {
    const w = latestBy.get(customerId);
    const status = radarStatus(w?.status);
    const live = stats.get(customerId);
    const c = nameBy.get(customerId);
    const name = c?.name ?? "Customer";
    const daysSince = live?.days_since ?? base.daysSince;
    let suggestedOffer: RegularCustomer["suggestedOffer"];
    if (w && status !== "new") {
      suggestedOffer = { amount: Number(w.payload.offer_amount ?? 0), message: String(w.payload.message ?? "") };
    } else {
      const amount = offerFor(Number(live?.avg_bill ?? 0), merchant.maxOfferAmount);
      const facts = { kind: "winback_offer" as const, customerName: name, shopName: merchant.shopName, language: c?.language ?? "hi" };
      suggestedOffer = { amount, message: renderMessage(fixedTemplate(facts), { offer: amount, code: offerCode(amount) }, messageLanguage(facts.language)) };
    }
    return {
      customerId,
      name,
      visitDays: Number(live?.visit_days ?? base.visitDays),
      usualGapDays: Math.max(Number(base.usualGapDays) || 1, 0.1),
      daysSince: Math.max(0, daysSince),
      monthlySpend: Number(base.monthlySpend),
      priority: priorityLevel(daysSince, base.usualGapDays),
      suggestedOffer,
      visitTimeline: timeline.get(customerId) ?? [],
      status,
    };
  };

  const customers = [
    ...lapsed.map((r) => toCustomer(r.customer_id, {
      usualGapDays: Number(r.usual_gap ?? 1), visitDays: Number(r.visit_days), monthlySpend: Number(r.monthly_spend), daysSince: r.days_since,
    })),
    ...extraIds.map((id) => toCustomer(id, latestBy.get(id)!.payload.radar as RadarSnapshot)),
  ];

  const regulars = [...stats.values()].filter((s) => Number(s.visit_days) >= MIN_VISIT_DAYS).length;
  const sent = Number(rate?.sent ?? 0);
  return {
    summary: {
      regulars,
      missing: lapsed.length,
      moneyAtRisk: lapsed.reduce((s, r) => s + Number(r.monthly_spend), 0),
      winbackRate: sent ? Math.round((Number(rate!.won) / sent) * 100) : 0,
    },
    customers,
  };
}

/**
 * Call after every SUCCESS transaction is committed (Paytm webhook, POST /dev/simulate-visit):
 * a customer with a "sent" win-back offer from the last 30 days came back → "won_back".
 */
export async function onTransactionCreated(
  merchantId: string,
  txn: { id: string; customerId: string | null; status: string; amount: number },
): Promise<string[]> {
  if (txn.status !== "SUCCESS" || !txn.customerId) return [];
  const wonBack = await getDb().begin(async (tx) => {
    const rows = await tx<{ id: string; customer_name: string | null }[]>`
      update proposals p
      set status = 'won_back',
          payload = p.payload || ${tx.json({ won_back: { transaction_id: txn.id, amount: txn.amount, at: new Date().toISOString() } } as never)}
      from customers c
      where p.merchant_id = ${merchantId} and p.customer_id = ${txn.customerId} and c.id = p.customer_id
        and p.type = 'winback_offer' and p.status = 'sent'
        and coalesce(p.executed_at, p.created_at) > now() - make_interval(days => ${WINBACK_WINDOW_DAYS})
      returning p.id, c.name as customer_name`;
    for (const r of rows) {
      await logAudit(merchantId, "system", "proposal_won_back", "proposal", r.id, {
        type: "winback_offer", customer_name: r.customer_name, transaction_id: txn.id, amount: txn.amount,
      }, tx);
    }
    return rows.map((r) => r.id);
  });
  for (const id of wonBack) emitToMerchant(merchantId, "proposal:updated", { proposalId: id, status: "won_back" });
  return wonBack;
}

