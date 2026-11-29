import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

/** apps/api/.env (also watched for API_BASE_URL / DEV_ADMIN_TOKEN changes, lib/envReload.ts). */
export const ENV_FILE = path.join(__dirname, "..", "..", ".env");

// Load apps/api/.env first, then fall back to the repo-root .env.
dotenv.config({ path: ENV_FILE, quiet: true });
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

const stringWithDefault = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : fallback));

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

  // LLM (Groq, OpenAI-compatible) + voice (Sarvam AI)
  GROQ_API_KEY: optionalString,
  /** Groq model ID (console.groq.com/docs/models), e.g. openai/gpt-oss-20b. Never hardcoded. */
  GROQ_MODEL: optionalString,
  /** Second model tried once when GROQ_MODEL is rate-limited, slow or failing. */
  GROQ_FALLBACK_MODEL: optionalString,
  /** Local guard: at most this many LLM calls per minute per model (Groq free tier: 30). */
  LLM_MAX_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(25),
  /** Reasoning effort for fast parsing calls (voice intents); "minimal" = "low" on gpt-oss. */
  LLM_THINKING: z.enum(["minimal", "low", "medium", "high"]).default("low"),
  SARVAM_API_KEY: optionalString,
  TTS_PROVIDER: z
    .enum(["elevenlabs", "sarvam", ""])
    .optional()
    .transform((v) => (v === "sarvam" ? "sarvam" : "elevenlabs") as "elevenlabs" | "sarvam"),
  ELEVENLABS_API_KEY: optionalString,
  ELEVENLABS: optionalString,
  ELEVENLABS_VOICE_ID: stringWithDefault("FZkK3TvQ0pjyDmT8fzIW"),
  ELEVENLABS_MODEL_FAST: stringWithDefault("eleven_flash_v2_5"),
  ELEVENLABS_MODEL_RICH: stringWithDefault("eleven_multilingual_v2"),

  // Paytm PG (staging)
  PAYTM_MID: optionalString,
  PAYTM_KEY: optionalString,
  PAYTM_ENV: z.enum(["staging", "production"]).default("staging"),
  // Optional host overrides (required for production: the docs read in Task 5 only show staging hosts)
  PAYTM_LINK_HOST: z.url().optional().or(z.literal("").transform(() => undefined)),
  PAYTM_STATUS_HOST: z.url().optional().or(z.literal("").transform(() => undefined)),

  // WhatsApp via Twilio. Optional so mock mode works before credentials are supplied.
  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  TWILIO_WHATSAPP_FROM: optionalString,
  TWILIO_WHATSAPP_CONTENT_SID: optionalString,
  TWILIO_WHATSAPP_CONTENT_VARIABLES: optionalString,
  // Retired Meta credentials: parsed only for log redaction; never used for messaging.
  WHATSAPP_TOKEN: optionalString,
  WHATSAPP_PHONE_ID: optionalString,
  WHATSAPP_VERIFY_TOKEN: optionalString,
  WHATSAPP_APP_SECRET: optionalString,
  /** Undo grace period: approved messages wait this long in the queue before they are sent. */
  SEND_DELAY_SECONDS: z.coerce.number().int().min(0).max(600).default(20),

  // Mock switches
  MOCK_PAYTM: boolFlag(true),
  MOCK_WHATSAPP: boolFlag(true),
  MOCK_VOICE: boolFlag(false),
  MOCK_LLM: boolFlag(false),

  // /dev/* routes + panic switches (POST /dev/mode) need header x-admin-token = DEV_ADMIN_TOKEN.
  DEV_ADMIN_TOKEN: optionalString,
  // /dev/* stays available with NODE_ENV=production only when DEMO_MODE=true (e.g. a Render demo).
  DEMO_MODE: boolFlag(false),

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
}).transform((data) => ({
  ...data,
  ELEVENLABS_API_KEY: data.ELEVENLABS_API_KEY ?? data.ELEVENLABS,
}));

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
