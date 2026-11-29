/**
 * Text embeddings for the shop-assistant RAG: currently DISABLED.
 *
 * The project uses Groq for all LLM work and Groq has no embeddings API, so there is no embedding
 * provider (Gemini was removed). Every call returns `null`; the indexer then stores documents
 * without a vector and retrieve.ts answers with its merchant-scoped keyword search (with
 * Devanagari → Latin transliteration). The `rag_documents.embedding vector(768)` column stays
 * (schema is never dropped) for a future provider: implement `embedTexts` here and nothing else
 * has to change.
 */

export const EMBEDDING_MODEL = null;
export const EMBEDDING_DIMENSION = 768;

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

/** Format a numeric vector into pgvector literal syntax `[v1,v2,...]`. */
export function toPgVector(vec: number[]): string {
  return `[${vec.join(",")}]`;
}

/** No embedding provider: one `null` per text (callers fall back to keyword search). */
export async function embedTexts(
  texts: string[],
  _opts: { taskType?: EmbeddingTaskType; timeoutMs?: number; maxRateLimitWaitMs?: number } = {},
): Promise<Array<number[] | null>> {
  return texts.map(() => null);
}

/** No embedding provider: always `null` (retrieve.ts uses keyword search). */
export async function embedQuery(_text: string): Promise<number[] | null> {
  return null;
}

/** Whether vectors are being produced (false: no provider configured). */
export function embeddingsEnabled(): boolean {
  return false;
}
