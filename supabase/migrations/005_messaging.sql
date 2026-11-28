-- 005_messaging: WhatsApp send queue with an undo grace period, visit stats for Regulars Radar. Idempotent.

-- messages: queued → sent | failed, or cancelled by Undo before send_at
alter table public.messages
  add column if not exists customer_id uuid references public.customers(id) on delete set null,
  add column if not exists send_at timestamp with time zone,
  add column if not exists error text,            -- why it failed (merchant-readable)
  add column if not exists error_code text,       -- Meta error code, e.g. 131047
  add column if not exists note text,             -- e.g. "not allowlisted" (mock-sent)
  add column if not exists mock boolean not null default false,
  add column if not exists cancelled_at timestamp with time zone;

alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check
  check (status in ('queued', 'sent', 'delivered', 'read', 'failed', 'cancelled'));

create index if not exists idx_messages_due on public.messages (send_at) where status = 'queued';
create index if not exists idx_messages_proposal on public.messages (proposal_id);
create index if not exists idx_proposals_customer_type on public.proposals (merchant_id, customer_id, type, status);

-- Per-customer visit stats (SUCCESS payments, IST calendar days). Used by Regulars Radar for
-- the summary, the average bill (offer size) and customers no longer in lapsed_regulars
-- (e.g. contacted / came back) whose latest win-back is still shown.
create or replace function public.customer_visit_stats(p_merchant uuid, p_days integer default 90)
returns table(customer_id uuid, visit_days bigint, usual_gap numeric, days_since integer,
              monthly_spend numeric, avg_bill numeric, last_visit date)
language sql stable
as $$
  with txns as (
    select t.customer_id, (t.paid_at at time zone 'Asia/Kolkata')::date as d, t.amount
    from transactions t
    where t.merchant_id = p_merchant
      and t.status = 'SUCCESS'
      and t.customer_id is not null
      and t.paid_at > now() - make_interval(days => p_days)
  )
  select x.customer_id,
         count(distinct x.d)                                                            as visit_days,
         round((max(x.d) - min(x.d))::numeric / nullif(count(distinct x.d) - 1, 0), 1) as usual_gap,
         ((now() at time zone 'Asia/Kolkata')::date - max(x.d))::integer               as days_since,
         round(sum(x.amount) / (p_days / 30.0), 0)                                      as monthly_spend,
         round(avg(x.amount), 2)                                                        as avg_bill,
         max(x.d)                                                                       as last_visit
  from txns x
  group by x.customer_id;
$$;
