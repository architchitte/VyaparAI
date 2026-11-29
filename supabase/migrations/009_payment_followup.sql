-- 009_payment_followup: add 'payment_followup' to proposals.type check constraint. Idempotent.

alter table public.proposals drop constraint if exists proposals_type_check;
alter table public.proposals add constraint proposals_type_check
  check (type = any (array[
    'udhaar_reminder'::text,
    'winback_offer'::text,
    'restock_order'::text,
    'loan_nudge'::text,
    'payment_followup'::text
  ]));
