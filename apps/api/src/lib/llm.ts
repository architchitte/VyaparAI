/**
 * The ONLY place that talks to the LLM (Google Gemini via @google/genai).
 * All other code must use generateText / generateJson from here.
 */
import { ApiError, GoogleGenAI, type GenerateContentConfig } from "@google/genai";
import { z } from "zod";
import { env } from "./env";
import { MOCK_TEXT, sampleFromJsonSchema } from "./llm-mock";

const TIMEOUT_MS = 15_000;

export class LlmError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LlmError";
  }
}

let client: GoogleGenAI | undefined;

function getClient(): { ai: GoogleGenAI; model: string } {
  if (!env.GEMINI_API_KEY) {
    throw new LlmError("GEMINI_API_KEY is not set. Add it to apps/api/.env or set MOCK_LLM=true.");
  }
  if (!env.GEMINI_MODEL) {
    throw new LlmError("GEMINI_MODEL is not set. Add a Flash-class model name to apps/api/.env.");
  }
  client ??= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return { ai: client, model: env.GEMINI_MODEL };
}

/** Turns the SDK's ApiError (whose message is a raw JSON body) into one readable line. */
function describeApiError(err: ApiError): string {
  let detail = err.message;
  try {
    const body = JSON.parse(err.message) as { error?: { message?: string } };
    detail = body.error?.message?.split("\n")[0]?.trim() || detail;
  } catch {
    // message was not JSON; keep it as is
  }
  if (err.status === 429) {
    const retry = /retry in ([\d.]+)s/i.exec(err.message)?.[1];
    const wait = retry ? ` Retry in ~${Math.ceil(Number(retry))}s.` : "";
    return `Gemini quota/rate limit exceeded (429).${wait} Or set MOCK_LLM=true for the demo.`;
  }
  if (err.status === 401 || err.status === 403) {
    return `Gemini rejected the API key (${err.status}). Check GEMINI_API_KEY. ${detail}`;
  }
  if (err.status === 404) {
    return `Gemini model not found (404). Check GEMINI_MODEL. ${detail}`;
  }
  return `Gemini API error ${err.status}: ${detail}`;
}

/** One Gemini call with a hard timeout and readable errors. Returns the raw text. */
async function callGemini(prompt: string, config: GenerateContentConfig): Promise<string> {
  const { ai, model } = getClient();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      // Client-side timeout only. Don't set httpOptions.timeout: the SDK turns it into an
      // X-Server-Timeout header and Gemini then answers 504 DEADLINE_EXCEEDED server-side.
      config: { ...config, abortSignal: controller.signal },
    });
    const text = response.text;
    if (!text) {
      const reason =
        response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason;
      throw new LlmError(`Gemini returned an empty response${reason ? ` (reason: ${reason})` : ""}.`);
    }
    return text;
  } catch (err) {
    if (err instanceof LlmError) throw err;
    if (controller.signal.aborted) {
      throw new LlmError(`Gemini did not respond within ${TIMEOUT_MS / 1000}s.`, { cause: err });
    }
    if (err instanceof ApiError) {
      throw new LlmError(describeApiError(err), { cause: err });
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new LlmError(`Gemini request failed: ${message}`, { cause: err });
  } finally {
    clearTimeout(timer);
  }
}

/** Plain-text generation. */
export async function generateText(prompt: string, systemInstruction?: string): Promise<string> {
  if (env.MOCK_LLM) return MOCK_TEXT;
  return callGemini(prompt, systemInstruction ? { systemInstruction } : {});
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
): Promise<T> {
  const jsonSchema = toGeminiJsonSchema(schema);

  if (env.MOCK_LLM) {
    const sample = schema.safeParse(sampleFromJsonSchema(jsonSchema));
    if (!sample.success) {
      throw new LlmError(`MOCK_LLM sample does not match schema: ${z.prettifyError(sample.error)}`);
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
    const parsed = parseJson(await callGemini(prompt, config), schema);
    if (parsed.ok) return parsed.data;
    lastError = parsed.error;
  }
  throw new LlmError(`Gemini JSON did not match the expected schema after 2 attempts: ${lastError}`);
}
