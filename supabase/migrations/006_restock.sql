-- 006_restock: festival-aware restock (P3). Idempotent.

-- Cash the merchant can spend on stock right now (shown next to the order total on the restock screen).
alter table public.merchants
  add column if not exists cash_available numeric(12,2) not null default 12000;

-- Restock "cancelled" is already covered: an undone order sets the proposal to "undone" and its queued
-- supplier WhatsApp to messages.status 'cancelled' (005). Kept here so a DB that skipped 005 still works.
alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check
  check (status in ('queued', 'sent', 'delivered', 'read', 'failed', 'cancelled'));

-- restockScan / POST /restock/propose look up the one pending order per supplier.
create index if not exists idx_proposals_supplier on public.proposals (merchant_id, type, supplier_id, status);
