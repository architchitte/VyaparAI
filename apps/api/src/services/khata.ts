import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { badRequest, conflict, notFound } from "../lib/errors";
import { startOfMonth } from "../lib/time";
import { initials } from "./names";
import { scheduleRagReindex } from "./rag/indexer";

/** An entry can be undone only this long after it was written. */
export const KHATA_UNDO_WINDOW_MINUTES = 10;
/** Dues older than this many days are flagged "purana". */
const OLD_DUE_DAYS = 15;

type BalanceRow = {
  customer_id: string;
  name: string;
  phone: string | null;
  balance: number;
  oldest_unpaid_at: Date | null;
  days_overdue: number | null;
  last_credit_at: Date | null;
  last_payment_at: Date | null;
};

type EntryRow = {
  id: string;
  customer_id: string;
  type: "credit" | "payment";
  amount: number;
  note: string | null;
  entry_source: string;
  undone: boolean;
  created_at: Date;
};

export type KhataEntryView = {
  id: string;
  customerId: string;
  type: "credit" | "payment";
  amount: number;
  note: string | null;
  source: string;
  undone: boolean;
  createdAt: string;
};

const toEntryView = (e: EntryRow): KhataEntryView => ({
  id: e.id,
  customerId: e.customer_id,
  type: e.type,
  amount: Number(e.amount),
  note: e.note,
  source: e.entry_source,
  undone: e.undone,
  createdAt: e.created_at.toISOString(),
});

/** Current balance of one customer (credits − payments, undone ignored). */
export async function customerBalance(merchantId: string, customerId: string, db: Queryable = getDb()): Promise<number> {
  const [row] = await db<{ balance: number }[]>`
    select coalesce(sum(case when type = 'credit' then amount else -amount end), 0) as balance
    from khata_entries
    where merchant_id = ${merchantId} and customer_id = ${customerId} and not undone`;
  return Number(row!.balance);
}

export async function getKhataOverview(
  merchantId: string,
  opts: { sort: "oldest" | "highest"; search?: string },
) {
  const db = getDb();
  const [balances, [recovered], reminders] = await Promise.all([
    db<BalanceRow[]>`select * from khata_balances(${merchantId}) where balance > 0`,
    db<{ total: number }[]>`
      select coalesce(sum(amount), 0) as total from khata_entries
      where merchant_id = ${merchantId} and type = 'payment' and not undone and created_at >= ${startOfMonth()}`,
    // Last reminder: a queued/sent reminder message, an executed reminder proposal (seed history),
    // or customers.last_contacted_at (any outreach). Cancelled messages / undone proposals don't count.
    db<{ customer_id: string; last_at: Date }[]>`
      select customer_id, max(at) as last_at from (
        select p.customer_id, coalesce(m.sent_at, m.created_at) as at
        from messages m join proposals p on p.id = m.proposal_id
        where m.merchant_id = ${merchantId} and p.type = 'udhaar_reminder' and p.customer_id is not null
          and m.status in ('queued', 'sent', 'delivered', 'read')
        union all
        select customer_id, executed_at from proposals
        where merchant_id = ${merchantId} and type = 'udhaar_reminder' and customer_id is not null
          and executed_at is not null and status in ('sent', 'done')
        union all
        select id, last_contacted_at from customers where merchant_id = ${merchantId} and last_contacted_at is not null
      ) x group by customer_id`,
  ]);

  const lastReminder = new Map(reminders.map((r) => [r.customer_id, r.last_at]));
  const query = opts.search?.trim().toLowerCase();

  const customers = balances
    .filter((b) => !query || b.name.toLowerCase().includes(query))
    .map((b) => {
      const daysOverdue = b.days_overdue ?? 0;
      return {
        customerId: b.customer_id,
        name: b.name,
        initials: initials(b.name),
        phone: b.phone,
        balance: Number(b.balance),
        daysOverdue,
        isOld: daysOverdue > OLD_DUE_DAYS,
        oldestUnpaidAt: b.oldest_unpaid_at?.toISOString() ?? null,
        lastReminderAt: lastReminder.get(b.customer_id)?.toISOString() ?? null,
      };
    })
    .sort((a, b) =>
      opts.sort === "highest"
        ? b.balance - a.balance || b.daysOverdue - a.daysOverdue
        : b.daysOverdue - a.daysOverdue || b.balance - a.balance,
    );

  return {
    totalDue: balances.reduce((s, b) => s + Number(b.balance), 0),
    recoveredThisMonth: Number(recovered!.total),
    customersWithDues: balances.length,
    customers,
  };
}

export async function getCustomerKhata(merchantId: string, customerId: string) {
  const db = getDb();
  const [customer] = await db<{ id: string; name: string; phone: string | null; language: string; opted_in: boolean }[]>`
    select id, name, phone, language, opted_in from customers where merchant_id = ${merchantId} and id = ${customerId}`;
  if (!customer) throw notFound("Customer");

  const [entries, [ageing]] = await Promise.all([
    db<EntryRow[]>`
      select id, customer_id, type, amount, note, entry_source, undone, created_at from khata_entries
      where merchant_id = ${merchantId} and customer_id = ${customerId}
      order by created_at desc`,
    db<BalanceRow[]>`select * from khata_balances(${merchantId}) where customer_id = ${customerId}`,
  ]);

  const balance = ageing ? Number(ageing.balance) : 0;
  const daysOverdue = balance > 0 ? ageing?.days_overdue ?? 0 : 0;
  return {
    customer: {
      id: customer.id,
      name: customer.name,
      initials: initials(customer.name),
      phone: customer.phone,
      language: customer.language,
      optedIn: customer.opted_in,
    },
    balance,
    daysOverdue,
    isOld: daysOverdue > OLD_DUE_DAYS,
    entries: entries.map(toEntryView),
  };
}

export async function createKhataEntry(
  merchantId: string,
  input: { customerId: string; type: "credit" | "payment"; amount: number; note?: string; source: "voice" | "manual" },
) {
    const out = await getDb().begin(async (tx) => {
      const [customer] = await tx<{ id: string; name: string }[]>`
        select id, name from customers where merchant_id = ${merchantId} and id = ${input.customerId} for update`;
      if (!customer) throw notFound("Customer");

      const before = await customerBalance(merchantId, customer.id, tx);
      if (input.type === "payment" && input.amount > before) {
        throw badRequest("PAYMENT_EXCEEDS_BALANCE", `Payment ₹${input.amount} is more than the balance ₹${before}`);
      }

      const [entry] = await tx<EntryRow[]>`
        insert into khata_entries (merchant_id, customer_id, type, amount, note, entry_source)
        values (${merchantId}, ${customer.id}, ${input.type}, ${input.amount}, ${input.note ?? null}, ${input.source})
        returning id, customer_id, type, amount, note, entry_source, undone, created_at`;
      const newBalance = await customerBalance(merchantId, customer.id, tx);

      await logAudit(merchantId, "merchant", "khata_entry_created", "khata_entry", entry!.id, {
        customer_id: customer.id, customer_name: customer.name, type: input.type, amount: input.amount,
        source: input.source, note: input.note ?? null, balance_before: before, balance_after: newBalance,
      }, tx);

      return { entry: toEntryView(entry!), previousBalance: before, newBalance, customerName: customer.name };
    });
    scheduleRagReindex(merchantId, { customerId: input.customerId, khata: true });
    return out;
  }

  export async function undoKhataEntry(merchantId: string, entryId: string) {
    const out = await getDb().begin(async (tx) => {
      const [entry] = await tx<(EntryRow & { age_minutes: number; customer_name: string })[]>`
        select k.id, k.customer_id, k.type, k.amount, k.note, k.entry_source, k.undone, k.created_at,
               extract(epoch from now() - k.created_at) / 60 as age_minutes, c.name as customer_name
        from khata_entries k join customers c on c.id = k.customer_id
        where k.merchant_id = ${merchantId} and k.id = ${entryId}
        for update of k`;
      if (!entry) throw notFound("Khata entry");
      if (entry.undone) throw conflict("ALREADY_UNDONE", "This entry was already undone");
      if (Number(entry.age_minutes) > KHATA_UNDO_WINDOW_MINUTES) {
        throw conflict("UNDO_WINDOW_EXPIRED", `Entries can only be undone within ${KHATA_UNDO_WINDOW_MINUTES} minutes`);
      }

      const [updated] = await tx<EntryRow[]>`
        update khata_entries set undone = true where merchant_id = ${merchantId} and id = ${entryId}
        returning id, customer_id, type, amount, note, entry_source, undone, created_at`;
      const newBalance = await customerBalance(merchantId, entry.customer_id, tx);

      await logAudit(merchantId, "merchant", "khata_entry_undone", "khata_entry", entryId, {
        customer_id: entry.customer_id, customer_name: entry.customer_name, type: entry.type,
        amount: Number(entry.amount), balance_after: newBalance,
      }, tx);

      return { entry: toEntryView(updated!), newBalance };
    });
    scheduleRagReindex(merchantId, { customerId: out.entry.customerId, khata: true });
    return out;
}

/** One customer's balance and age of the oldest unpaid credit, in a single query (voice answers). */
export async function getCustomerDue(merchantId: string, customerId: string): Promise<{ balance: number; daysOverdue: number }> {
  const [row] = await getDb()<{ balance: number; days_overdue: number | null }[]>`
    select balance, days_overdue from khata_balances(${merchantId}) where customer_id = ${customerId}`;
  const balance = row ? Number(row.balance) : 0;
  return { balance, daysOverdue: balance > 0 ? row?.days_overdue ?? 0 : 0 };
}
