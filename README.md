# VyaparAI

Voice-first AI copilot for kirana shops on Paytm. Built by team **sudo rm -rf** for the Paytm Build for India AI Hackathon (Track 1: Merchant Growth AI).

The AI only *proposes* actions. Anything that spends money or messages a customer waits for the merchant's approval, and every action is logged to `audit_log` so it can be undone.

## Repo layout

```
apps/api      Express + TypeScript backend (Supabase, Gemini, Sarvam, Paytm, WhatsApp)
apps/mobile   Expo (React Native + expo-router) app
design/       Stitch HTML exports the UI is based on
docs/         api.md (the API contract), mobile.md
scripts/      migrate.ts, seed.ts (demo data generator) and helpers in scripts/seed/
supabase/     schema.sql (schema snapshot) and migrations/*.sql
```

## Prerequisites

- Node.js 20+ (tested on 24) and npm
- Works on Windows (PowerShell), macOS and Linux. All npm scripts are cross-platform (`cross-env`, `run-s`, Node scripts; no bash syntax). Commands below are shown for PowerShell; on macOS/Linux use `cp` and `curl` instead of `Copy-Item` and `curl.exe`.
- A Supabase project (for real data)
- Expo Go on your phone, or an Android emulator / iOS simulator

## Setup

1. **Install dependencies** (runs `npm install` inside `apps/api` and `apps/mobile`; the root itself has no dependencies and no lockfile)
   ```powershell
   npm install
   ```
   `npm run install:all` re-installs the two apps. The bundled ffmpeg (`ffmpeg-static`, used only when Sarvam rejects an audio format) is downloaded during install; if it is missing, run `npm rebuild ffmpeg-static --prefix apps/api`.

2. **Configure the API**
   ```powershell
   Copy-Item apps/api/.env.example apps/api/.env
   ```
   Fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API), plus any API keys you have. For the LLM, create a key in Google AI Studio and set `GEMINI_API_KEY` and `GEMINI_MODEL` (the current Flash / Flash-Lite model ID). The `MOCK_*` flags let you run without Gemini, Paytm, WhatsApp or Sarvam credentials. Set `DEMO_DATE=YYYY-MM-DD` to pin "today" for a demo.

3. **Create the database**
   On a fresh Supabase project, run `supabase/schema.sql` in the SQL editor once. Then set `DATABASE_URL` (Supabase → Connect → Session pooler) in `apps/api/.env` and run the migrations and demo data:
   ```powershell
   npm run migrate   # idempotent, runs supabase/migrations/*.sql
   npm run seed      # creates the demo shop and prints verification checks
   ```

4. **Configure the mobile app**
   ```powershell
   Copy-Item apps/mobile/.env.example apps/mobile/.env
   ```
   Set `EXPO_PUBLIC_API_BASE_URL`. On a physical phone use your computer's LAN IP (e.g. `http://192.168.1.10:4000`); on the Android emulator use `http://10.0.2.2:4000`. Never put backend secrets in this file: everything prefixed `EXPO_PUBLIC_` ends up in the app bundle.

5. **Run**
   ```powershell
   npm run dev:api      # http://localhost:4000
   npm run dev:mobile   # scan the QR code with Expo Go
   ```
   No keys or no internet? `npm run dev:api:mock` starts the API with every `MOCK_*` flag on.
   Run only **one** API at a time: the Supabase session pooler allows 15 connections and each API keeps 5 open (a second copy exits with "Port 4000 is already in use").

6. **Check the API**
   ```powershell
   curl.exe http://localhost:4000/health
   # or: Invoke-RestMethod http://localhost:4000/health | ConvertTo-Json -Depth 5
   ```
   (In Windows PowerShell 5.1 plain `curl` is an alias for `Invoke-WebRequest`; use `curl.exe`.)
   The response reports which integrations are configured or mocked. To check the Gemini key:
   ```powershell
   curl.exe http://localhost:4000/llm/test
   ```

## Demo morning

Re-create the demo shop so every number lines up with today's date:

```powershell
npm run seed -- --reset
```

This deletes **only** the demo merchant's rows ("Sharma Kirana Store"), regenerates 400 days of data ending right now (IST), and fails loudly if any check is off (today's sales ₹8,450, udhaar total ₹14,050, recovered this month ₹6,800, 5 lapsed regulars incl. Mehta ji, Priya Nair's ₹340 two minutes ago, ...). Run it a few minutes before the demo: "Paisa aaya kya?" looks for payments in the last 10 minutes. Then, with the API running, `npm run smoke` checks every endpoint end to end.

Put your own WhatsApp numbers in `DEMO_PHONES` (comma-separated, e.g. `919876543210,919812345678`) before seeding: the
**1st number becomes Sunita Devi, the 2nd Mehta ji** (then Deepak Tiwari, Mohanlal Yadav, ...). `DEMO_PHONES` is also the
WhatsApp **allowlist**: only those numbers ever get a real message; every other customer is "mock-sent" (logged only).

### Demo checklist (WhatsApp)

1. `apps/api/.env`: `MOCK_WHATSAPP=false`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `DEMO_PHONES=<Sunita's phone>,<Mehta ji's phone>`.
2. `npm run seed -- --reset` (so those phones are on Sunita Devi and Mehta ji).
3. **Morning of judging: from both demo phones, send "Hi" to the WhatsApp test number.** Meta only allows free-form
   messages within 24 hours of the customer's last message; without it a reminder fails with
   *"Customer ne 24 ghante mein message nahi kiya — pehle 'Hi' bhejna hoga"* (error 131047).
4. Approved reminders / offers wait `SEND_DELAY_SECONDS` (default 20) before sending, so Undo really stops them.
5. Rehearse in mock mode first: `npm run dev:api:mock` then `npm run smoke:p2` (re-seed afterwards).

## Testing with Paytm staging

The default is `MOCK_PAYTM=true`: payment links open a local "test cashier" (Pay / Fail) that sends the same signed webhook Paytm
would, so everything works offline. `npm run smoke:payments` tests that whole pipeline.

To use the real **Paytm staging** gateway:

1. In `apps/api/.env` set `MOCK_PAYTM=false`, `PAYTM_ENV=staging`, your staging `PAYTM_MID` and `PAYTM_KEY`
   (dashboard → API keys). **Quote the key** if it contains `#`: `PAYTM_KEY='abc#…'` (otherwise dotenv cuts it).
   Payment Links must be enabled on the staging MID; if Create Link answers `5023 Merchant Id is invalid`, ask Paytm to enable it.
2. Start a public tunnel so Paytm can reach the webhook (PowerShell; install once with
   `winget install --id Cloudflare.cloudflared`):
   ```powershell
   cloudflared tunnel --url http://localhost:4000
   ```
   Copy the `https://….trycloudflare.com` URL into `API_BASE_URL` (the webhook is `$API_BASE_URL/paytm/webhook/link`), then restart the API.
3. `npm run dev:api` and open `http://localhost:4000/demo/live` on the projector (it creates a ₹50 demo link and shows its QR).
   Or create one yourself: `Invoke-RestMethod -Method Post http://localhost:4000/payments/demo-link -ContentType application/json -Body '{"amount":50}'`.
4. Pay with Paytm's staging test instruments: **UPI** VPA `7777777777@paytm` and the **Paytm UPI Test App** (enter any mPIN = success;
   Decline = failure); **cards**: any Visa/Mastercard, future expiry, CVV `123`, OTP `489871`; net banking: pick success/failure on Paytm's page.
5. Watch `/demo/live`: the payment appears with "✓ Verified by Paytm" once the webhook has been checked against the Transaction Status API.
   "Paisa aaya kya?" (voice or `GET /payments/check?amount=50`) answers "Haan, ₹50 aaya, Paytm se confirm hai."

## Scripts

| Command | What it does |
| --- | --- |
| `npm install` | Install api and mobile (postinstall; each app has its own lockfile) |
| `npm run install:all` | Re-install deps for api and mobile |
| `npm run dev:api` | Start the API with tsx watch |
| `npm run dev:api:mock` | Same, with all `MOCK_*` flags on (no keys / offline) |
| `npm run dev:mobile` | Start the Expo dev server |
| `npm run migrate` | Run `supabase/migrations/*.sql` (idempotent) |
| `npm run seed` | Create the demo shop (`-- --reset` to re-create it) |
| `npm run smoke` | End-to-end API checks against the running API |
| `npm run smoke:payments` | Paytm pipeline checks in MOCK mode (cleans up its rows) |
| `npm run smoke:p2` | Reminders + Regulars Radar + WhatsApp queue (needs `dev:api:mock`, fresh seed; re-seed after) |
| `npm run smoke:voice` | Voice agent checks (add `-- --pace=13` to stay under the Gemini free-tier limit) |
| `npm run typecheck` | Type-check api, scripts and mobile |

## API

Every endpoint with request/response examples: [docs/api.md](docs/api.md). It is the contract between backend and mobile.
Regulars, restock, briefing, loan score and the reminder buttons are **stubs** for now: final response shape, fixture data, `meta: { stub: true }`.

## Team workflow

Two developers push to the same branch (`main`) at the same time. Conflicts are avoided by ownership, not by branches:

| Owner | Files |
| --- | --- |
| PraDy (backend) | `apps/api/`, `supabase/`, `scripts/`, `docs/api.md`, root `package.json`, root `CLAUDE.md`, `.gitignore`, `.env.example` files, `design/` (read-only for others) |
| Harshvardhan (mobile) | `apps/mobile/` (incl. `apps/mobile/CLAUDE.md` and its `package-lock.json`), `docs/mobile.md` |

Rules: nobody edits the other person's files (ask the owner instead); commit only your own folders, **never `git add .`**;
pull with rebase before every push; commit messages start with `api:` or `mobile:`. API shape changes go into `docs/api.md` first.
There is no root lockfile and no npm workspaces: install packages inside your app (`npm --prefix apps/api install <pkg>`).

Once per clone:

```powershell
git config pull.rebase true
git config rebase.autoStash true
```

Every push (backend shown; mobile uses `git add apps/mobile docs/mobile.md` and `mobile:`):

```powershell
git add apps/api supabase scripts docs/api.md
git commit -m "api: ..."
git pull --rebase origin main
git push origin main
```

If the rebase stops on a conflict, it is in a file you both touched: fix it, `git add <file>`, `git rebase --continue`, then push.

## Environment variables (API)

| Var | Purpose |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` | Supabase (service role is backend only) |
| `DATABASE_URL` | Postgres session pooler URL (migrate / seed) |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_THINKING` | Google Gemini (Flash-class model) for parsing voice commands; thinking level minimal / low / medium / high |
| `SARVAM_API_KEY` | Speech-to-text / text-to-speech |
| `PAYTM_MID`, `PAYTM_KEY`, `PAYTM_ENV` | Paytm PG (staging) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | WhatsApp Cloud API |
| `SEND_DELAY_SECONDS` | Undo grace period before an approved WhatsApp is sent (default 20) |
| `MOCK_PAYTM`, `MOCK_WHATSAPP`, `MOCK_VOICE`, `MOCK_LLM` | Mock switches |
| `DEMO_DATE` | Optional fixed date for demos |
| `DEMO_MERCHANT_ID` | Demo shop id (written by `npm run seed`) |
| `DEMO_PHONES` | Optional real numbers for scenario customers (1st Sunita Devi, 2nd Mehta ji); also the WhatsApp allowlist |
| `API_BASE_URL` | Public URL of the API (webhooks) |
