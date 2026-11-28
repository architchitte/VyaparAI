Set up a monorepo for our hackathon project "VyaparAI". Do not build features yet — only the structure, configs and a project memory file.

PROJECT CONTEXT (write this into CLAUDE.md at the repo root so you remember it in every future task):
- VyaparAI is a voice-first AI copilot for small Indian kirana shops on Paytm (Paytm Build for India AI Hackathon, Track 1: Merchant Growth AI). Team: "sudo rm -rf".
- Core rule (safety layer): the AI only PROPOSES actions; nothing that spends money or messages a customer runs until the merchant approves. Every action goes to audit_log and can be undone.
- Features: voice khata (udhaar ledger), "Paisa aaya kya?" payment check, udhaar reminders with Paytm payment links, Regulars Radar (lapsed regular customers → win-back offer), festival-aware restock, evening voice briefing, loan readiness score.
- Languages: Hindi (Devanagari) + small English labels. Voice in Hindi/Hinglish/Marathi.
- Stack: 
  - apps/mobile: React Native with Expo (TypeScript, expo-router, expo-av for audio). UI is based on Stitch HTML exports in /design.
  - apps/api: Node.js + Express + TypeScript, Supabase (Postgres) via @supabase/supabase-js using the service_role key (backend only, never in the app).
  - Database: Supabase Postgres. Schema is in /vyaparai_schema.sql (already includes functions lapsed_regulars, find_recent_payment and view customer_balances).
  - External APIs, each with a MOCK mode controlled by env flags: LLM (Anthropic Claude, model for fast parsing), Sarvam AI (speech-to-text + text-to-speech), Paytm Payment Gateway STAGING (payment links, webhook, Transaction Status API), WhatsApp Cloud API.
  - Forecasting is done in TypeScript (moving average × festival boost), no Python.
- Coding rules: TypeScript strict, small files, clear names, no secrets in code, all env vars in .env (gitignored) with .env.example committed. Amounts in ₹ as numeric. Times in Asia/Kolkata.

TASKS:
1. Create folders: apps/api, apps/mobile, scripts, design (already exists), docs.
2. apps/api: init Express + TypeScript (tsx for dev), folders src/routes, src/services, src/lib, src/jobs. Add a GET /health route. Add src/lib/supabase.ts and src/lib/env.ts (validate env with zod).
3. apps/mobile: create an Expo app (TypeScript, expo-router) with an empty tab layout: Home, Khata, Speak (center), Suggestions, Stock. Add an env setting for API base URL.
4. Root .gitignore (node_modules, .env, .expo, dist) and a .env.example for api and mobile with: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY, ANTHROPIC_API_KEY, SARVAM_API_KEY, PAYTM_MID, PAYTM_KEY, PAYTM_ENV=staging, WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, MOCK_PAYTM=true, MOCK_WHATSAPP=true, MOCK_VOICE=false, DEMO_DATE (optional fixed date for demo), API_BASE_URL.
5. Root package.json scripts: "dev:api", "dev:mobile".
6. Write README.md with setup steps.
7. Run the API and confirm /health works. Show me the final folder tree.