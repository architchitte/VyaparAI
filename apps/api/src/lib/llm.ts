/**
 * The ONLY place that talks to the LLM (Groq, OpenAI-compatible chat completions, plain fetch).
 * All other code must use generateText / generateJson from here.
 *
 * Resilience: GROQ_MODEL first; on 429 / timeout / model or API error it tries GROQ_FALLBACK_MODEL
 * once; if that fails too the LlmError reaches the caller, which uses its rule-based parser or fixed
 * template. A local per-model rate guard (llmGuard.ts) skips a model before it is called, and
 * identical prompts are answered from a 10-minute cache.
 */
import { z } from "zod";
import { env } from "./env";
import { MOCK_TEXT, sampleFromJsonSchema } from "./llm-mock";
import { blockedReason, cacheGet, cacheKey, cacheSet, coolDown, llmUsage, recordCall } from "./llmGuard";

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_COMPLETION_TOKENS = 1024;
/** Free tier is ~8,000 tokens/min per model and one voice intent is ~2,000: below this, rest the model. */
const MIN_TOKENS_LEFT = 2500;

/** Groq reset headers look like "56.66s", "1m2.3s" or "450ms". */
function parseResetSec(value: string | null): number | undefined {
  if (!value) return undefined;
  const m = /^(?:(\d+)m)?(?:([\d.]+)s)?(?:([\d.]+)ms)?$/.exec(value.trim());
  if (!m) return undefined;
  const sec = Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 1000;
  return sec > 0 ? Math.ceil(sec) : undefined;
}

export type LlmErrorKind = "config" | "timeout" | "rate_limit" | "auth" | "model" | "api" | "empty" | "schema" | "network";

export class LlmError extends Error {
  constructor(
    message: string,
    readonly kind: LlmErrorKind,
    options?: { cause?: unknown; retryAfterSec?: number },
  ) {
    super(message, options);
    this.name = "LlmError";
    this.retryAfterSec = options?.retryAfterSec;
  }
  readonly retryAfterSec?: number;
}

export type LlmOptions = {
  /** Reasoning effort for reasoning models (gpt-oss); "minimal" maps to "low". Model default if omitted. */
  thinking?: "minimal" | "low" | "medium" | "high";
  /** Hard client-side timeout. Default 15 s. */
  timeoutMs?: number;
};

type ChatMessage = { role: "system" | "user"; content: string };
type ResponseFormat =
  | { type: "json_schema"; json_schema: { name: string; schema: Record<string, unknown>; strict: false } }
  | { type: "json_object" };
type RequestShape = { system?: string; responseFormat?: ResponseFormat };

function apiKey(): string {
  if (!env.GROQ_API_KEY) {
    throw new LlmError("GROQ_API_KEY is not set. Add it to apps/api/.env or set MOCK_LLM=true.", "config");
  }
  if (!env.GROQ_MODEL) {
    throw new LlmError("GROQ_MODEL is not set. Add a Groq model ID (console.groq.com/docs/models) to apps/api/.env.", "config");
  }
  return env.GROQ_API_KEY;
}

/** GROQ_MODEL, then GROQ_FALLBACK_MODEL (if set and different). */
export function llmModels(): string[] {
  const models = [env.GROQ_MODEL, env.GROQ_FALLBACK_MODEL].filter((m): m is string => Boolean(m));
  return [...new Set(models)];
}

/** Errors worth one more try on the fallback model (auth/config/network would fail there too). */
const TRY_FALLBACK_ON = new Set<LlmErrorKind>(["rate_limit", "timeout", "model", "api", "empty"]);

/** gpt-oss models take reasoning_effort (low | medium | high); others ignore thinking. */
function reasoningParams(model: string, thinking: LlmOptions["thinking"]): Record<string, unknown> {
  if (!/gpt-oss/i.test(model)) return {};
  return {
    include_reasoning: false,
    ...(thinking ? { reasoning_effort: thinking === "minimal" ? "low" : thinking } : {}),
  };
}

/** Readable LlmError from a Groq HTTP error ({ error: { message, type, code } }). */
async function fromHttpError(res: Response): Promise<LlmError> {
  let detail = `HTTP ${res.status}`;
  try {
    const body = (await res.json()) as { error?: { message?: string; code?: string } };
    detail = body.error?.message?.split("\n")[0]?.trim() || detail;
  } catch {
    // body was not JSON; keep the status
  }
  if (res.status === 429) {
    const header = Number(res.headers.get("retry-after"));
    const retryAfterSec = Number.isFinite(header) && header > 0 ? Math.ceil(header) : undefined;
    const wait = retryAfterSec ? ` Retry in ~${retryAfterSec}s.` : "";
    return new LlmError(`Groq rate limit exceeded (429).${wait} ${detail}`, "rate_limit", { retryAfterSec });
  }
  if (res.status === 401 || res.status === 403) {
    return new LlmError(`Groq rejected the API key (${res.status}). Check GROQ_API_KEY. ${detail}`, "auth");
  }
  if (res.status === 404) {
    return new LlmError(`Groq model not found (404). Check GROQ_MODEL. ${detail}`, "model");
  }
  return new LlmError(`Groq API error ${res.status}: ${detail}`, "api");
}

type GroqResult = { text: string; tokens: number | null; tokensLeft: number | null; resetSec: number | undefined };

/** One Groq chat completion with a hard timeout and readable errors. */
async function callGroq(model: string, prompt: string, shape: RequestShape, options: LlmOptions): Promise<GroqResult> {
  const key = apiKey();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const messages: ChatMessage[] = [
    ...(shape.system ? [{ role: "system" as const, content: shape.system }] : []),
    { role: "user", content: prompt },
  ];

  try {
    const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        max_completion_tokens: MAX_COMPLETION_TOKENS,
        ...(shape.responseFormat ? { response_format: shape.responseFormat } : {}),
        ...reasoningParams(model, options.thinking),
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw await fromHttpError(res);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string | null }; finish_reason?: string }[];
      usage?: { total_tokens?: number };
    };
    const choice = json.choices?.[0];
    const text = choice?.message?.content?.trim();
    if (!text) {
      throw new LlmError(`Groq returned an empty response${choice?.finish_reason ? ` (finish: ${choice.finish_reason})` : ""}.`, "empty");
    }
    const left = Number(res.headers.get("x-ratelimit-remaining-tokens"));
    return {
      text,
      tokens: json.usage?.total_tokens ?? null,
      tokensLeft: Number.isFinite(left) && res.headers.has("x-ratelimit-remaining-tokens") ? left : null,
      resetSec: parseResetSec(res.headers.get("x-ratelimit-reset-tokens")),
    };
  } catch (err) {
    if (err instanceof LlmError) throw err;
    if (controller.signal.aborted) {
      throw new LlmError(`Groq did not respond within ${timeoutMs / 1000}s.`, "timeout", { cause: err });
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new LlmError(`Groq request failed: ${message}`, "network", { cause: err });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Primary model, then the fallback model (once), then throw (the caller's rules/template take over).
 * Logs which path answered.
 */
async function callWithFallback(prompt: string, shape: RequestShape, options: LlmOptions): Promise<string> {
  apiKey(); // config errors first
  let lastError: LlmError | undefined;
  for (const [i, model] of llmModels().entries()) {
    const role = i === 0 ? "primary" : "fallback";
    const blocked = blockedReason(model);
    if (blocked) {
      console.warn(`[llm] ${role} skipped: ${blocked}`);
      lastError = new LlmError(`Groq skipped: ${blocked}.`, "rate_limit");
      continue;
    }
    recordCall(model);
    const started = Date.now();
    try {
      const r = await callGroq(model, prompt, shape, options);
      console.log(`[llm] ${role} ${model} ok ${Date.now() - started}ms · ${r.tokens ?? "?"} tokens, ${r.tokensLeft ?? "?"} left this minute`);
      // Out of per-minute tokens soon: rest this model so the next call goes straight to the fallback / rules
      if (r.tokensLeft !== null && r.tokensLeft < MIN_TOKENS_LEFT) coolDown(model, r.resetSec);
      return r.text;
    } catch (err) {
      if (!(err instanceof LlmError)) throw err;
      lastError = err;
      if (err.kind === "rate_limit") coolDown(model, err.retryAfterSec);
      console.warn(`[llm] ${role} ${model} failed (${err.kind}) after ${Date.now() - started}ms: ${err.message}`);
      if (!TRY_FALLBACK_ON.has(err.kind)) break;
    }
  }
  console.warn("[llm] no model answered: caller uses its rule parser / fixed template");
  throw lastError ?? new LlmError("No Groq model configured.", "config");
}

/** Plain-text generation. */
export async function generateText(prompt: string, systemInstruction?: string, options: LlmOptions = {}): Promise<string> {
  if (env.MOCK_LLM) return MOCK_TEXT;
  const key = cacheKey(["text", prompt, systemInstruction ?? null, options.thinking ?? null]);
  const hit = cacheGet(key);
  if (hit !== undefined) {
    console.log("[llm] cache hit (same prompt in the last 10 min)");
    return hit;
  }
  const text = await callWithFallback(prompt, { system: systemInstruction }, options);
  cacheSet(key, text);
  return text;
}

/** zod schema → JSON Schema for response_format (without the $schema key). */
function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const full = z.toJSONSchema(schema, { io: "output" }) as Record<string, unknown>;
  const { $schema: _dialect, ...jsonSchema } = full;
  return jsonSchema;
}

type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

function parseJson<T>(raw: string, schema: z.ZodType<T>): ParseResult<T> {
  let value: unknown;
  try {
    // Tolerate a ```json fence, which some models add even in JSON mode.
    value = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return { ok: false, error: "response was not valid JSON" };
  }
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, error: z.prettifyError(result.error) };
}

/**
 * Structured generation: the model gets the schema's JSON Schema as response_format (json_schema,
 * non-strict so optional fields stay optional); the result is validated with zod. Retries once if
 * parsing/validation fails.
 */
export async function generateJson<T>(
  prompt: string,
  schema: z.ZodType<T>,
  systemInstruction?: string,
  options: LlmOptions = {},
): Promise<T> {
  const jsonSchema = toJsonSchema(schema);

  if (env.MOCK_LLM) {
    const sample = schema.safeParse(sampleFromJsonSchema(jsonSchema));
    if (!sample.success) {
      throw new LlmError(`MOCK_LLM sample does not match schema: ${z.prettifyError(sample.error)}`, "schema");
    }
    return sample.data;
  }

  // The schema goes once, in response_format (Groq enforces it); repeating it in the prompt would
  // cost a few hundred tokens per call against the free tier's per-minute token limit.
  const shape: RequestShape = {
    system: [systemInstruction, "Reply with ONE JSON object only (no prose, no code fence)."].filter(Boolean).join("\n\n"),
    responseFormat: { type: "json_schema", json_schema: { name: "response", schema: jsonSchema, strict: false } },
  };

  const key = cacheKey(["json", prompt, systemInstruction ?? null, jsonSchema, options.thinking ?? null]);
  const hit = cacheGet(key);
  if (hit !== undefined) {
    const cached = parseJson(hit, schema);
    if (cached.ok) {
      console.log("[llm] cache hit (same prompt in the last 10 min)");
      return cached.data;
    }
  }

  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await callWithFallback(prompt, shape, options);
    const parsed = parseJson(raw, schema);
    if (parsed.ok) {
      cacheSet(key, raw);
      return parsed.data;
    }
    lastError = parsed.error;
  }
  throw new LlmError(`Groq JSON did not match the expected schema after 2 attempts: ${lastError}`, "schema");
}

export type LlmPing = { ok: boolean; mode: "mock" | "real"; detail: string; latencyMs: number | null };

/**
 * Lightweight live check for GET /health/full: reads the model's metadata (GET /models/:id), which
 * uses no completion quota. Never sends a prompt.
 */
export async function pingLlm(timeoutMs = 4000): Promise<LlmPing> {
  if (env.MOCK_LLM) return { ok: true, mode: "mock", detail: "MOCK_LLM on (rule parser + fixed templates)", latencyMs: null };
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const key = apiKey();
    const model = env.GROQ_MODEL!;
    // Model IDs contain a slash ("openai/gpt-oss-20b"): encode each segment, keep the "/".
    const res = await fetch(`${GROQ_BASE_URL}/models/${model.split("/").map(encodeURIComponent).join("/")}`, {
      headers: { authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    if (!res.ok) throw await fromHttpError(res);
    const blocked = blockedReason(model);
    return { ok: true, mode: "real", detail: blocked ? `${model} reachable, but ${blocked}` : `${model} reachable`, latencyMs: Date.now() - started };
  } catch (err) {
    const message = controller.signal.aborted
      ? `Groq did not answer within ${timeoutMs / 1000}s`
      : err instanceof Error ? err.message : String(err);
    return { ok: false, mode: "real", detail: message, latencyMs: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Model order (primary, fallback) + per-model call counters (since the API started, IST day) + cache stats. */
export function llmStats() {
  return { order: llmModels(), ...llmUsage(llmModels()) };
}
