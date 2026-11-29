import { getDb } from "../lib/db";
import { formatAgo } from "../lib/time";
import type { ProposalType } from "./executors/types";
import { TYPE_LABELS } from "./proposalPayloads";

type AuditDbRow = {
  id: number;
  actor: "agent" | "merchant" | "system";
  action: string;
  entity: string | null;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: Date;
};

const ACTOR_BADGES = {
  agent: { label: "AI", labelHi: "AI", color: "violet" },
  merchant: { label: "You", labelHi: "आप", color: "blue" },
  system: { label: "System", labelHi: "सिस्टम", color: "gray" },
} as const;

/** Readable Hindi line for an audit row. */
function describe(row: AuditDbRow): string {
  const d = row.details ?? {};
  const type = TYPE_LABELS[d.type as ProposalType] ?? "सुझाव";
  const name = (d.customer_name as string | undefined) ?? "ग्राहक";
  const amount = d.amount !== undefined ? `₹${d.amount}` : "";
  switch (row.action) {
    case "proposal_created": return `AI ने सुझाव दिया: ${type}`;
    case "proposal_approved": return `आपने मंज़ूरी दी: ${type}`;
    case "proposal_rejected": return `आपने मना किया: ${type}`;
    case "proposal_executed": return `पूरा हुआ: ${type}`;
    case "proposal_execution_failed": return `नहीं हो पाया: ${type}`;
    case "proposal_undone": return `वापस लिया: ${type}`;
    case "khata_entry_created":
      return d.type === "payment" ? `${name} से ${amount} जमा` : `${name} के खाते में ${amount} उधार`;
    case "khata_entry_undone": return `खाता एंट्री वापस ली: ${name} ${amount}`;
    case "customer_created": return `नया ग्राहक जोड़ा: ${name}`;
    case "proposal_won_back": return `${name} वापस आए (ऑफ़र काम आया)`;
    case "message_queued": return "WhatsApp मैसेज कतार में (कुछ सेकंड में जाएगा)";
    case "message_sent": return d.mock ? "WhatsApp मैसेज भेजा (टेस्ट)" : "WhatsApp मैसेज भेजा";
    case "message_failed": return `WhatsApp मैसेज नहीं गया: ${d.reason ?? ""}`;
    case "message_cancelled": return "WhatsApp मैसेज रोका गया";
    case "payment_link_created": return `Paytm लिंक बनाया ${amount}`;
    case "payment_link_cancelled": return "Paytm लिंक रद्द किया";
    case "payment_received": return `${name} से ${amount} मिले`;
    case "briefing_generated": return "AI ने आज का हिसाब तैयार किया";
    case "briefing_audio_saved": return "आज के हिसाब की आवाज़ सेव की";
    case "loan_score_computed": return `लोन स्कोर निकाला: ${d.score ?? ""}/100`;
    case "merchant_updated": return "दुकान की जानकारी अपडेट की";
    case "vendor_created": return `नया सप्लायर जोड़ा: ${d.name ?? ""}`;
    case "vendor_updated": return "सप्लायर की जानकारी अपडेट की";
    case "vendor_archived": return `सप्लायर आर्काइव किया: ${d.name ?? ""}`;
    case "vendor_deleted": return `सप्लायर हटाया: ${d.name ?? ""}`;
    case "inventory_item_created": return `नया सामान जोड़ा: ${d.name ?? ""}`;
    case "inventory_item_updated": return "सामान की जानकारी अपडेट की";
    case "inventory_item_archived": return `सामान हटाया: ${d.name ?? ""}`;
    case "inventory_adjusted": return `स्टॉक बदला: ${d.name ?? ""} (${d.after ?? ""})`;
    case "cash_sale_created": return `नकद बिक्री दर्ज: ${amount}`;
    case "cash_sale_undone": return `नकद बिक्री वापस ली: ${amount}`;
    default: return row.action.replace(/_/g, " ");
  }
}

export async function listAudit(merchantId: string, opts: { limit: number; before?: number }) {
  const db = getDb();
  const rows = await db<AuditDbRow[]>`
    select id, actor, action, entity, entity_id, details, created_at
    from audit_log
    where merchant_id = ${merchantId} ${opts.before ? db`and id < ${opts.before}` : db``}
    order by created_at desc, id desc
    limit ${opts.limit}`;
  return rows.map((r) => ({
    id: Number(r.id),
    actor: r.actor,
    actorBadge: ACTOR_BADGES[r.actor],
    action: r.action,
    text: describe(r),
    entity: r.entity,
    entityId: r.entity_id,
    details: r.details ?? {},
    createdAt: r.created_at.toISOString(),
    ago: formatAgo(r.created_at),
  }));
}
