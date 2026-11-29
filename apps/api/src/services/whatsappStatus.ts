import { z } from "zod";
import { getDb } from "../lib/db";
import { env } from "../lib/env";
import { logAudit } from "../lib/audit";
import { emitToMerchant } from "../lib/realtime";
import { maskPhone, redact } from "../lib/redact";
import { reasonFor } from "../lib/whatsapp";

const errorSchema = z.object({
  code: z.union([z.string(), z.number()]).optional(), title: z.string().optional(),
  message: z.string().optional(), error_data: z.object({ details: z.string().optional() }).optional(),
});
const statusSchema = z.object({
  id: z.string(), status: z.enum(["sent", "delivered", "read", "failed"]),
  timestamp: z.string().optional(), errors: z.array(errorSchema).optional(),
  providerStatus: z.string().optional(),
  providerError: z.object({ errorCode: z.string().optional(), errorMessage: z.string().optional(), channelStatusMessage: z.string().optional() }).optional(),
});
const envelope = z.object({ provider: z.literal("twilio"), kind: z.enum(["status", "incoming"]), params: z.record(z.string(), z.string()) });
const rank: Record<string, number> = { sent: 1, failed: 2, delivered: 3, read: 4 };

async function saveStatus(s: z.infer<typeof statusSchema>) {
  const code = s.errors?.[0]?.code === undefined ? null : String(s.errors[0].code);
  const first = s.errors?.[0];
  const error = s.status === "failed" ? reasonFor(code ?? undefined,
    first?.error_data?.details ?? first?.message ?? first?.title ?? "Delivery failed") : null;
  console.log(redact(`[whatsapp] status ${s.id} ${s.status} ${code ?? ""}`));
  const event = await getDb().begin(async (tx) => {
    // Provider identity resolves the merchant; all subsequent reads/writes carry that scope.
    let matches = await tx<{ id: string; merchant_id: string }[]>`
      select id, merchant_id from messages where wa_message_id = ${s.id} and not mock`;
    // A callback can beat the sender's commit. Short bounded retries avoid losing that report.
    for (let retry = 0; matches.length === 0 && retry < 3; retry++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      matches = await tx<{ id: string; merchant_id: string }[]>`
        select id, merchant_id from messages where wa_message_id = ${s.id} and not mock`;
    }
    if (matches.length !== 1) throw new Error(`Unmatched Twilio Message SID ${s.id}; waiting for sender commit`);
    const m = matches[0]!;
    const [row] = await tx<{ status: string; proposal_id: string | null }[]>`
      select status, proposal_id from messages where merchant_id = ${m.merchant_id} and id = ${m.id} for update`;
    if (!row) return null;
    const [duplicate] = await tx`select 1 from audit_log where merchant_id = ${m.merchant_id}
      and entity_id = ${m.id} and action = 'whatsapp_status'
      and details->>'status' = ${s.status} and coalesce(details->>'code', '') = ${code ?? ""}
      and coalesce(details->>'timestamp', '') = ${s.timestamp ?? ""} limit 1`;
    if (duplicate) return null;
    const applied = (rank[s.status] ?? 0) >= (rank[row.status] ?? 0);
    if (applied) {
      await tx`update messages set status = ${s.status}, error = ${error}, error_code = ${code}
        where merchant_id = ${m.merchant_id} and id = ${m.id}`;
      if (row.proposal_id) {
        await tx`update proposals set payload = payload || ${tx.json({ delivery: {
          status: s.status, reason: error, code, at: new Date().toISOString(), mock: false,
        } } as never)}, status = case when ${s.status} = 'failed' and status = 'sent' then 'failed' else status end
          where merchant_id = ${m.merchant_id} and id = ${row.proposal_id}`;
        await logAudit(m.merchant_id, "system", "proposal_delivery_updated", "proposal", row.proposal_id,
          { message_id: m.id, status: s.status, code, error }, tx);
      }
    }
    await logAudit(m.merchant_id, "system", "whatsapp_status", "message", m.id,
      { provider: "twilio", providerMessageId: s.id, wamid: s.id, providerStatus: s.providerStatus ?? s.status,
        providerError: s.providerError ?? null, status: s.status, code, error, errors: s.errors ?? [], timestamp: s.timestamp ?? null, applied }, tx);
    return applied ? { merchantId: m.merchant_id, messageId: m.id, proposalId: row.proposal_id,
      provider: "twilio", providerMessageId: s.id, wamid: s.id, status: s.status, error, errorCode: code, at: new Date().toISOString() } : null;
  });
  if (event) {
    emitToMerchant(event.merchantId, "message:status", event);
    if (event.proposalId) emitToMerchant(event.merchantId, "proposal:updated", {
      proposalId: event.proposalId, messageStatus: event.status, reason: event.error,
    });
  }
}

async function saveIncoming(raw: unknown) {
  const parsed = z.object({ id: z.string(), from: z.string(), type: z.string(), timestamp: z.string().optional(),
    text: z.object({ body: z.string() }).optional() }).safeParse(raw);
  if (!parsed.success) return;
  const m = parsed.data;
  const isHi = /^hi[!.\s]*$/i.test(m.text?.body.trim() ?? "");
  console.log(redact(`[whatsapp] incoming ${m.id} from ${maskPhone(m.from)} ${m.type}${isHi ? " Hi" : ""}`));
  await getDb().begin(async (tx) => {
    const merchants = await tx<{ merchant_id: string }[]>`select distinct merchant_id from (
      select merchant_id from customers where regexp_replace(phone, '[^0-9]', '', 'g') = ${m.from}
      union select merchant_id from suppliers where regexp_replace(phone, '[^0-9]', '', 'g') = ${m.from}
    ) parties`;
    for (const { merchant_id: merchantId } of merchants) {
      await tx`select pg_advisory_xact_lock(hashtext(${merchantId + m.id}))`;
      const [exists] = await tx`select 1 from audit_log where merchant_id = ${merchantId}
        and action = 'whatsapp_incoming' and entity_id = ${m.id} limit 1`;
      if (!exists) await logAudit(merchantId, "system", "whatsapp_incoming", "whatsapp", m.id,
        { provider: "twilio", from: maskPhone(m.from), type: m.type, isHi, timestamp: m.timestamp ?? null }, tx);
    }
  });
}

export async function processWhatsappWebhook(payload: unknown) {
  const parsed = envelope.safeParse(payload);
  if (!parsed.success) return;
  const p = parsed.data.params;
  if (p.AccountSid !== env.TWILIO_ACCOUNT_SID) return;
  if (!/^(SM|MM)[a-f0-9]{32}$/i.test(p.MessageSid ?? "")) return;
  if (parsed.data.kind === "status") {
    const status = p.EventType === "READ" ? "read" : p.MessageStatus ?? p.SmsStatus;
    // Queued/sending are provider progress, never set our durable send queue back to queued.
    if (!["sent", "delivered", "read", "failed", "undelivered", "canceled"].includes(status ?? "")) return;
    await saveStatus(statusSchema.parse({ id: p.MessageSid, providerStatus: status,
      providerError: { errorCode: p.ErrorCode, errorMessage: p.ErrorMessage, channelStatusMessage: p.ChannelStatusMessage },
      status: ["undelivered", "canceled"].includes(status!) ? "failed" : status,
      errors: p.ErrorCode && p.ErrorCode !== "0" ? [{ code: p.ErrorCode,
        message: p.ChannelStatusMessage ?? p.ErrorMessage ?? "Twilio delivery failed" }] : [],
    }));
  } else if (p.From?.startsWith("whatsapp:") && p.To?.startsWith("whatsapp:")) {
    await saveIncoming({ id: p.MessageSid, from: p.From.replace(/^whatsapp:\+?/, ""),
      type: Number(p.NumMedia ?? "0") > 0 ? "media" : "text", text: { body: p.Body ?? "" } });
  }
}

export async function latestWhatsappDelivery() {
  if (!env.DATABASE_URL || !env.DEMO_MERCHANT_ID) return null;
  const [m] = await getDb()`select m.id, m.wa_message_id, m.status, m.error, m.error_code,
    coalesce(a.created_at, m.sent_at, m.created_at) as at, a.details->>'status' as callback_status
    from messages m left join lateral (select created_at, details from audit_log
      where merchant_id = m.merchant_id and entity_id = m.id::text and action = 'whatsapp_status'
      and details->>'applied' = 'true' order by id desc limit 1) a on true
    where m.merchant_id = ${env.DEMO_MERCHANT_ID} and not m.mock and m.wa_message_id is not null
      and (m.wa_message_id like 'SM%' or m.wa_message_id like 'MM%') and m.status <> 'queued'
      and m.status <> 'cancelled'
    order by m.created_at desc limit 1`;
  return m ? { provider: "twilio", messageId: m.id, providerMessageId: m.wa_message_id, wamid: m.wa_message_id,
    status: m.callback_status ?? (m.status === "sent" ? "accepted" : m.status),
    error: m.error, errorCode: m.error_code, at: m.at } : null;
}
