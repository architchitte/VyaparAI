import { getDb, type Queryable } from "./db";

export type AuditActor = "agent" | "merchant" | "system";

/**
 * Append one row to audit_log. Every write in the API calls this. Pass the open transaction
 * as `db` so the audit row commits (or rolls back) together with the change it describes.
 */
export async function logAudit(
  merchantId: string,
  actor: AuditActor,
  action: string,
  entity: string,
  entityId: string,
  details: Record<string, unknown> = {},
  db: Queryable = getDb(),
): Promise<void> {
  await db`
    insert into audit_log (merchant_id, actor, action, entity, entity_id, details)
    values (${merchantId}, ${actor}, ${action}, ${entity}, ${entityId}, ${db.json(details as never)})`;
}
