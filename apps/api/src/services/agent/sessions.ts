/**
 * Persistent voice agent sessions & drafts (agent_sessions, agent_drafts).
 * Sessions expire after 10 minutes of inactivity. Supports:
 *   - pending draft confirmation / cancellation / in-place correction
 *   - slot-filling questions (last_question)
 *   - chained multi-step flows (e.g. create customer -> continue khata entry)
 *   - numbered proposal offers (offered_proposals)
 *   - undo_last tracking (last_executed)
 */
import { getDb, type Queryable } from "../../lib/db";

const SESSION_TTL_MINUTES = 10;

export type OfferedProposal = {
  index: number;
  proposalId: string;
  type: string;
  category: string;
  title: string;
  customerName?: string | null;
  supplierName?: string | null;
  amount?: number | null;
  readAloud?: boolean;
};

export type LastExecuted = {
  kind:
    | "khata_entry"
    | "cash_sale"
    | "stock_adjust"
    | "stock_receive"
    | "price_update"
    | "proposal"
    | "proposals_bulk"
    | "add_customer"
    | "add_vendor"
    | "update_contact";
  refId: string;
  label: string;
  at: string;
  meta?: Record<string, unknown>;
};

export type AgentSessionRecord = {
  id: string;
  merchantId: string;
  pendingDraftId: string | null;
  lastQuestion: Record<string, unknown> | null;
  chainedNext: Record<string, unknown> | null;
  offeredProposals: OfferedProposal[] | null;
  lastExecuted: LastExecuted | null;
  lastPaymentCheck: { amount: number; customerName?: string; status: string; at: string } | null;
  /** Last few turns (oldest first), fed to the LLM as conversation context. */
  history: SessionTurn[];
  expiresAt: Date;
};

/** One voice turn: what the merchant said, what the agent answered, and what it was about. */
export type SessionTurn = {
  at: string;
  user: string;
  agent: string;
  actions: string[];
  itemName?: string;
  customerName?: string;
  vendorName?: string;
};

const MAX_HISTORY_TURNS = 6;

export type AgentDraftRecord = {
  id: string;
  merchantId: string;
  sessionId: string;
  type: string;
  payload: Record<string, unknown>;
  preview: Record<string, unknown>;
  status: "pending" | "confirmed" | "cancelled" | "expired";
  executedRef: Record<string, unknown> | null;
  createdAt: Date;
};

type SessionRow = {
  id: string;
  merchant_id: string;
  pending_draft_id: string | null;
  last_question: Record<string, unknown> | null;
  chained_next: Record<string, unknown> | null;
  offered_proposals: OfferedProposal[] | null;
  last_executed: LastExecuted | null;
  last_payment_check: { amount: number; customerName?: string; status: string; at: string } | null;
  history: SessionTurn[] | null;
  expires_at: Date;
};

type DraftRow = {
  id: string;
  merchant_id: string;
  session_id: string;
  type: string;
  payload: Record<string, unknown>;
  preview: Record<string, unknown>;
  status: "pending" | "confirmed" | "cancelled" | "expired";
  executed_ref: Record<string, unknown> | null;
  created_at: Date;
};

const toSession = (r: SessionRow): AgentSessionRecord => ({
  id: r.id,
  merchantId: r.merchant_id,
  pendingDraftId: r.pending_draft_id,
  lastQuestion: r.last_question,
  chainedNext: r.chained_next,
  offeredProposals: r.offered_proposals,
  lastExecuted: r.last_executed,
  lastPaymentCheck: r.last_payment_check,
  history: Array.isArray(r.history) ? r.history : [],
  expiresAt: r.expires_at,
});

const toDraft = (r: DraftRow): AgentDraftRecord => ({
  id: r.id,
  merchantId: r.merchant_id,
  sessionId: r.session_id,
  type: r.type,
  payload: r.payload ?? {},
  preview: r.preview ?? {},
  status: r.status,
  executedRef: r.executed_ref,
  createdAt: r.created_at,
});

/** Load an active (non-expired) session or create a fresh one. */
export async function getOrCreateSession(merchantId: string, sessionId?: string | null): Promise<AgentSessionRecord> {
  const db = getDb();
  if (sessionId) {
    const [existing] = await db<SessionRow[]>`
      select * from agent_sessions
      where id = ${sessionId} and merchant_id = ${merchantId} and expires_at > now()`;
    if (existing) {
      const [touched] = await db<SessionRow[]>`
        update agent_sessions
        set expires_at = now() + make_interval(mins => ${SESSION_TTL_MINUTES}), updated_at = now()
        where id = ${existing.id}
        returning *`;
      return toSession(touched!);
    }
  }
  const [created] = await db<SessionRow[]>`
    insert into agent_sessions (merchant_id, expires_at)
    values (${merchantId}, now() + make_interval(mins => ${SESSION_TTL_MINUTES}))
    returning *`;
  return toSession(created!);
}

export async function loadSession(merchantId: string, sessionId: string, db: Queryable = getDb()): Promise<AgentSessionRecord | undefined> {
  const [row] = await db<SessionRow[]>`
    select * from agent_sessions where id = ${sessionId} and merchant_id = ${merchantId}`;
  return row ? toSession(row) : undefined;
}

export async function updateSession(
  merchantId: string,
  sessionId: string,
  patch: {
    pendingDraftId?: string | null;
    lastQuestion?: Record<string, unknown> | null;
    chainedNext?: Record<string, unknown> | null;
    offeredProposals?: OfferedProposal[] | null;
    lastExecuted?: LastExecuted | null;
    lastPaymentCheck?: { amount: number; customerName?: string; status: string; at: string } | null;
  },
  db: Queryable = getDb(),
): Promise<void> {
  const current = await loadSession(merchantId, sessionId, db);
  if (!current) return;
  const nextPending = patch.pendingDraftId !== undefined ? patch.pendingDraftId : current.pendingDraftId;
  const nextQuestion = patch.lastQuestion !== undefined ? patch.lastQuestion : current.lastQuestion;
  const nextChained = patch.chainedNext !== undefined ? patch.chainedNext : current.chainedNext;
  const nextOffers = patch.offeredProposals !== undefined ? patch.offeredProposals : current.offeredProposals;
  const nextExecuted = patch.lastExecuted !== undefined ? patch.lastExecuted : current.lastExecuted;
  const nextPayCheck = patch.lastPaymentCheck !== undefined ? patch.lastPaymentCheck : current.lastPaymentCheck;

  await db`
    update agent_sessions
    set pending_draft_id = ${nextPending},
        last_question = ${nextQuestion ? db.json(nextQuestion as never) : null},
        chained_next = ${nextChained ? db.json(nextChained as never) : null},
        offered_proposals = ${nextOffers ? db.json(nextOffers as never) : null},
        last_executed = ${nextExecuted ? db.json(nextExecuted as never) : null},
        last_payment_check = ${nextPayCheck ? db.json(nextPayCheck as never) : null},
        expires_at = now() + make_interval(mins => ${SESSION_TTL_MINUTES}),
        updated_at = now()
    where id = ${sessionId} and merchant_id = ${merchantId}`;
}

/** Append one turn to the session history (keeps the last MAX_HISTORY_TURNS). */
export async function appendSessionTurn(merchantId: string, sessionId: string, turn: SessionTurn): Promise<void> {
  const db = getDb();
  const clean: SessionTurn = { ...turn, user: turn.user.slice(0, 200), agent: turn.agent.slice(0, 240) };
  await db`
    update agent_sessions
    set history = (
      select coalesce(jsonb_agg(t order by ord), '[]'::jsonb) from (
        select t, ord from jsonb_array_elements(coalesce(history, '[]'::jsonb) || ${db.json([clean] as never)}::jsonb)
          with ordinality as x(t, ord)
        order by ord desc limit ${MAX_HISTORY_TURNS}
      ) last
    ),
    updated_at = now()
    where id = ${sessionId} and merchant_id = ${merchantId}`;
}

export async function createAgentDraft(input: {
  merchantId: string;
  sessionId: string;
  type: string;
  payload: Record<string, unknown>;
  preview: Record<string, unknown>;
}): Promise<AgentDraftRecord> {
  return getDb().begin(async (tx) => {
    // Expire earlier pending drafts in this session so only one draft is active per session
    await tx`
      update agent_drafts set status = 'expired', updated_at = now()
      where session_id = ${input.sessionId} and merchant_id = ${input.merchantId} and status = 'pending'`;

    const [row] = await tx<DraftRow[]>`
      insert into agent_drafts (merchant_id, session_id, type, payload, preview, status)
      values (${input.merchantId}, ${input.sessionId}, ${input.type}, ${tx.json(input.payload as never)}, ${tx.json(input.preview as never)}, 'pending')
      returning *`;
    await tx`
      update agent_sessions
      set pending_draft_id = ${row!.id},
          last_question = null,
          expires_at = now() + make_interval(mins => ${SESSION_TTL_MINUTES}),
          updated_at = now()
      where id = ${input.sessionId} and merchant_id = ${input.merchantId}`;
    return toDraft(row!);
  });
}

export async function getPendingDraft(merchantId: string, sessionId: string): Promise<AgentDraftRecord | undefined> {
  const [row] = await getDb()<DraftRow[]>`
    select d.* from agent_drafts d
    join agent_sessions s on s.id = d.session_id
    where d.session_id = ${sessionId} and d.merchant_id = ${merchantId}
      and d.status = 'pending' and s.expires_at > now()
    order by d.created_at desc limit 1`;
  return row ? toDraft(row) : undefined;
}

export async function loadDraftById(merchantId: string, draftId: string, db: Queryable = getDb()): Promise<AgentDraftRecord | undefined> {
  const [row] = await db<DraftRow[]>`
    select * from agent_drafts where id = ${draftId} and merchant_id = ${merchantId}`;
  return row ? toDraft(row) : undefined;
}

export async function updatePendingDraft(
  merchantId: string,
  draftId: string,
  patch: { type?: string; payload: Record<string, unknown>; preview: Record<string, unknown> },
): Promise<AgentDraftRecord | undefined> {
  const [row] = await getDb()<DraftRow[]>`
    update agent_drafts
    set type = coalesce(${patch.type ?? null}, type),
        payload = ${getDb().json(patch.payload as never)},
        preview = ${getDb().json(patch.preview as never)},
        updated_at = now()
    where id = ${draftId} and merchant_id = ${merchantId} and status = 'pending'
    returning *`;
  return row ? toDraft(row) : undefined;
}

export async function markDraftStatus(
  merchantId: string,
  draftId: string,
  status: "confirmed" | "cancelled" | "expired",
  executedRef?: Record<string, unknown> | null,
): Promise<AgentDraftRecord | undefined> {
  return getDb().begin(async (tx) => {
    const [row] = await tx<DraftRow[]>`
      update agent_drafts
      set status = ${status},
          executed_ref = ${executedRef ? tx.json(executedRef as never) : null},
          updated_at = now()
      where id = ${draftId} and merchant_id = ${merchantId}
      returning *`;
    if (row) {
      await tx`
        update agent_sessions
        set pending_draft_id = case when pending_draft_id = ${draftId} then null else pending_draft_id end,
            updated_at = now()
        where id = ${row.session_id} and merchant_id = ${merchantId}`;
    }
    return row ? toDraft(row) : undefined;
  });
}
