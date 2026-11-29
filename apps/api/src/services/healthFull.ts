/**
 * GET /health/full: one lightweight live check per external service, mock or real, cached 30 s so
 * the /demo/live status bar can poll it. No check spends quota, money or sends a message.
 */
import { getDb } from "../lib/db";
import { env } from "../lib/env";
import { llmStats, pingLlm } from "../lib/llm";
import { pingPaytm } from "../lib/paytm";
import { pingSarvam } from "../lib/sarvam";
import { pingWhatsapp } from "../lib/whatsapp";
import { latestWhatsappDelivery } from "./whatsappStatus";

const CACHE_MS = 30_000;

export type ServiceCheck = { ok: boolean; mode: "mock" | "real"; detail: string; latencyMs: number | null };

async function pingDb(): Promise<ServiceCheck> {
  if (!env.DATABASE_URL) return { ok: false, mode: "real", detail: "DATABASE_URL not set", latencyMs: null };
  const started = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      getDb()`select 1`,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("no answer in 3s (Supabase paused?)")), 3000); }),
    ]);
    return { ok: true, mode: "real", detail: "Supabase Postgres ok", latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, mode: "real", detail: err instanceof Error ? err.message : String(err), latencyMs: null };
  } finally {
    clearTimeout(timer);
  }
}

async function runChecks() {
  const [llm, sarvam, paytm, whatsapp, db] = await Promise.all([pingLlm(), pingSarvam(), pingPaytm(), pingWhatsapp(), pingDb()]);
  const services = { llm, sarvam, paytm, whatsapp, db };
  return {
    allOk: Object.values(services).every((s) => s.ok),
    checkedAt: new Date().toISOString(),
    services,
    paytmEnv: env.MOCK_PAYTM ? "mock" : env.PAYTM_ENV,
  };
}

let cached: { at: number; value: Promise<Awaited<ReturnType<typeof runChecks>>> } | undefined;
let lastFlags = "";

export async function fullHealth(refresh = false) {
  // A panic switch (POST /dev/mode) changes the answer, so it invalidates the cache too.
  const flags = `${env.MOCK_LLM}${env.MOCK_VOICE}${env.MOCK_PAYTM}${env.MOCK_WHATSAPP}|${env.TWILIO_ACCOUNT_SID}|${env.TWILIO_AUTH_TOKEN}|${env.TWILIO_WHATSAPP_FROM}`;
  let fresh = false;
  if (refresh || !cached || Date.now() - cached.at > CACHE_MS || flags !== lastFlags) {
    cached = { at: Date.now(), value: runChecks() };
    lastFlags = flags;
    fresh = true;
  }
  const result = await cached.value;
  const whatsappDelivery = await latestWhatsappDelivery().catch(() => null);
  return { ...result, cached: !fresh, llm: llmStats(), whatsappProvider: "twilio", whatsappDelivery };
}
