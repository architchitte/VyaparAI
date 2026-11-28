/**
 * The ONLY place that talks to the LLM (Google Gemini via @google/genai).
 * All other code must use generateText / generateJson from here.
 */
import { ApiError, GoogleGenAI, ThinkingLevel, type GenerateContentConfig } from "@google/genai";
import { z } from "zod";
import { env } from "./env";
import { MOCK_TEXT, sampleFromJsonSchema } from "./llm-mock";

const DEFAULT_TIMEOUT_MS = 15_000;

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
  /** Gemini thinking level; use "low" (or "minimal") for fast parsing. Model default if omitted. */
  thinking?: "minimal" | "low" | "medium" | "high";
  /** Hard client-side timeout. Default 15 s. */
  timeoutMs?: number;
};

const THINKING: Record<NonNullable<LlmOptions["thinking"]>, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

let client: GoogleGenAI | undefined;

function getClient(): { ai: GoogleGenAI; model: string } {
  if (!env.GEMINI_API_KEY) {
    throw new LlmError("GEMINI_API_KEY is not set. Add it to apps/api/.env or set MOCK_LLM=true.", "config");
  }
  if (!env.GEMINI_MODEL) {
    throw new LlmError("GEMINI_MODEL is not set. Add a Flash-class model name to apps/api/.env.", "config");
  }
  client ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return { ai: client, model: env.GEMINI_MODEL };
}

/** Turns the SDK's ApiError (whose message is a raw JSON body) into one readable LlmError. */
function fromApiError(err: ApiError): LlmError {
  let detail = err.message;
  try {
    const body = JSON.parse(err.message) as { error?: { message?: string } };
    detail = body.error?.message?.split("\n")[0]?.trim() || detail;
  } catch {
    // message was not JSON; keep it as is
  }
  if (err.status === 429) {
    const retry = /retry in ([\d.]+)s/i.exec(err.message)?.[1];
    const retryAfterSec = retry ? Math.ceil(Number(retry)) : undefined;
    const wait = retryAfterSec ? ` Retry in ~${retryAfterSec}s.` : "";
    return new LlmError(`Gemini quota/rate limit exceeded (429).${wait} Or set MOCK_LLM=true for the demo.`, "rate_limit", { cause: err, retryAfterSec });
  }
  if (err.status === 401 || err.status === 403) {
    return new LlmError(`Gemini rejected the API key (${err.status}). Check GEMINI_API_KEY. ${detail}`, "auth", { cause: err });
  }
  if (err.status === 404) {
    return new LlmError(`Gemini model not found (404). Check GEMINI_MODEL. ${detail}`, "model", { cause: err });
  }
  return new LlmError(`Gemini API error ${err.status}: ${detail}`, "api", { cause: err });
}

/** One Gemini call with a hard timeout and readable errors. Returns the raw text. */
async function callGemini(prompt: string, config: GenerateContentConfig, options: LlmOptions): Promise<string> {
  const { ai, model } = getClient();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      // Client-side timeout only. Don't set httpOptions.timeout: the SDK turns it into an
      // X-Server-Timeout header and Gemini then answers 504 DEADLINE_EXCEEDED server-side.
      config: {
        ...config,
        ...(options.thinking ? { thinkingConfig: { thinkingLevel: THINKING[options.thinking] } } : {}),
        abortSignal: controller.signal,
      },
    });
    const text = response.text;
    if (!text) {
      const reason = response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason;
      throw new LlmError(`Gemini returned an empty response${reason ? ` (reason: ${reason})` : ""}.`, "empty");
    }
    return text;
  } catch (err) {
    if (err instanceof LlmError) throw err;
    if (controller.signal.aborted) {
      throw new LlmError(`Gemini did not respond within ${timeoutMs / 1000}s.`, "timeout", { cause: err });
    }
    if (err instanceof ApiError) throw fromApiError(err);
    const message = err instanceof Error ? err.message : String(err);
    throw new LlmError(`Gemini request failed: ${message}`, "network", { cause: err });
  } finally {
    clearTimeout(timer);
  }
}

/** Plain-text generation. */
export async function generateText(prompt: string, systemInstruction?: string, options: LlmOptions = {}): Promise<string> {
  if (env.MOCK_LLM) return MOCK_TEXT;
  return callGemini(prompt, systemInstruction ? { systemInstruction } : {}, options);
}

/** zod schema → JSON Schema for Gemini's responseJsonSchema (without the $schema key). */
function toGeminiJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const full = z.toJSONSchema(schema, { io: "output" }) as Record<string, unknown>;
  const { $schema: _dialect, ...jsonSchema } = full;
  return jsonSchema;
}

type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

function parseJson<T>(raw: string, schema: z.ZodType<T>): ParseResult<T> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, error: "response was not valid JSON" };
  }
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  return { ok: false, error: z.prettifyError(result.error) };
}

/**
 * Structured generation: Gemini is constrained to the schema's JSON Schema,
 * then the result is validated with zod. Retries once if parsing/validation fails.
 */
export async function generateJson<T>(
  prompt: string,
  schema: z.ZodType<T>,
  systemInstruction?: string,
  options: LlmOptions = {},
): Promise<T> {
  const jsonSchema = toGeminiJsonSchema(schema);

  if (env.MOCK_LLM) {
    const sample = schema.safeParse(sampleFromJsonSchema(jsonSchema));
    if (!sample.success) {
      throw new LlmError(`MOCK_LLM sample does not match schema: ${z.prettifyError(sample.error)}`, "schema");
    }
    return sample.data;
  }

  const config: GenerateContentConfig = {
    responseMimeType: "application/json",
    responseJsonSchema: jsonSchema,
    ...(systemInstruction ? { systemInstruction } : {}),
  };

  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const parsed = parseJson(await callGemini(prompt, config, options), schema);
    if (parsed.ok) return parsed.data;
    lastError = parsed.error;
  }
  throw new LlmError(`Gemini JSON did not match the expected schema after 2 attempts: ${lastError}`, "schema");
}
