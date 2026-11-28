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
