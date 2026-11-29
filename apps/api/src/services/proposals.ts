/**
 * The safety layer. AI and job code may only PROPOSE actions (createProposal). Nothing runs
 * until the merchant approves; then the matching executor runs. Every step goes to audit_log,
 * and an executed proposal can be undone for a short time.
 *
 * pending ──approve──▶ approved ──execute──▶ sent | done ──undo (≤10 min)──▶ undone
 *    └────reject────▶ rejected               └─(executor error)─▶ failed
 */
import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { AppError, badRequest, conflict, notFound } from "../lib/errors";
import type { MerchantContext } from "../lib/merchant";
import { claimExecutors } from "./executors";
import type { ProposalRecord, ProposalStatus, ProposalType } from "./executors/types";
import { applyEdits, parsePayload, proposalTitle, TYPE_LABELS, type ProposalEdits } from "./proposalPayloads";

// The only place executors are obtained (see services/executors/index.ts).
const executors = claimExecutors("services/proposals.ts");

export const PROPOSAL_UNDO_WINDOW_MINUTES = 10;

type ProposalDbRow = {
  id: string;
  merchant_id: string;
  type: ProposalType;
  customer_id: string | null;
  supplier_id: string | null;
  payload: Record<string, unknown>;
  reason: string;
  priority: number;
  status: ProposalStatus;
  created_by: string;
  approved_at: Date | null;
  executed_at: Date | null;
  created_at: Date;
  customer_name: string | null;
  supplier_name: string | null;
};

export type ProposalCategory = "stock_order" | "festive_restock" | "udhaar" | "payment" | "clearance";

export type ProposalView = {
  id: string;
  type: ProposalType;
  category: ProposalCategory;
  typeLabel: string;
  title: string;
  reason: string;
  payload: Record<string, unknown>;
  preview: { message: string | null; offerAmount: number | null; amount: number | null; items: unknown[] | null };
  priority: number;
  status: ProposalStatus;
  createdBy: string;
  customer: { id: string; name: string | null } | null;
  supplier: { id: string; name: string | null } | null;
  createdAt: string;
  approvedAt: string | null;
  executedAt: string | null;
  /** Until when POST /proposals/:id/undo is allowed (null if not undoable). */
  undoableUntil: string | null;
};

function categoryOf(type: ProposalType, p: Record<string, unknown>): ProposalCategory {
  if (type === "udhaar_reminder") return "udhaar";
  if (type === "clearance_offer") return "clearance";
  if (type === "restock_order") {
    const hasFestivalObj = p.festival !== null && p.festival !== undefined;
    const hasFestivalLine = Array.isArray(p.items) && p.items.some((i) => (i as { kind?: string } | null)?.kind === "festival");
    return hasFestivalObj || hasFestivalLine ? "festive_restock" : "stock_order";
  }
  return "payment";
}

function toView(row: ProposalDbRow): ProposalView {
  const p = row.payload ?? {};
  const undoable = (row.status === "sent" || row.status === "done") && row.executed_at;
  const messagePreview =
    typeof p.messagePreview === "string"
      ? p.messagePreview
      : typeof p.preview_message === "string"
        ? p.preview_message
        : typeof p.message === "string"
          ? p.message
          : undefined;
  const total = typeof p.total === "number" ? p.total : typeof p.estimated_cost === "number" ? p.estimated_cost : undefined;
  const vendorName = row.supplier_name ?? (typeof p.supplier === "string" ? p.supplier : undefined);
  const amount = typeof p.amount === "number" ? p.amount : typeof p.offer_amount === "number" ? p.offer_amount : undefined;
  const enrichedPayload: Record<string, unknown> = {
    ...p,
    ...(messagePreview !== undefined ? { messagePreview } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(vendorName !== undefined ? { vendorName } : {}),
    ...(row.customer_name ? { customerName: row.customer_name } : {}),
    ...(amount !== undefined ? { amount } : {}),
  };

  return {
    id: row.id,
    type: row.type,
    category: categoryOf(row.type, p),
    typeLabel: TYPE_LABELS[row.type],
    title: proposalTitle(row.type, p, { customer: row.customer_name, supplier: row.supplier_name }),
    reason: row.reason,
    payload: enrichedPayload,
    preview: {
      message: typeof p.message === "string" ? p.message : null,
      offerAmount: typeof p.offer_amount === "number" ? p.offer_amount : null,
      amount: typeof p.amount === "number" ? p.amount : null,
      items: Array.isArray(p.items) ? p.items : null,
    },
    priority: Number(row.priority),
    status: row.status,
    createdBy: row.created_by,
    customer: row.customer_id ? { id: row.customer_id, name: row.customer_name } : null,
    supplier: row.supplier_id ? { id: row.supplier_id, name: row.supplier_name } : null,
    createdAt: row.created_at.toISOString(),
    approvedAt: row.approved_at?.toISOString() ?? null,
    executedAt: row.executed_at?.toISOString() ?? null,
    undoableUntil: undoable
      ? new Date(row.executed_at!.getTime() + PROPOSAL_UNDO_WINDOW_MINUTES * 60_000).toISOString()
      : null,
  };
}

const toRecord = (row: ProposalDbRow): ProposalRecord => ({
  id: row.id,
  merchantId: row.merchant_id,
  type: row.type,
  customerId: row.customer_id,
  supplierId: row.supplier_id,
  payload: row.payload ?? {},
  reason: row.reason,
  status: row.status,
  approvedAt: row.approved_at,
  executedAt: row.executed_at,
});

async function loadProposal(db: Queryable, merchantId: string, id: string, lock = false): Promise<ProposalDbRow> {
  const [row] = await db<ProposalDbRow[]>`
    select p.*, c.name as customer_name, s.name as supplier_name
    from proposals p
    left join customers c on c.id = p.customer_id and c.merchant_id = p.merchant_id
    left join suppliers s on s.id = p.supplier_id and s.merchant_id = p.merchant_id
    where p.merchant_id = ${merchantId} and p.id = ${id}
    ${lock ? db`for update of p` : db``}`;
  if (!row) throw notFound("Proposal");
  return row;
}

export type CreateProposalInput = {
  merchantId: string;
  type: ProposalType;
  customerId?: string | null;
  supplierId?: string | null;
  payload: Record<string, unknown>;
  reason: string;
  priority?: number;
  /** "merchant" when the merchant's own tap creates it (e.g. "Yaad dilao"); default "agent". */
  createdBy?: "agent" | "merchant";
  /**
   * Merchant only (udhaar_reminder, restock_order): don't treat a SENT one as a duplicate (the
   * merchant asked for this reminder / order). Pending / approved ones still dedupe.
   */
  allowResend?: boolean;
};

/** The ONLY way AI / job code may create an action. Always starts as "pending".
 * Deduplicates active (pending/approved/sent) proposals per customer/vendor + type so retries never
 * create duplicates. For udhaar_reminder, a sent reminder older than 7 days allows a fresh follow-up.
 */
export async function createProposalWithMeta(input: CreateProposalInput): Promise<{ proposal: ProposalView; created: boolean }> {
  const payload = parsePayload(input.type, input.payload);
  if (!input.reason.trim()) throw badRequest("REASON_REQUIRED", "A proposal needs a reason (Kyun?)");

  return getDb().begin(async (tx) => {
    const [merchant] = await tx<{ max_offer_amount: number }[]>`
      select max_offer_amount from merchants where id = ${input.merchantId}`;
    if (!merchant) throw notFound("Merchant");
    if (input.type === "winback_offer" && Number(payload.offer_amount) > Number(merchant.max_offer_amount)) {
      throw badRequest("OFFER_TOO_HIGH", `Offer is above the merchant's limit of ₹${merchant.max_offer_amount}`);
    }
    if (input.customerId) {
      const [c] = await tx`select 1 from customers where merchant_id = ${input.merchantId} and id = ${input.customerId}`;
      if (!c) throw notFound("Customer");
    }
    if (input.supplierId) {
      const [s] = await tx`select 1 from suppliers where merchant_id = ${input.merchantId} and id = ${input.supplierId}`;
      if (!s) throw notFound("Supplier");
    }

    const isFestive = input.type === "restock_order" && payload.festival !== null && payload.festival !== undefined;
    const resend = input.type === "udhaar_reminder" && input.allowResend === true && input.createdBy === "merchant";
    const customerStatusCond =
      resend
        ? tx`p.status in ('pending', 'approved')`
        : input.type === "udhaar_reminder"
        ? tx`(p.status in ('pending', 'approved') or (p.status = 'sent' and coalesce(p.executed_at, p.created_at) > now() - interval '7 days'))`
        : tx`p.status in ('pending', 'approved', 'sent')`;

    if (input.customerId) {
      const [existingCustomer] = await tx<ProposalDbRow[]>`
        select p.*, c.name as customer_name, s.name as supplier_name
        from proposals p
        left join customers c on c.id = p.customer_id and c.merchant_id = p.merchant_id
        left join suppliers s on s.id = p.supplier_id and s.merchant_id = p.merchant_id
        where p.merchant_id = ${input.merchantId}
          and p.customer_id = ${input.customerId}
          and p.type = ${input.type}
          and ${customerStatusCond}
        order by p.created_at desc limit 1`;
      if (existingCustomer) return { proposal: toView(existingCustomer), created: false };
    }
    if (input.supplierId) {
      const [existingSupplier] = await tx<ProposalDbRow[]>`
        select p.*, c.name as customer_name, s.name as supplier_name
        from proposals p
        left join customers c on c.id = p.customer_id and c.merchant_id = p.merchant_id
        left join suppliers s on s.id = p.supplier_id and s.merchant_id = p.merchant_id
        where p.merchant_id = ${input.merchantId}
          and p.supplier_id = ${input.supplierId}
          and p.type = ${input.type}
          and ${
            input.allowResend === true && input.createdBy === "merchant"
              ? tx`p.status in ('pending', 'approved')`
              : tx`p.status in ('pending', 'approved', 'sent')`
          }
          ${
            input.type === "restock_order"
              ? isFestive
                ? tx`and (p.payload ? 'festival' and jsonb_typeof(p.payload->'festival') <> 'null')`
                : tx`and not (p.payload ? 'festival' and jsonb_typeof(p.payload->'festival') <> 'null')`
              : tx``
          }
        order by p.created_at desc limit 1`;
      if (existingSupplier) return { proposal: toView(existingSupplier), created: false };
    }
    if (!input.customerId && input.type === "payment_followup") {
      const linkId = typeof payload.link_id === "string" ? payload.link_id : null;
      const txnId = typeof payload.transaction_id === "string" ? payload.transaction_id : null;
      const [existingFollowup] = await tx<ProposalDbRow[]>`
        select p.*, c.name as customer_name, s.name as supplier_name
        from proposals p
        left join customers c on c.id = p.customer_id and c.merchant_id = p.merchant_id
        left join suppliers s on s.id = p.supplier_id and s.merchant_id = p.merchant_id
        where p.merchant_id = ${input.merchantId}
          and p.type = 'payment_followup'
          and p.status in ('pending', 'approved', 'sent')
          and (
            ${linkId ? tx`p.payload->>'link_id' = ${linkId}` : tx`false`}
            or ${txnId ? tx`p.payload->>'transaction_id' = ${txnId}` : tx`false`}
          )
        order by p.created_at desc limit 1`;
      if (existingFollowup) return { proposal: toView(existingFollowup), created: false };
    }

    const [inserted] = await tx<{ id: string }[]>`
      insert into proposals (merchant_id, type, customer_id, supplier_id, payload, reason, priority, status, created_by)
      values (${input.merchantId}, ${input.type}, ${input.customerId ?? null}, ${input.supplierId ?? null},
              ${tx.json(payload as never)}, ${input.reason}, ${input.priority ?? 0}, 'pending', ${input.createdBy ?? "agent"})
      returning id`;
    const id = inserted!.id;
    await logAudit(input.merchantId, input.createdBy ?? "agent", "proposal_created", "proposal", id, { type: input.type, reason: input.reason }, tx);
    return { proposal: toView(await loadProposal(tx, input.merchantId, id)), created: true };
  });
}

export async function createProposal(input: CreateProposalInput): Promise<ProposalView> {
  return (await createProposalWithMeta(input)).proposal;
}

/**
 * Replace the payload / reason / priority of a proposal that is STILL PENDING (e.g. restockScan
 * refreshing today's order instead of adding a duplicate). Never executes anything.
 */
export async function updatePendingProposal(
  merchantId: string,
  id: string,
  input: { type: ProposalType; payload: Record<string, unknown>; reason: string; priority?: number; actor: "agent" | "merchant" },
): Promise<ProposalView> {
  const payload = parsePayload(input.type, input.payload);
  if (!input.reason.trim()) throw badRequest("REASON_REQUIRED", "A proposal needs a reason (Kyun?)");
  return getDb().begin(async (tx) => {
    const row = await loadProposal(tx, merchantId, id, true);
    if (row.type !== input.type) throw badRequest("WRONG_TYPE", `Proposal is a ${row.type}, not ${input.type}`);
    if (row.status !== "pending") throw conflict("PROPOSAL_NOT_PENDING", `Proposal is already ${row.status}`);
    await tx`
      update proposals
      set payload = ${tx.json(payload as never)}, reason = ${input.reason}, priority = ${input.priority ?? Number(row.priority)}
      where merchant_id = ${merchantId} and id = ${id}`;
    await logAudit(merchantId, input.actor, "proposal_updated", "proposal", id, { type: input.type, reason: input.reason }, tx);
    return toView(await loadProposal(tx, merchantId, id));
  });
}

export async function listProposals(
  merchantId: string,
  filter: { status?: ProposalStatus | "history"; type?: ProposalType; category?: ProposalCategory; limit: number },
): Promise<ProposalView[]> {
  const db = getDb();
  const statusCond =
    filter.status === "history"
      ? db`and p.status <> 'pending'`
      : filter.status
        ? db`and p.status = ${filter.status}`
        : db``;

  const isFestiveExpr = db`(
    (p.payload ? 'festival' and jsonb_typeof(p.payload->'festival') <> 'null')
    or exists (select 1 from jsonb_array_elements(coalesce(p.payload->'items', '[]'::jsonb)) it where it->>'kind' = 'festival')
  )`;

  const catCond = !filter.category
    ? db``
    : filter.category === "udhaar"
      ? db`and p.type = 'udhaar_reminder'`
      : filter.category === "festive_restock"
        ? db`and p.type = 'restock_order' and ${isFestiveExpr}`
        : filter.category === "stock_order"
          ? db`and p.type = 'restock_order' and not ${isFestiveExpr}`
          : filter.category === "clearance"
            ? db`and p.type = 'clearance_offer'`
            : db`and p.type in ('payment_followup', 'loan_nudge')`;

  const rows = await db<ProposalDbRow[]>`
    select p.*, c.name as customer_name, s.name as supplier_name
    from proposals p
    left join customers c on c.id = p.customer_id and c.merchant_id = p.merchant_id
    left join suppliers s on s.id = p.supplier_id and s.merchant_id = p.merchant_id
    where p.merchant_id = ${merchantId}
      and p.type <> 'winback_offer'
      ${statusCond}
      ${filter.type ? db`and p.type = ${filter.type}` : db``}
      ${catCond}
    order by ${filter.status === "pending" ? db`p.priority desc,` : db``} p.created_at desc
    limit ${filter.limit}`;
  return rows.map(toView);
}

export async function getProposal(merchantId: string, id: string): Promise<ProposalView> {
  return toView(await loadProposal(getDb(), merchantId, id));
}

/** Merchant approved → apply edits → run the executor → record the outcome. */
export async function approveProposal(merchant: MerchantContext, id: string, edits: ProposalEdits = {}) {
  const db = getDb();

  // 1) Lock, check it's still pending, apply edits, mark approved (committed before executing,
  //    so a slow executor never holds the lock and a double tap gets 409).
  const approved = await db.begin(async (tx) => {
    const row = await loadProposal(tx, merchant.id, id, true);
    if (row.status !== "pending") throw conflict("PROPOSAL_NOT_PENDING", `Proposal is already ${row.status}`);
    const payload = applyEdits(row.type, row.payload ?? {}, edits, merchant.maxOfferAmount);
    await tx`
      update proposals set payload = ${tx.json(payload as never)}, status = 'approved', approved_at = now()
      where merchant_id = ${merchant.id} and id = ${id}`;
    await logAudit(merchant.id, "merchant", "proposal_approved", "proposal", id, {
      type: row.type, edits: Object.keys(edits).length ? edits : null,
    }, tx);
    return loadProposal(tx, merchant.id, id);
  });

  // 2) Execute.
  try {
    const result = await executors[approved.type].execute(toRecord(approved));
    await db.begin(async (tx) => {
      await tx`
        update proposals
        set status = ${result.status}, executed_at = now(),
            payload = payload || ${tx.json({ ...(result.payloadPatch ?? {}), execution: result.details } as never)}
        where merchant_id = ${merchant.id} and id = ${id}`;
      await logAudit(merchant.id, "system", "proposal_executed", "proposal", id, {
        type: approved.type, status: result.status, ...result.details,
      }, tx);
    });
    return { proposal: await getProposal(merchant.id, id), execution: result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.begin(async (tx) => {
      await tx`update proposals set status = 'failed' where merchant_id = ${merchant.id} and id = ${id}`;
      await logAudit(merchant.id, "system", "proposal_execution_failed", "proposal", id, { type: approved.type, error: message }, tx);
    });
    throw new AppError(502, "EXECUTION_FAILED", `Approved, but running it failed: ${message}`);
  }
}

export async function rejectProposal(merchantId: string, id: string, reason?: string): Promise<ProposalView> {
  return getDb().begin(async (tx) => {
    const row = await loadProposal(tx, merchantId, id, true);
    if (row.status !== "pending") throw conflict("PROPOSAL_NOT_PENDING", `Proposal is already ${row.status}`);
    await tx`
      update proposals
      set status = 'rejected', payload = payload || ${tx.json({ rejection_reason: reason ?? null } as never)}
      where merchant_id = ${merchantId} and id = ${id}`;
    await logAudit(merchantId, "merchant", "proposal_rejected", "proposal", id, { type: row.type, reason: reason ?? null }, tx);
    return toView(await loadProposal(tx, merchantId, id));
  });
}

/** Undo an executed proposal within the undo window (calls the executor's undo). */
export async function undoProposal(merchantId: string, id: string) {
  return getDb().begin(async (tx) => {
    const row = await loadProposal(tx, merchantId, id, true);
    if (row.status === "undone") throw conflict("ALREADY_UNDONE", "This action was already undone");
    if ((row.status !== "sent" && row.status !== "done") || !row.executed_at) {
      throw conflict("NOT_UNDOABLE", `Only executed actions can be undone (status is ${row.status})`);
    }
    const ageMinutes = (Date.now() - row.executed_at.getTime()) / 60_000;
    if (ageMinutes > PROPOSAL_UNDO_WINDOW_MINUTES) {
      throw conflict("UNDO_WINDOW_EXPIRED", `Actions can only be undone within ${PROPOSAL_UNDO_WINDOW_MINUTES} minutes`);
    }

    const result = await executors[row.type].undo(toRecord(row), tx);
    await tx`
      update proposals set status = 'undone', payload = payload || ${tx.json({ undo: result.details } as never)}
      where merchant_id = ${merchantId} and id = ${id}`;
    await logAudit(merchantId, "merchant", "proposal_undone", "proposal", id, { type: row.type, ...result.details }, tx);
    return { proposal: toView(await loadProposal(tx, merchantId, id)), undo: result };
  });
}
