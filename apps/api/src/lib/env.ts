import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// Load apps/api/.env first, then fall back to the repo-root .env.
dotenv.config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
dotenv.config({ path: path.join(__dirname, "..", "..", "..", "..", ".env"), quiet: true });

const boolFlag = (fallback: boolean) =>
  z
    .enum(["true", "false"])
    .default(fallback ? "true" : "false")
    .transform((v) => v === "true");

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  TZ: z.string().default("Asia/Kolkata"),

  // Supabase — service_role key is backend-only, never ship it to the app.
  SUPABASE_URL: z.url().optional().or(z.literal("").transform(() => undefined)),
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
  SUPABASE_ANON_KEY: optionalString,
  // Direct Postgres URL (Supabase session pooler) for scripts/migrations
  DATABASE_URL: optionalString,

  // LLM (Google Gemini) + voice (Sarvam AI)
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: optionalString,
  /** Thinking level for fast parsing calls (voice intents). "minimal" is the fastest. */
  GEMINI_THINKING: z.enum(["minimal", "low", "medium", "high"]).default("low"),
  SARVAM_API_KEY: optionalString,

  // Paytm PG (staging)
  PAYTM_MID: optionalString,
  PAYTM_KEY: optionalString,
  PAYTM_ENV: z.enum(["staging", "production"]).default("staging"),
  // Optional host overrides (required for production: the docs read in Task 5 only show staging hosts)
  PAYTM_LINK_HOST: z.url().optional().or(z.literal("").transform(() => undefined)),
  PAYTM_STATUS_HOST: z.url().optional().or(z.literal("").transform(() => undefined)),

  // WhatsApp Cloud API
  WHATSAPP_TOKEN: optionalString,
  WHATSAPP_PHONE_ID: optionalString,
  /** Undo grace period: approved messages wait this long in the queue before they are sent. */
  SEND_DELAY_SECONDS: z.coerce.number().int().min(0).max(600).default(20),

  // Mock switches
  MOCK_PAYTM: boolFlag(true),
  MOCK_WHATSAPP: boolFlag(true),
  MOCK_VOICE: boolFlag(false),
  MOCK_LLM: boolFlag(false),

  // Optional fixed "today" for demos, YYYY-MM-DD (Asia/Kolkata)
  DEMO_DATE: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "DEMO_DATE must be YYYY-MM-DD")
    .optional()
    .or(z.literal("").transform(() => undefined)),

  // Demo shop created by `npm run seed` (written to .env by the seed script)
  DEMO_MERCHANT_ID: z.uuid().optional().or(z.literal("").transform(() => undefined)),
  // Optional comma-separated real numbers (e.g. 919876543210) for scenario customers
  DEMO_PHONES: optionalString,

  API_BASE_URL: z.url().optional().or(z.literal("").transform(() => undefined)),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("❌ Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;

// Keep all date math in IST.
process.env.TZ = env.TZ;
