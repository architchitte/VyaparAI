import { Router } from "express";
import { env } from "../lib/env";
import { isSupabaseConfigured } from "../lib/supabase";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "vyaparai-api",
    time: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
    timezone: "Asia/Kolkata",
    demoDate: env.DEMO_DATE ?? null,
    config: {
      supabase: isSupabaseConfigured(),
      llm: env.MOCK_LLM ? "mock" : env.GEMINI_API_KEY && env.GEMINI_MODEL ? "live" : "unconfigured",
      voice: env.MOCK_VOICE ? "mock" : Boolean(env.SARVAM_API_KEY) ? "live" : "unconfigured",
      paytm: env.MOCK_PAYTM ? "mock" : env.PAYTM_ENV,
      whatsapp: env.MOCK_WHATSAPP ? "mock" : "live",
    },
  });
});
