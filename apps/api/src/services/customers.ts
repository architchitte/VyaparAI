import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { notFound } from "../lib/errors";
import { initials, nameMatchScore } from "./names";

const MAX_CANDIDATES = 5;

export type CustomerCandidate = {
  customerId: string;
  name: string;
  initials: string;
  phone: string | null;
  balance: number;
  score: number;
};

/** Fuzzy name search for "Not this Suresh? Change": up to 5 candidates with their balances. */
export async function searchCustomers(merchantId: string, query: string): Promise<CustomerCandidate[]> {
  const rows = await getDb()<{ id: string; name: string; phone: string | null; balance: number; last_seen: Date | null }[]>`
    select c.id, c.name, c.phone,
           coalesce(b.balance, 0) as balance,
           (select max(t.paid_at) from transactions t where t.merchant_id = c.merchant_id and t.customer_id = c.id and not t.undone) as last_seen
    from customers c
    left join customer_balances b on b.customer_id = c.id and b.merchant_id = c.merchant_id
    where c.merchant_id = ${merchantId} and not c.is_staff and not c.archived`;

  return rows
    .map((r) => ({ row: r, score: nameMatchScore(query, r.name) }))
    .filter((m): m is { row: (typeof rows)[number]; score: number } => m.score !== null)
    // best match first; ties → customers with dues, then most recently seen
    .sort((a, b) =>
      a.score - b.score ||
      Number(b.row.balance) - Number(a.row.balance) ||
      (b.row.last_seen?.getTime() ?? 0) - (a.row.last_seen?.getTime() ?? 0))
    .slice(0, MAX_CANDIDATES)
    .map(({ row, score }) => ({
      customerId: row.id,
      name: row.name,
      initials: initials(row.name),
      phone: row.phone,
      balance: Number(row.balance),
      score,
    }));
}

export async function findCustomerByPhone(merchantId: string, phone12: string) {
  const digits = phone12.replace(/\D/g, "").slice(-10);
  if (digits.length !== 10) return undefined;
  const [row] = await getDb()<{ id: string; name: string; phone: string | null }[]>`
    select id, name, phone from customers
    where merchant_id = ${merchantId} and not is_staff and not archived
      and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = ${digits}
    limit 1`;
  return row;
}

export async function createCustomer(
  merchantId: string,
  input: { name: string; phone?: string; language: "hi" | "en" | "mr"; optedIn?: boolean },
) {
  return getDb().begin(async (tx) => {
    const [row] = await tx<{ id: string; name: string; phone: string | null; language: string; opted_in: boolean; created_at: Date }[]>`
      insert into customers (merchant_id, name, phone, language, opted_in)
      values (${merchantId}, ${input.name}, ${input.phone ?? null}, ${input.language}, ${input.optedIn ?? false})
      returning id, name, phone, language, opted_in, created_at`;
    await logAudit(merchantId, "merchant", "customer_created", "customer", row!.id, {
      customer_name: row!.name, opted_in: row!.opted_in,
    }, tx);
    return {
      id: row!.id,
      name: row!.name,
      initials: initials(row!.name),
      phone: row!.phone,
      language: row!.language,
      optedIn: row!.opted_in,
      createdAt: row!.created_at.toISOString(),
    };
  });
}

export async function updateCustomerContact(
  merchantId: string,
  customerId: string,
  patch: { phone?: string | null; optedIn?: boolean },
) {
  return getDb().begin(async (tx) => {
    const [existing] = await tx<{ id: string; name: string; phone: string | null; opted_in: boolean }[]>`
      select id, name, phone, opted_in from customers
      where merchant_id = ${merchantId} and id = ${customerId} and not archived
      for update`;
    if (!existing) throw notFound("Customer");

    const nextPhone = patch.phone !== undefined ? patch.phone : existing.phone;
    const nextOpted = patch.optedIn !== undefined ? patch.optedIn : existing.opted_in;
    await tx`
      update customers set phone = ${nextPhone}, opted_in = ${nextOpted}
      where merchant_id = ${merchantId} and id = ${customerId}`;
    await logAudit(merchantId, "merchant", "customer_updated", "customer", customerId, {
      customer_name: existing.name, previous_phone: existing.phone, phone: nextPhone, opted_in: nextOpted,
    }, tx);
    return { id: existing.id, name: existing.name, previousPhone: existing.phone, phone: nextPhone, optedIn: nextOpted };
  });
}

/** Soft delete (archived = true) when nothing references the customer yet (used by undo add_customer). */
export async function softDeleteCustomerIfUnused(merchantId: string, customerId: string, db: Queryable = getDb()) {
  const run = async (tx: Queryable) => {
    const [existing] = await tx<{ id: string; name: string }[]>`
      select id, name from customers where merchant_id = ${merchantId} and id = ${customerId} and not archived for update`;
    if (!existing) throw notFound("Customer");

    const [refs] = await tx<{ has_refs: boolean }[]>`
      select (
        exists(select 1 from khata_entries where merchant_id = ${merchantId} and customer_id = ${customerId} and not undone)
        or exists(select 1 from transactions where merchant_id = ${merchantId} and customer_id = ${customerId} and not undone)
        or exists(select 1 from payment_links where merchant_id = ${merchantId} and customer_id = ${customerId})
        or exists(select 1 from proposals where merchant_id = ${merchantId} and customer_id = ${customerId} and status not in ('undone', 'rejected'))
      ) as has_refs`;
    if (refs!.has_refs) {
      return { deleted: false as const, reason: "Customer already has linked khata entries, transactions, or proposals" };
    }
    await tx`update customers set archived = true where merchant_id = ${merchantId} and id = ${customerId}`;
    await logAudit(merchantId, "merchant", "customer_archived", "customer", customerId, { name: existing.name }, tx);
    return { deleted: true as const, soft: true as const };
  };
  return db === getDb() ? getDb().begin(run) : run(db);
}
