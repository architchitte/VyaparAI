-- 013_stock_purchase_pricing: purchase-price tracking, weighted average cost, MRP/rounding, stock_purchases & price_history. Idempotent.

alter table public.items add column if not exists avg_cost numeric(10,2);
alter table public.items add column if not exists last_cost numeric(10,2);
alter table public.items add column if not exists mrp numeric(10,2);
alter table public.items add column if not exists price_round_to integer not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'items_price_round_to_check'
  ) then
    alter table public.items add constraint items_price_round_to_check check (price_round_to >= 1);
  end if;
end $$;

update public.items
set avg_cost = coalesce(avg_cost, cost_price),
    last_cost = coalesce(last_cost, cost_price)
where cost_price is not null
  and (avg_cost is null or last_cost is null);

create table if not exists public.stock_purchases (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  vendor_id uuid references public.suppliers(id) on delete set null,
  qty numeric(10,2) not null check (qty > 0),
  unit_cost numeric(10,2) not null check (unit_cost >= 0),
  total_cost numeric(10,2) not null check (total_cost >= 0),
  source text not null check (source in ('voice', 'manual', 'restock_received')),
  proposal_id uuid references public.proposals(id) on delete set null,
  prev_stock numeric(10,2),
  prev_avg_cost numeric(10,2),
  prev_last_cost numeric(10,2),
  prev_cost_price numeric(10,2),
  prev_sell_price numeric(10,2),
  new_sell_price numeric(10,2),
  received_at timestamptz not null default now(),
  undone boolean not null default false
);
create index if not exists idx_stock_purchases_item on public.stock_purchases (merchant_id, item_id, received_at desc);

create table if not exists public.price_history (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  field text not null check (field in ('cost', 'sell')),
  old_value numeric(10,2),
  new_value numeric(10,2) not null,
  reason text not null default '',
  actor text not null default 'merchant' check (actor in ('merchant', 'system')),
  purchase_id uuid references public.stock_purchases(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_price_history_item on public.price_history (merchant_id, item_id, created_at asc);
create index if not exists idx_price_history_merchant_recent on public.price_history (merchant_id, created_at desc);

alter table public.stock_purchases enable row level security;
alter table public.price_history enable row level security;

drop policy if exists "own shop rows" on public.stock_purchases;
create policy "own shop rows" on public.stock_purchases
  for all using ((merchant_id in (select my_merchant_ids())))
  with check ((merchant_id in (select my_merchant_ids())));

drop policy if exists "own shop rows" on public.price_history;
create policy "own shop rows" on public.price_history
  for all using ((merchant_id in (select my_merchant_ids())))
  with check ((merchant_id in (select my_merchant_ids())));
