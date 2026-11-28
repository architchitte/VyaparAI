-- 003_api: helpers for the core API. Idempotent (create or replace).

-- Per-customer khata balance with FIFO ageing:
-- payments are allocated to the oldest credits first, so oldest_unpaid_at is the
-- created_at of the first credit not fully covered by payments. Undone entries are ignored.
-- days_overdue counts Asia/Kolkata calendar days.
create or replace function public.khata_balances(p_merchant uuid)
returns table (
  customer_id uuid,
  name text,
  phone text,
  balance numeric,
  oldest_unpaid_at timestamptz,
  days_overdue integer,
  last_credit_at timestamptz,
  last_payment_at timestamptz
)
language sql
stable
as $$
  with e as (
    select k.id, k.customer_id, k.type, k.amount, k.created_at
    from khata_entries k
    where k.merchant_id = p_merchant and not k.undone
  ),
  paid as (
    select e.customer_id, sum(e.amount) as total, max(e.created_at) as last_at
    from e where e.type = 'payment'
    group by e.customer_id
  ),
  credits as (
    select e.customer_id, e.amount, e.created_at,
           sum(e.amount) over (partition by e.customer_id order by e.created_at, e.id) as running
    from e where e.type = 'credit'
  ),
  per_customer as (
    select cr.customer_id,
           sum(cr.amount)                                                   as credited,
           coalesce(max(p.total), 0)                                        as paid_total,
           min(cr.created_at) filter (where cr.running > coalesce(p.total, 0)) as oldest_unpaid_at,
           max(cr.created_at)                                               as last_credit_at,
           max(p.last_at)                                                   as last_payment_at
    from credits cr
    left join paid p on p.customer_id = cr.customer_id
    group by cr.customer_id
  )
  select pc.customer_id,
         c.name,
         c.phone,
         pc.credited - pc.paid_total as balance,
         pc.oldest_unpaid_at,
         case when pc.oldest_unpaid_at is null then null
              else ((now() at time zone 'Asia/Kolkata')::date
                    - (pc.oldest_unpaid_at at time zone 'Asia/Kolkata')::date)
         end as days_overdue,
         pc.last_credit_at,
         pc.last_payment_at
  from per_customer pc
  join customers c on c.id = pc.customer_id and c.merchant_id = p_merchant;
$$;

create index if not exists idx_khata_merchant_created on public.khata_entries (merchant_id, created_at desc);
create index if not exists idx_proposals_customer on public.proposals (merchant_id, customer_id, type);
