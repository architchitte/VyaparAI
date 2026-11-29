import { Router } from "express";
import { getDb } from "../lib/db";
import { env } from "../lib/env";
import { allowlist } from "../lib/whatsapp";
import { twilioConfigProblem } from "../lib/twilioWhatsapp";
import { ok } from "../lib/http";
import { isSupabaseConfigured } from "../lib/supabase";
import { fullHealth } from "../services/healthFull";

export const healthRouter = Router();

async function checkDatabase(): Promise<{ ok: boolean; latencyMs: number | null; error?: string }> {
  if (!env.DATABASE_URL) return { ok: false, latencyMs: null, error: "DATABASE_URL not set" };
  const started = Date.now();
  try {
    await Promise.race([
      getDb()`select 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout after 3s")), 3000)),
    ]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, latencyMs: null, error: err instanceof Error ? err.message : String(err) };
  }
}

healthRouter.get("/health", async (_req, res) => {
  const database = await checkDatabase();
  const mocks = {
    MOCK_LLM: env.MOCK_LLM,
    MOCK_VOICE: env.MOCK_VOICE,
    MOCK_PAYTM: env.MOCK_PAYTM,
    MOCK_WHATSAPP: env.MOCK_WHATSAPP,
  };
  ok(res, {
    status: database.ok ? "ok" : "degraded",
    service: "vyaparai-api",
    time: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
    timezone: "Asia/Kolkata",
    database,
    mocks,
    mocksOn: Object.entries(mocks).filter(([, on]) => on).map(([name]) => name),
    demoMerchantId: env.DEMO_MERCHANT_ID ?? null,
    config: {
      supabase: isSupabaseConfigured(),
      llm: env.MOCK_LLM ? "mock" : env.GROQ_API_KEY && env.GROQ_MODEL ? "live" : "unconfigured",
      voice: env.MOCK_VOICE ? "mock" : env.SARVAM_API_KEY ? "live" : "unconfigured",
      paytm: env.MOCK_PAYTM ? "mock" : env.PAYTM_ENV,
      whatsapp: env.MOCK_WHATSAPP ? "mock" : !twilioConfigProblem() ? "live" : "unconfigured",
    },
    whatsapp: { provider: "twilio", sendDelaySeconds: env.SEND_DELAY_SECONDS, allowlisted: allowlist().size },
  }, database.ok ? 200 : 503);
});

/** Live check of the LLM (Groq), Sarvam, Paytm, WhatsApp and the DB (mock or real), cached 30 s. */
healthRouter.get("/health/full", async (req, res) => {
  ok(res, await fullHealth(req.query.refresh === "true"));
});
