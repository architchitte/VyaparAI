-- 008_inventory_vendors_cash: cash transactions + undo, archived items & vendors. Idempotent.

alter table public.suppliers add column if not exists archived boolean not null default false;
alter table public.items add column if not exists archived boolean not null default false;
alter table public.transactions add column if not exists undone boolean not null default false;

alter table public.transactions drop constraint if exists transactions_source_check;
alter table public.transactions add constraint transactions_source_check
  check (source = any (array['paytm_webhook'::text, 'payment_link'::text, 'mock'::text, 'seed'::text, 'cash'::text]));

create index if not exists idx_items_merchant_active on public.items (merchant_id) where not archived;
create index if not exists idx_suppliers_merchant_active on public.suppliers (merchant_id) where not archived;

CREATE OR REPLACE FUNCTION public.find_recent_payment(p_merchant uuid, p_amount numeric, p_minutes integer DEFAULT 10)
 RETURNS SETOF transactions
 LANGUAGE sql
 STABLE
AS $function$
  select *
  from transactions
  where merchant_id = p_merchant
    and amount = p_amount
    and not undone
    and paid_at > now() - make_interval(mins => p_minutes)
  order by paid_at desc
  limit 5;
$function$;
