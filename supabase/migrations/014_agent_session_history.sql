-- 014_agent_session_history: last few voice turns per agent session, so the LLM sees the conversation
-- (what was said, what the agent answered, which item / customer was being talked about). Idempotent.

alter table public.agent_sessions add column if not exists history jsonb not null default '[]'::jsonb;
