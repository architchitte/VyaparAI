/**
 * Gemini text embeddings client (gemini-embedding-001, 768 MRL dimensions).
 * Batches document embedding requests and skips cleanly when MOCK_LLM=true or key is missing.
 */
import { GoogleGenAI } from "@google/genai";
import { env } from "./env";

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSION = 768;

const BATCH_SIZE = 50;
const DEFAULT_TIMEOUT_MS = 15_000;

let client: GoogleGenAI | undefined;

function getClient(): GoogleGenAI | null {
  if (env.MOCK_LLM || !env.GEMINI_API_KEY) return null;
  client ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return client;
}

export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

/** Format a numeric vector into pgvector literal syntax `[v1,v2,...]`. */
export function toPgVector(vec: number[]): string {
  return `[${vec.join(",")}]`;
}

function retryDelayMs(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err);
  if (!/429|RESOURCE_EXHAUSTED/i.test(msg)) return null;
  const secMatch = /retry in ([\d.]+)s/i.exec(msg) ?? /"retryDelay"\s*:\s*"(\d+)s"/i.exec(msg);
  const sec = secMatch ? Math.ceil(Number(secMatch[1])) + 2 : 35;
  return Math.min(Math.max(sec * 1000, 5_000), 65_000);
}

/**
 * Compute normalized 768-dim embeddings in batches.
 * Returns `null` entries when MOCK_LLM=true, API key is absent, or an API call fails cleanly.
 */
export async function embedTexts(
  texts: string[],
  opts: { taskType?: EmbeddingTaskType; timeoutMs?: number; maxRateLimitWaitMs?: number } = {},
): Promise<Array<number[] | null>> {
  if (texts.length === 0) return [];
  const ai = getClient();
  if (!ai) return texts.map(() => null);

  const taskType = opts.taskType ?? "RETRIEVAL_DOCUMENT";
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRateLimitWaitMs = opts.maxRateLimitWaitMs ?? 0;
  const out: Array<number[] | null> = new Array(texts.length).fill(null);

  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const chunk = texts.slice(start, start + BATCH_SIZE).map((t) => t.trim() || " ");
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await ai.models.embedContent({
          model: EMBEDDING_MODEL,
          contents: chunk,
          config: {
            taskType,
            outputDimensionality: EMBEDDING_DIMENSION,
            abortSignal: controller.signal,
          },
        });
        const embeddings = res.embeddings ?? [];
        for (let i = 0; i < chunk.length; i++) {
          const vals = embeddings[i]?.values;
          if (Array.isArray(vals) && vals.length === EMBEDDING_DIMENSION) {
            out[start + i] = vals;
          }
        }
        break;
      } catch (err) {
        const waitMs = attempt === 0 ? retryDelayMs(err) : null;
        if (waitMs !== null && waitMs <= maxRateLimitWaitMs) {
          console.log(`[embeddings] free-tier rate limit, waiting ${Math.ceil(waitMs / 1000)}s before continuing...`);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        console.warn(
          `[embeddings] ${EMBEDDING_MODEL} batch (${start}..${start + chunk.length - 1}) skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return out;
}

/** Embed a single search query for pgvector similarity search. */
export async function embedQuery(text: string): Promise<number[] | null> {
  const [vec] = await embedTexts([text], { taskType: "RETRIEVAL_QUERY", timeoutMs: 5000 });
  return vec ?? null;
}
