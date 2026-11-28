-- 004_payments: payment links ↔ proposals, provider info. Idempotent.

alter table public.payment_links
  add column if not exists proposal_id uuid references public.proposals(id) on delete set null,
  add column if not exists description text,
  add column if not exists provider text not null default 'paytm',
  add column if not exists long_url text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'payment_links_provider_check') then
    alter table public.payment_links
      add constraint payment_links_provider_check check (provider in ('paytm', 'mock'));
  end if;
end $$;

create index if not exists idx_links_proposal on public.payment_links (proposal_id) where proposal_id is not null;
create index if not exists idx_links_merchant_link on public.payment_links (merchant_id, paytm_link_id);
-- webhook idempotency relies on transactions.paytm_order_id being unique (already a constraint)
