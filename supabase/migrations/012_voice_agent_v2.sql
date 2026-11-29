-- 012_voice_agent_v2: item aliases, customer soft-archive, agent_sessions & agent_drafts. Idempotent.

alter table public.items add column if not exists aliases text[] not null default '{}'::text[];
alter table public.customers add column if not exists archived boolean not null default false;
create index if not exists idx_customers_merchant_active on public.customers (merchant_id) where not archived;

-- Populate synonyms/aliases for common kirana items (safe to re-run).
update public.items set aliases = array['til','sesame','तिल','सफेद तिल'] where category = 'til' and aliases = '{}'::text[];
update public.items set aliases = array['gud','jaggery','गुड़','गुड'] where category = 'gud' and aliases = '{}'::text[];
update public.items set aliases = array['moongfali','mungfali','peanut','peanuts','मूंगफली','शेंगदाणे'] where category = 'moongfali' and aliases = '{}'::text[];
update public.items set aliases = array['manja','kite thread','thread','मांजा','धागा'] where category = 'kite_thread' and aliases = '{}'::text[];
update public.items set aliases = array['patang','kite','kites','पतंग'] where category = 'kites' and aliases = '{}'::text[];
update public.items set aliases = array['tel','oil','sunflower oil','cooking oil','तेल'] where category = 'oil' and lower(name) like '%sunflower%' and aliases = '{}'::text[];
update public.items set aliases = array['olive oil','zaitoon tel','जैतून तेल'] where category = 'oil' and lower(name) like '%olive%' and aliases = '{}'::text[];
update public.items set aliases = array['cheeni','chini','sugar','shakkar','साखर','चीनी','शक्कर'] where category = 'sugar' and aliases = '{}'::text[];
update public.items set aliases = array['nariyal','coconut','नारियल','नारळ'] where category = 'coconut' and aliases = '{}'::text[];
update public.items set aliases = array['sabudana','sago','साबूदाना'] where category = 'sabudana' and aliases = '{}'::text[];
update public.items set aliases = array['singhada','singhara','सिंघाड़ा'] where category = 'singhada' and aliases = '{}'::text[];
update public.items set aliases = array['gulal','colour','color','colours','रंग','गुलाल'] where category = 'colours' and aliases = '{}'::text[];
update public.items set aliases = array['doodh','dudh','milk','दूध'] where category = 'dairy' and aliases = '{}'::text[];
update public.items set aliases = array['bread','pav','ब्रेड'] where category = 'bakery' and aliases = '{}'::text[];
update public.items set aliases = array['ande','anda','egg','eggs','अंडे'] where category = 'eggs' and aliases = '{}'::text[];
update public.items set aliases = array['chai','chay','chai patti','tea','चाय','चहा'] where category = 'tea' and aliases = '{}'::text[];
update public.items set aliases = array['atta','aata','flour','wheat','गेहूं आटा','आटा','पीठ'] where category = 'atta' and aliases = '{}'::text[];
update public.items set aliases = array['chawal','rice','basmati','तांदूळ','चावल'] where category = 'rice' and aliases = '{}'::text[];
update public.items set aliases = array['dal','daal','toor dal','lentils','दाल','तूर डाळ'] where category = 'dal' and aliases = '{}'::text[];
update public.items set aliases = array['biscuit','biscuits','parle','glucose','बिस्किट'] where category = 'biscuits' and aliases = '{}'::text[];
update public.items set aliases = array['sabun','soap','bath soap','साबुन','साबण'] where category = 'soap' and aliases = '{}'::text[];
update public.items set aliases = array['maggi','noodles','मैगी','नूडल्स'] where category = 'noodles' and aliases = '{}'::text[];
update public.items set aliases = array['namak','salt','मीठ','नमक'] where category = 'salt' and aliases = '{}'::text[];
update public.items set aliases = array['haldi','turmeric','हल्दी','हळद'] where category = 'spices' and aliases = '{}'::text[];
update public.items set aliases = array['oats','ओट्स'] where category = 'breakfast' and aliases = '{}'::text[];
update public.items set aliases = array['kaju','cashew','काजू'] where lower(name) like 'kaju (%' and aliases = '{}'::text[];
update public.items set aliases = array['badam','almond','almonds','बादाम'] where lower(name) like 'badam%' and aliases = '{}'::text[];
update public.items set aliases = array['diya','diye','diyas','दीये','दिवा'] where category = 'diyas' and aliases = '{}'::text[];
update public.items set aliases = array['soan papdi','son papdi','सोन पापड़ी'] where lower(name) like '%soan papdi%' and aliases = '{}'::text[];
update public.items set aliases = array['kaju katli','काजू कतली'] where lower(name) like '%kaju katli%' and aliases = '{}'::text[];

create table if not exists public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  pending_draft_id uuid,
  last_question jsonb,
  chained_next jsonb,
  offered_proposals jsonb,
  last_executed jsonb,
  last_payment_check jsonb,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_agent_sessions_merchant on public.agent_sessions (merchant_id, expires_at desc);

create table if not exists public.agent_drafts (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  session_id uuid not null references public.agent_sessions(id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  preview jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled', 'expired')),
  executed_ref jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_agent_drafts_session on public.agent_drafts (session_id, status, created_at desc);
create index if not exists idx_agent_drafts_merchant on public.agent_drafts (merchant_id, created_at desc);

alter table public.agent_sessions enable row level security;
alter table public.agent_drafts enable row level security;

drop policy if exists "own shop rows" on public.agent_sessions;
create policy "own shop rows" on public.agent_sessions
  for all using ((merchant_id in (select my_merchant_ids())))
  with check ((merchant_id in (select my_merchant_ids())));

drop policy if exists "own shop rows" on public.agent_drafts;
create policy "own shop rows" on public.agent_drafts
  for all using ((merchant_id in (select my_merchant_ids())))
  with check ((merchant_id in (select my_merchant_ids())));

-- Ensure khata_balances ignores archived customers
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
  join customers c on c.id = pc.customer_id and c.merchant_id = p_merchant
  where not c.archived;
$$;
