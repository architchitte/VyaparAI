/**
 * Quota protection for the LLM (Groq free tier: ~30 requests/min and ~1,000/day per model):
 *  - a sliding one-minute budget per model (LLM_MAX_PER_MINUTE) and a cooldown after a 429,
 *    so we fail over to GROQ_FALLBACK_MODEL / the rule parser without spending a request;
 *  - a 10-minute cache of identical prompts, so rehearsals don't burn the daily quota;
 *  - per-model call counters for the IST day (a hint only: they reset when the API restarts).
 */
import { createHash } from "node:crypto";
import { env } from "./env";

const WINDOW_MS = 60_000;
const DEFAULT_COOLDOWN_SEC = 60;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 200;

const recent = new Map<string, number[]>();
const cooldownUntil = new Map<string, number>();
const today = { day: "", calls: new Map<string, number>() };
const cache = new Map<string, { value: string; expires: number }>();
let cacheHits = 0;

const istDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

function callsInWindow(model: string): number[] {
  const now = Date.now();
  const list = (recent.get(model) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.set(model, list);
  return list;
}

/** Why this model must be skipped right now, or null if a call is allowed. */
export function blockedReason(model: string): string | null {
  const until = cooldownUntil.get(model) ?? 0;
  if (until > Date.now()) return `${model} cooling down after a 429 (${Math.ceil((until - Date.now()) / 1000)}s left)`;
  if (callsInWindow(model).length >= env.LLM_MAX_PER_MINUTE) {
    return `${model} hit the local guard (${env.LLM_MAX_PER_MINUTE} calls/min)`;
  }
  return null;
}

export function recordCall(model: string): void {
  callsInWindow(model).push(Date.now());
  const day = istDay();
  if (today.day !== day) {
    today.day = day;
    today.calls.clear();
  }
  today.calls.set(model, (today.calls.get(model) ?? 0) + 1);
}

export function coolDown(model: string, retryAfterSec?: number): void {
  cooldownUntil.set(model, Date.now() + (retryAfterSec ?? DEFAULT_COOLDOWN_SEC) * 1000);
}

export function cacheKey(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return undefined;
  }
  cacheHits++;
  return hit.value;
}

export function cacheSet(key: string, value: string): void {
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

/** For GET /health/full and the demo checklist. */
export function llmUsage(models: string[]) {
  const day = istDay();
  return {
    maxPerMinute: env.LLM_MAX_PER_MINUTE,
    cacheEntries: cache.size,
    cacheHits,
    models: models.map((model) => ({
      model,
      callsToday: today.day === day ? today.calls.get(model) ?? 0 : 0,
      callsLastMinute: callsInWindow(model).length,
      coolingDownSec: Math.max(0, Math.ceil(((cooldownUntil.get(model) ?? 0) - Date.now()) / 1000)),
    })),
  };
}
