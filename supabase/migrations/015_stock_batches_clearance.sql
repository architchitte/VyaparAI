-- 015_stock_batches_clearance: a batch (code + qty + unit cost + date) for every stock-up, and the
-- 'clearance_offer' proposal type (discount on stock that has been on the shelf too long). Idempotent.
--
-- Every stock-up already goes through stock_purchases (voice / manual / restock received), so a trigger
-- on that table creates the batch: no code path can skip it. Undoing a purchase marks its batch undone.
-- How much of each batch is still on the shelf is computed FIFO from the live stock (services/batches.ts).

create table if not exists public.stock_batches (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  item_id uuid not null references public.items(id) on delete cascade,
  purchase_id uuid unique references public.stock_purchases(id) on delete cascade,
  batch_code text not null,
  qty numeric(10,2) not null check (qty > 0),
  unit_cost numeric(10,2) not null default 0 check (unit_cost >= 0),
  received_at timestamptz not null default now(),
  undone boolean not null default false,
  created_at timestamptz not null default now(),
  unique (merchant_id, batch_code)
);
create index if not exists idx_stock_batches_item on public.stock_batches (merchant_id, item_id, received_at desc);

alter table public.stock_batches enable row level security;
drop policy if exists "own shop rows" on public.stock_batches;
create policy "own shop rows" on public.stock_batches
  for all using ((merchant_id in (select my_merchant_ids())))
  with check ((merchant_id in (select my_merchant_ids())));

-- Batch code: B-<IST yymmdd>-<4 letters of the item>-<n>, e.g. B-261129-MAGG-1.
create or replace function public.make_batch_code(p_merchant uuid, p_item uuid, p_at timestamptz)
returns text language plpgsql as $$
declare
  v_name text;
  v_prefix text;
  v_n int;
begin
  select upper(left(regexp_replace(coalesce(name, 'ITEM'), '[^A-Za-z0-9]', '', 'g'), 4)) into v_name
  from public.items where id = p_item;
  v_prefix := 'B-' || to_char(p_at at time zone 'Asia/Kolkata', 'YYMMDD') || '-' || coalesce(nullif(v_name, ''), 'ITEM') || '-';
  select count(*) + 1 into v_n from public.stock_batches
  where merchant_id = p_merchant and batch_code like v_prefix || '%';
  while exists (select 1 from public.stock_batches where merchant_id = p_merchant and batch_code = v_prefix || v_n) loop
    v_n := v_n + 1;
  end loop;
  return v_prefix || v_n;
end $$;

create or replace function public.stock_purchase_to_batch()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into public.stock_batches (merchant_id, item_id, purchase_id, batch_code, qty, unit_cost, received_at, undone)
    values (new.merchant_id, new.item_id, new.id, public.make_batch_code(new.merchant_id, new.item_id, new.received_at),
            new.qty, new.unit_cost, new.received_at, new.undone)
    on conflict (purchase_id) do nothing;
  elsif tg_op = 'UPDATE' and new.undone is distinct from old.undone then
    update public.stock_batches set undone = new.undone where purchase_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists trg_stock_purchase_batch on public.stock_purchases;
create trigger trg_stock_purchase_batch
  after insert or update of undone on public.stock_purchases
  for each row execute function public.stock_purchase_to_batch();

-- Backfill: purchases recorded before this migration get their batch (oldest first, so codes count up).
do $$
declare r record;
begin
  for r in
    select p.* from public.stock_purchases p
    where not exists (select 1 from public.stock_batches b where b.purchase_id = p.id)
    order by p.received_at
  loop
    insert into public.stock_batches (merchant_id, item_id, purchase_id, batch_code, qty, unit_cost, received_at, undone)
    values (r.merchant_id, r.item_id, r.id, public.make_batch_code(r.merchant_id, r.item_id, r.received_at),
            r.qty, r.unit_cost, r.received_at, r.undone);
  end loop;
end $$;

-- New proposal type.
alter table public.proposals drop constraint if exists proposals_type_check;
alter table public.proposals add constraint proposals_type_check
  check (type = any (array[
    'udhaar_reminder'::text,
    'winback_offer'::text,
    'restock_order'::text,
    'loan_nudge'::text,
    'payment_followup'::text,
    'clearance_offer'::text
  ]));
