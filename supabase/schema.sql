-- VyaparAI schema snapshot
-- NOTE: the original /vyaparai_schema.sql was not in the repo, so this file was
-- reconstructed from the live Supabase database on 2026-11-28.
-- Replace it with the original file if you have it. Do not run on a DB that already has the schema.

create extension if not exists pgcrypto;

create table public.merchants (
  id uuid not null default gen_random_uuid(),
  auth_user_id uuid,
  shop_name text not null,
  owner_name text not null,
  phone text,
  language text not null default 'hi'::text,
  city text,
  paytm_mid text,
  max_offer_amount numeric(10,2) not null default 30,
  safety_buffer numeric(4,2) not null default 0.20,
  cash_available numeric(12,2) not null default 12000, -- 006_restock
  created_at timestamp with time zone not null default now(),
  constraint merchants_auth_user_id_key UNIQUE (auth_user_id),
  constraint merchants_pkey PRIMARY KEY (id),
  constraint merchants_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL
);

create table public.customers (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  payer_id_hash text,
  name text not null,
  phone text,
  language text not null default 'hi'::text,
  opted_in boolean not null default false,
  is_staff boolean not null default false,
  last_contacted_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  constraint customers_merchant_id_payer_id_hash_key UNIQUE (merchant_id, payer_id_hash),
  constraint customers_pkey PRIMARY KEY (id),
  constraint customers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE
);

create table public.suppliers (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  name text not null,
  phone text,
  language text not null default 'hi'::text,
  lead_days integer not null default 2,
  created_at timestamp with time zone not null default now(),
  constraint suppliers_pkey PRIMARY KEY (id),
  constraint suppliers_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE
);

create table public.items (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  supplier_id uuid,
  name text not null,
  category text not null,
  unit text not null default 'kg'::text,
  pack_size numeric(10,2) not null default 1,
  cost_price numeric(10,2),
  sell_price numeric(10,2),
  created_at timestamp with time zone not null default now(),
  constraint items_merchant_id_name_key UNIQUE (merchant_id, name),
  constraint items_pkey PRIMARY KEY (id),
  constraint items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint items_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
);

create table public.stock (
  item_id uuid not null,
  merchant_id uuid not null,
  current_qty numeric(10,2) not null default 0,
  on_order_qty numeric(10,2) not null default 0,
  updated_at timestamp with time zone not null default now(),
  constraint stock_pkey PRIMARY KEY (item_id),
  constraint stock_item_id_fkey FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  constraint stock_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE
);

create table public.transactions (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  customer_id uuid,
  payer_id_hash text,
  payer_name text,
  amount numeric(10,2) not null,
  status text not null default 'SUCCESS'::text,
  source text not null default 'paytm_webhook'::text,
  paytm_order_id text,
  paytm_txn_id text,
  payment_mode text,
  paid_at timestamp with time zone not null default now(),
  raw jsonb,
  created_at timestamp with time zone not null default now(),
  constraint transactions_paytm_order_id_key UNIQUE (paytm_order_id),
  constraint transactions_pkey PRIMARY KEY (id),
  constraint transactions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  constraint transactions_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint transactions_amount_check CHECK ((amount > (0)::numeric)),
  constraint transactions_source_check CHECK ((source = ANY (ARRAY['paytm_webhook'::text, 'payment_link'::text, 'mock'::text, 'seed'::text]))),
  constraint transactions_status_check CHECK ((status = ANY (ARRAY['SUCCESS'::text, 'PENDING'::text, 'FAILED'::text])))
);

create table public.khata_entries (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  customer_id uuid not null,
  type text not null,
  amount numeric(10,2) not null,
  note text,
  entry_source text not null default 'voice'::text,
  transaction_id uuid,
  undone boolean not null default false,
  created_at timestamp with time zone not null default now(),
  constraint khata_entries_pkey PRIMARY KEY (id),
  constraint khata_entries_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  constraint khata_entries_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint khata_entries_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL,
  constraint khata_entries_amount_check CHECK ((amount > (0)::numeric)),
  constraint khata_entries_entry_source_check CHECK ((entry_source = ANY (ARRAY['voice'::text, 'manual'::text, 'auto'::text]))),
  constraint khata_entries_type_check CHECK ((type = ANY (ARRAY['credit'::text, 'payment'::text])))
);

create table public.item_sales (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  item_id uuid not null,
  qty numeric(10,2) not null,
  unit_price numeric(10,2),
  transaction_id uuid,
  sold_at timestamp with time zone not null default now(),
  constraint item_sales_pkey PRIMARY KEY (id),
  constraint item_sales_item_id_fkey FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  constraint item_sales_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint item_sales_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL,
  constraint item_sales_qty_check CHECK ((qty > (0)::numeric))
);

create table public.payment_links (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  customer_id uuid,
  purpose text not null,
  amount numeric(10,2) not null,
  paytm_link_id text,
  short_url text,
  status text not null default 'issued'::text,
  transaction_id uuid,
  created_at timestamp with time zone not null default now(),
  paid_at timestamp with time zone,
  constraint payment_links_paytm_link_id_key UNIQUE (paytm_link_id),
  constraint payment_links_pkey PRIMARY KEY (id),
  constraint payment_links_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  constraint payment_links_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint payment_links_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL,
  constraint payment_links_amount_check CHECK ((amount > (0)::numeric)),
  constraint payment_links_purpose_check CHECK ((purpose = ANY (ARRAY['udhaar'::text, 'offer'::text, 'other'::text]))),
  constraint payment_links_status_check CHECK ((status = ANY (ARRAY['issued'::text, 'paid'::text, 'expired'::text, 'cancelled'::text])))
);

create table public.proposals (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  type text not null,
  customer_id uuid,
  supplier_id uuid,
  payload jsonb not null default '{}'::jsonb,
  reason text not null,
  priority numeric(12,2) not null default 0,
  status text not null default 'pending'::text,
  created_by text not null default 'agent'::text,
  approved_at timestamp with time zone,
  executed_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  constraint proposals_pkey PRIMARY KEY (id),
  constraint proposals_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  constraint proposals_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint proposals_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL,
  constraint proposals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'sent'::text, 'done'::text, 'failed'::text, 'undone'::text, 'won_back'::text]))),
  constraint proposals_type_check CHECK ((type = ANY (ARRAY['udhaar_reminder'::text, 'winback_offer'::text, 'restock_order'::text, 'loan_nudge'::text])))
);

create table public.messages (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  proposal_id uuid,
  to_phone text not null,
  template_name text,
  body text not null,
  wa_message_id text,
  status text not null default 'queued'::text,
  sent_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  constraint messages_pkey PRIMARY KEY (id),
  constraint messages_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint messages_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES proposals(id) ON DELETE SET NULL,
  constraint messages_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'failed'::text])))
);

create table public.audit_log (
  id bigserial,
  merchant_id uuid not null,
  actor text not null,
  action text not null,
  entity text,
  entity_id text,
  details jsonb,
  created_at timestamp with time zone not null default now(),
  constraint audit_log_pkey PRIMARY KEY (id),
  constraint audit_log_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint audit_log_actor_check CHECK ((actor = ANY (ARRAY['agent'::text, 'merchant'::text, 'system'::text])))
);

create table public.briefings (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  for_date date not null,
  text text not null,
  audio_url text,
  created_at timestamp with time zone not null default now(),
  constraint briefings_merchant_id_for_date_key UNIQUE (merchant_id, for_date),
  constraint briefings_pkey PRIMARY KEY (id),
  constraint briefings_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE
);

create table public.loan_scores (
  id uuid not null default gen_random_uuid(),
  merchant_id uuid not null,
  score integer not null,
  features jsonb not null,
  explanation text,
  computed_at timestamp with time zone not null default now(),
  constraint loan_scores_pkey PRIMARY KEY (id),
  constraint loan_scores_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE,
  constraint loan_scores_score_check CHECK (((score >= 0) AND (score <= 100)))
);

create table public.festivals (
  id serial,
  name text not null,
  date date not null,
  region text not null default 'IN'::text,
  constraint festivals_name_date_key UNIQUE (name, date),
  constraint festivals_pkey PRIMARY KEY (id)
);

create table public.festival_boosts (
  id serial,
  festival text not null,
  category text not null,
  multiplier numeric(4,2) not null,
  days_before integer not null default 7,
  constraint festival_boosts_festival_category_key UNIQUE (festival, category),
  constraint festival_boosts_pkey PRIMARY KEY (id),
  constraint festival_boosts_multiplier_check CHECK ((multiplier > (0)::numeric))
);

CREATE INDEX idx_txn_merchant_time ON public.transactions USING btree (merchant_id, paid_at DESC);
CREATE INDEX idx_txn_merchant_amount ON public.transactions USING btree (merchant_id, amount, paid_at DESC);
CREATE INDEX idx_txn_payer ON public.transactions USING btree (merchant_id, payer_id_hash, paid_at);
CREATE INDEX idx_khata_customer ON public.khata_entries USING btree (merchant_id, customer_id);
CREATE INDEX idx_sales_item_time ON public.item_sales USING btree (merchant_id, item_id, sold_at);
CREATE INDEX idx_links_status ON public.payment_links USING btree (merchant_id, status);
CREATE INDEX idx_proposals_status ON public.proposals USING btree (merchant_id, status, created_at DESC);
CREATE INDEX idx_audit_merchant ON public.audit_log USING btree (merchant_id, created_at DESC);

create or replace view public.customer_balances as
 SELECT k.merchant_id,
    k.customer_id,
    c.name,
    c.phone,
    sum(
        CASE
            WHEN k.type = 'credit'::text THEN k.amount
            ELSE - k.amount
        END) AS balance,
    max(k.created_at) FILTER (WHERE k.type = 'credit'::text) AS last_credit_at
   FROM khata_entries k
     JOIN customers c ON c.id = k.customer_id
  WHERE NOT k.undone
  GROUP BY k.merchant_id, k.customer_id, c.name, c.phone;

CREATE OR REPLACE FUNCTION public.find_recent_payment(p_merchant uuid, p_amount numeric, p_minutes integer DEFAULT 10)
 RETURNS SETOF transactions
 LANGUAGE sql
 STABLE
AS $function$
  select *
  from transactions
  where merchant_id = p_merchant
    and amount = p_amount
    and paid_at > now() - make_interval(mins => p_minutes)
  order by paid_at desc
  limit 5;
$function$;

CREATE OR REPLACE FUNCTION public.lapsed_regulars(p_merchant uuid, p_min_visits integer DEFAULT 6, p_days integer DEFAULT 90)
 RETURNS TABLE(customer_id uuid, name text, phone text, visit_days bigint, usual_gap numeric, days_since integer, monthly_spend numeric, priority numeric)
 LANGUAGE sql
 STABLE
AS $function$
  with visits as (
    select t.customer_id, date(t.paid_at) as d, sum(t.amount) as amt
    from transactions t
    where t.merchant_id = p_merchant
      and t.status = 'SUCCESS'
      and t.customer_id is not null
      and t.paid_at > now() - make_interval(days => p_days)
    group by t.customer_id, date(t.paid_at)
  ),
  stats as (
    select v.customer_id,
           count(*)                                                  as visit_days,
           ((max(v.d) - min(v.d))::numeric / nullif(count(*) - 1, 0)) as usual_gap,
           (current_date - max(v.d))                                  as days_since,
           sum(v.amt) / (p_days / 30.0)                               as monthly_spend
    from visits v
    group by v.customer_id
  )
  select s.customer_id, c.name, c.phone, s.visit_days,
         round(s.usual_gap, 1),
         s.days_since,
         round(s.monthly_spend, 0),
         round(s.monthly_spend * (s.days_since / greatest(s.usual_gap, 1)), 0) as priority
  from stats s
  join customers c on c.id = s.customer_id
  where s.visit_days >= p_min_visits
    and s.days_since > greatest(2 * s.usual_gap, 7)
    and c.opted_in
    and not c.is_staff
    and c.phone is not null
    and (c.last_contacted_at is null or c.last_contacted_at < now() - interval '14 days')
  order by priority desc;
$function$;

CREATE OR REPLACE FUNCTION public.my_merchant_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select id from merchants where auth_user_id = auth.uid();
$function$;

-- Row level security
alter table public.audit_log enable row level security;
alter table public.briefings enable row level security;
alter table public.customers enable row level security;
alter table public.festival_boosts enable row level security;
alter table public.festivals enable row level security;
alter table public.item_sales enable row level security;
alter table public.items enable row level security;
alter table public.khata_entries enable row level security;
alter table public.loan_scores enable row level security;
alter table public.merchants enable row level security;
alter table public.messages enable row level security;
alter table public.payment_links enable row level security;
alter table public.proposals enable row level security;
alter table public.stock enable row level security;
alter table public.suppliers enable row level security;
alter table public.transactions enable row level security;
create policy "own shop rows" on public.audit_log for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.briefings for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.customers for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "read boosts" on public.festival_boosts for select using (true);
create policy "read festivals" on public.festivals for select using (true);
create policy "own shop rows" on public.item_sales for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.items for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.khata_entries for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.loan_scores for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop" on public.merchants for all using ((auth_user_id = auth.uid())) with check ((auth_user_id = auth.uid()));
create policy "own shop rows" on public.messages for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.payment_links for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.proposals for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.stock for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.suppliers for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));
create policy "own shop rows" on public.transactions for all using ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids))) with check ((merchant_id IN ( SELECT my_merchant_ids() AS my_merchant_ids)));

-- Seed rows present in the live DB at snapshot time
insert into public.festivals (name, date, region) values ('Makar Sankranti', '2027-01-14', 'IN') on conflict (name, date) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Diwali', 'dry_fruits', 3.00, 10) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Diwali', 'oil', 2.00, 7) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Diwali', 'sugar', 2.00, 7) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Diwali', 'diyas', 3.00, 7) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Ganesh Chaturthi', 'coconut', 2.50, 5) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Ganesh Chaturthi', 'gud', 2.00, 5) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Makar Sankranti', 'til', 3.00, 7) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Makar Sankranti', 'gud', 2.50, 7) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Navratri', 'sabudana', 2.00, 3) on conflict (festival, category) do nothing;
insert into public.festival_boosts (festival, category, multiplier, days_before) values ('Navratri', 'singhada', 2.00, 3) on conflict (festival, category) do nothing;
