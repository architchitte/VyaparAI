-- 010_rag_pgvector: pgvector extension, rag_documents store, HNSW index, and match_rag_documents(). Idempotent.

create extension if not exists vector;

create table if not exists public.rag_documents (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  doc_type text not null,
  ref_id text not null,
  title text not null,
  content text not null,
  content_hash text not null,
  embedding vector(768),
  updated_at timestamp with time zone not null default now(),
  unique (merchant_id, doc_type, ref_id)
);

create index if not exists idx_rag_documents_merchant on public.rag_documents (merchant_id, doc_type);
create index if not exists idx_rag_documents_embedding on public.rag_documents using hnsw (embedding vector_cosine_ops);

create or replace function public.match_rag_documents(
  p_merchant uuid,
  p_embedding vector,
  p_k int default 8
)
returns table (
  id uuid,
  doc_type text,
  ref_id text,
  title text,
  content text,
  similarity double precision,
  updated_at timestamp with time zone
)
language sql stable
as $$
  select r.id,
         r.doc_type,
         r.ref_id,
         r.title,
         r.content,
         (1 - (r.embedding <=> p_embedding))::double precision as similarity,
         r.updated_at
  from public.rag_documents r
  where r.merchant_id = p_merchant
    and r.embedding is not null
  order by r.embedding <=> p_embedding asc
  limit greatest(1, coalesce(p_k, 8));
$$;
