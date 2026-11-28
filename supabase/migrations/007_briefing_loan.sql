-- 007_briefing_loan: evening briefing cache + loan score history (P4). Idempotent.

-- briefings (one row per merchant + IST date, unique key already exists): keep the computed card
-- (points, tomorrowAction, facts) next to the spoken text, and when it was last rebuilt.
-- audio_url = "supabase://briefings/<path>" (Storage bucket) or "local:<file>" (apps/api/.cache fallback).
alter table public.briefings add column if not exists facts jsonb;
alter table public.briefings add column if not exists text_source text;
alter table public.briefings add column if not exists updated_at timestamptz not null default now();

-- GET /loan-score reads the latest computation (cached for 1 hour).
create index if not exists idx_loan_scores_merchant_time on public.loan_scores (merchant_id, computed_at desc);
