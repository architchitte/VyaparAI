import { logAudit } from "../lib/audit";
import { getDb } from "../lib/db";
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
    where c.merchant_id = ${merchantId} and not c.is_staff`;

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

export async function createCustomer(
  merchantId: string,
  input: { name: string; phone?: string; language: "hi" | "en" | "mr" },
) {
  return getDb().begin(async (tx) => {
    const [row] = await tx<{ id: string; name: string; phone: string | null; language: string; opted_in: boolean; created_at: Date }[]>`
      insert into customers (merchant_id, name, phone, language)
      values (${merchantId}, ${input.name}, ${input.phone ?? null}, ${input.language})
      returning id, name, phone, language, opted_in, created_at`;
    await logAudit(merchantId, "merchant", "customer_created", "customer", row!.id, { customer_name: row!.name }, tx);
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
