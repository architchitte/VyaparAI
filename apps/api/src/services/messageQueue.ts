/**
 * WhatsApp send queue with an UNDO GRACE PERIOD. Executors never send: they queue a messages row
 * (status "queued", send_at = now + SEND_DELAY_SECONDS). The dispatcher (every 5 s, plus a sweep at
 * startup) sends due rows through lib/whatsapp.ts. Undo before send_at → "cancelled", nothing is sent.
 *
 * Race safety: the dispatcher sends each message inside a transaction that holds the row lock
 * (FOR UPDATE SKIP LOCKED). An undo that arrives mid-send waits for that lock, then sees "sent"
 * and reports "message pehle hi chala gaya".
 */
import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { env } from "../lib/env";
import { emitToMerchant } from "../lib/realtime";
import { sendText } from "../lib/whatsapp";

export type QueueInput = {
  merchantId: string;
  proposalId: string;
  customerId: string | null;
  toPhone: string;
  body: string;
  templateName: string;
};

export async function queueMessage(input: QueueInput, db: Queryable = getDb()): Promise<{ id: string; sendAt: Date }> {
  const [row] = await db<{ id: string; send_at: Date }[]>`
    insert into messages (merchant_id, proposal_id, customer_id, to_phone, template_name, body, status, send_at)
    values (${input.merchantId}, ${input.proposalId}, ${input.customerId}, ${input.toPhone}, ${input.templateName},
            ${input.body}, 'queued', now() + make_interval(secs => ${env.SEND_DELAY_SECONDS}))
    returning id, send_at`;
  await logAudit(input.merchantId, "system", "message_queued", "message", row!.id, {
    proposal_id: input.proposalId, send_at: row!.send_at.toISOString(), delay_seconds: env.SEND_DELAY_SECONDS,
  }, db);
  return { id: row!.id, sendAt: row!.send_at };
}

export type CancelResult = { cancelled: number; alreadySent: boolean; sentAt: string | null };

/** Cancel this proposal's queued messages (call inside the undo transaction). */
export async function cancelQueuedMessages(merchantId: string, proposalId: string, db: Queryable): Promise<CancelResult> {
  const cancelled = await db<{ id: string }[]>`
    update messages set status = 'cancelled', cancelled_at = now()
    where merchant_id = ${merchantId} and proposal_id = ${proposalId} and status = 'queued'
    returning id`;
  for (const m of cancelled) {
    await logAudit(merchantId, "merchant", "message_cancelled", "message", m.id, { proposal_id: proposalId }, db);
  }
  const [sent] = await db<{ sent_at: Date | null }[]>`
    select sent_at from messages
    where merchant_id = ${merchantId} and proposal_id = ${proposalId} and status in ('sent', 'delivered', 'read')
    order by sent_at desc nulls last limit 1`;
  return { cancelled: cancelled.length, alreadySent: Boolean(sent), sentAt: sent?.sent_at?.toISOString() ?? null };
}

type DueRow = {
  id: string; merchant_id: string; proposal_id: string | null; to_phone: string; body: string;
  proposal_status: string | null;
};

type Outcome = { merchantId: string; proposalId: string | null; proposalStatus: string | null; messageStatus: string; reason?: string };

/** Send ONE due message (locked for the duration of the send). null when nothing is due. */
async function dispatchOne(): Promise<Outcome | null> {
  return getDb().begin(async (tx) => {
    const [m] = await tx<DueRow[]>`
      select m.id, m.merchant_id, m.proposal_id, m.to_phone, m.body, p.status as proposal_status
      from messages m left join proposals p on p.id = m.proposal_id
      where m.status = 'queued' and m.send_at <= now()
      order by m.send_at
      limit 1
      for update of m skip locked`;
    if (!m) return null;

    // Proposal withdrawn some other way (rejected / undone / failed): never send.
    if (m.proposal_status && !["approved", "sent"].includes(m.proposal_status)) {
      await tx`update messages set status = 'cancelled', cancelled_at = now() where id = ${m.id}`;
      return { merchantId: m.merchant_id, proposalId: m.proposal_id, proposalStatus: m.proposal_status, messageStatus: "cancelled" };
    }

    const result = await sendText(m.to_phone, m.body);
    if (result.status === "sent") {
      await tx`
        update messages set status = 'sent', sent_at = now(), wa_message_id = ${result.waMessageId},
               mock = ${result.mock}, note = ${result.note ?? null}
        where id = ${m.id}`;
      await logAudit(m.merchant_id, "system", "message_sent", "message", m.id, {
        proposal_id: m.proposal_id, mock: result.mock, note: result.note ?? null, wa_message_id: result.waMessageId,
      }, tx);
      if (m.proposal_id) {
        await tx`
          update proposals set payload = payload || ${tx.json({ delivery: { status: "sent", at: new Date().toISOString(), mock: result.mock, note: result.note ?? null } } as never)}
          where id = ${m.proposal_id}`;
      }
      return { merchantId: m.merchant_id, proposalId: m.proposal_id, proposalStatus: m.proposal_status, messageStatus: "sent" };
    }

    await tx`
      update messages set status = 'failed', error = ${result.reason}, error_code = ${result.code ?? null}
      where id = ${m.id}`;
    await logAudit(m.merchant_id, "system", "message_failed", "message", m.id, {
      proposal_id: m.proposal_id, reason: result.reason, code: result.code ?? null,
    }, tx);
    let proposalStatus = m.proposal_status;
    if (m.proposal_id && m.proposal_status === "sent") {
      proposalStatus = "failed";
      await tx`
        update proposals set status = 'failed',
               payload = payload || ${tx.json({ delivery: { status: "failed", reason: result.reason, code: result.code ?? null } } as never)}
        where id = ${m.proposal_id}`;
    }
    return { merchantId: m.merchant_id, proposalId: m.proposal_id, proposalStatus, messageStatus: "failed", reason: result.reason };
  });
}

let sweeping = false;

/** Send every due message. Returns how many were handled. Never throws. */
export async function dispatchDue(max = 25): Promise<number> {
  if (sweeping) return 0;
  sweeping = true;
  let handled = 0;
  try {
    while (handled < max) {
      const outcome = await dispatchOne();
      if (!outcome) break;
      handled++;
      if (outcome.proposalId) {
        emitToMerchant(outcome.merchantId, "proposal:updated", {
          proposalId: outcome.proposalId, status: outcome.proposalStatus, messageStatus: outcome.messageStatus,
          ...(outcome.reason ? { reason: outcome.reason } : {}),
        });
      }
    }
  } catch (err) {
    console.error(`[messages] dispatcher error: ${err instanceof Error ? err.message : err}`);
  } finally {
    sweeping = false;
  }
  return handled;
}

let timer: NodeJS.Timeout | undefined;

/** Sweep now (messages that came due while the API was down), then every 5 s. */
export function startDispatcher(): void {
  if (timer) return;
  void dispatchDue();
  timer = setInterval(() => void dispatchDue(), 5000);
  timer.unref();
}
