-- 011_test_phone_override: during testing, every customer + supplier phone of a shop becomes ONE
-- tester number, so all WhatsApp messages (udhaar reminders, offers, supplier orders) reach the
-- tester, whoever writes the rows (npm run seed -- --reset, smoke tests, the API). Idempotent.
--
-- Turn on:   insert into test_phone_overrides (merchant_id, phone) values ('<merchant uuid>', '91XXXXXXXXXX')
--            on conflict (merchant_id) do update set phone = excluded.phone;
--            update customers set phone = phone where merchant_id = '<merchant uuid>';   -- existing rows
--            update suppliers set phone = phone where merchant_id = '<merchant uuid>';
-- Turn off:  delete from test_phone_overrides where merchant_id = '<merchant uuid>';
-- No FK to merchants on purpose: the row survives a seed reset of the shop.

create table if not exists public.test_phone_overrides (
  merchant_id uuid primary key,
  phone text not null check (phone ~ '^91[6-9][0-9]{9}$'),
  created_at timestamptz not null default now()
);
alter table public.test_phone_overrides enable row level security; -- service role only

create or replace function public.apply_test_phone_override() returns trigger
language plpgsql as $$
declare
  override_phone text;
begin
  select o.phone into override_phone from public.test_phone_overrides o where o.merchant_id = new.merchant_id;
  if override_phone is not null then
    new.phone := override_phone;
  end if;
  return new;
end;
$$;

drop trigger if exists customers_test_phone_override on public.customers;
create trigger customers_test_phone_override
  before insert or update of phone on public.customers
  for each row execute function public.apply_test_phone_override();

drop trigger if exists suppliers_test_phone_override on public.suppliers;
create trigger suppliers_test_phone_override
  before insert or update of phone on public.suppliers
  for each row execute function public.apply_test_phone_override();
