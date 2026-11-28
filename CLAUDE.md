# VyaparAI — project memory

Read this before every task.

## What it is
- Voice-first AI copilot for small Indian kirana shops on Paytm.
- Paytm Build for India AI Hackathon, Track 1: Merchant Growth AI. Team: **"sudo rm -rf"**.

## Safety layer (core rule, never break it)
- The AI only **proposes** actions. Nothing that spends money or messages a customer runs until the merchant approves.
- Every executed action is written to `audit_log` and can be undone.
- In code: AI / jobs / voice create actions **only** via `createProposal()` in `apps/api/src/services/proposals.ts` (status `pending`). Executors (`services/executors/`) run **only** from `approveProposal` / `undoProposal` in that file. `claimExecutors()` hands the registry out once (proposals.ts claims it), and `npm run smoke` fails if anything else imports executors. Never call an executor from a route, job or AI code.
- Executors are stubs until Tasks 5/6; later tasks replace only their `execute()` / `undo()` bodies. Undo window: 10 min (proposals and khata entries).

## Features
1. Voice khata (udhaar ledger)
2. "Paisa aaya kya?" payment check
3. Udhaar reminders with Paytm payment links
4. Regulars Radar (lapsed regular customers → win-back offer)
5. Festival-aware restock
6. Evening voice briefing
7. Loan readiness score

## Language
- UI: Hindi (Devanagari) with small English labels.
- Voice input/output: Hindi, Hinglish, Marathi.

## Stack
- `apps/mobile`: React Native + Expo (TypeScript, expo-router, expo-av for audio). Routes live in `apps/mobile/src/app/`. UI is based on the Stitch HTML exports in `/design`. Read `apps/mobile/AGENTS.md` before touching Expo APIs (check the SDK's versioned docs).
- `apps/api`: Node.js + Express + TypeScript (tsx for dev). Supabase via `@supabase/supabase-js` with the **service_role key, backend only, never in the app**. Folders: `src/routes`, `src/services`, `src/lib`, `src/jobs`. Env is validated with zod in `src/lib/env.ts`; Supabase client in `src/lib/supabase.ts`.
- Database: Supabase Postgres. Schema snapshot in `supabase/schema.sql` (reconstructed from the live DB; the original `/vyaparai_schema.sql` was never in the repo). Has functions `lapsed_regulars`, `find_recent_payment` and view `customer_balances`. **Never drop tables**: schema changes go in idempotent `supabase/migrations/NNN_*.sql`, run with `npm run migrate`. Scripts use `DATABASE_URL` (session pooler) through `apps/api/src/lib/db.ts`.
- External APIs, each with a MOCK mode controlled by env flags:
  - LLM: **Google Gemini**, a Flash-class model whose ID comes from `GEMINI_MODEL` (never hardcode a model name), via `@google/genai` (`MOCK_LLM`). Wrapped in `apps/api/src/lib/llm.ts`: `generateText(prompt, systemInstruction?)` and `generateJson<T>(prompt, zodSchema, systemInstruction?)` (structured output + zod validation, 15 s timeout, one retry). **All other code must call these helpers, never the SDK directly.**
  - Sarvam AI: speech-to-text + text-to-speech (`MOCK_VOICE`)
  - Paytm Payment Gateway STAGING: payment links, webhook, Transaction Status API (`MOCK_PAYTM`)
  - WhatsApp Cloud API (`MOCK_WHATSAPP`)
- Forecasting is TypeScript only (moving average × festival boost). No Python.

## Coding rules
- TypeScript strict, small files, clear names.
- No secrets in code. All env vars go in `.env` (gitignored); `.env.example` is committed.
- Mobile only gets `EXPO_PUBLIC_*` vars; never put backend keys there.
- Amounts in ₹ as numeric. Times in Asia/Kolkata. `DEMO_DATE` (YYYY-MM-DD) can fix "today" for the demo.

## Demo data (`npm run seed -- --reset`, see scripts/seed/config.ts)
- One demo merchant: **Sharma Kirana Store**, owner **Ramesh Sharma**, Mumbai. Its id is `DEMO_MERCHANT_ID` in apps/api/.env (stays the same across resets). Suppliers: Gupta Traders (groceries, 2 days), Shree Patang Bhandar (kites/thread, 1 day).
- 400 days of history ending *now* (IST); deterministic seed "vyaparai". Customers never use the names Ramesh / Sharma / Gupta.
- Today: sales exactly **₹8,450**, **+12%** vs the same weekday last week up to the same time. Last 4 payments: Priya Nair ₹340 (2 min ago), Amit Verma ₹685 (9), Neha Kulkarni ₹190 (18), Vikram Singh ₹120 (32); none have udhaar.
- Udhaar total **₹14,050** (₹14,250 after the demo voice entry "Suresh ka 200 udhaar"): Mohanlal Yadav ₹3,450 (oldest credit 16 d), Deepak Tiwari ₹2,100 (21 d), Sunita Devi ₹1,200 (18 d), Kavita Joshi ₹890 (5 d), Suresh Patil ₹450 (9 d), plus newer dues (1–4 d, so the 5 above sort first by oldest: Deepak, Sunita, Mohanlal, Suresh, Kavita) Manoj Chauhan ₹1,350, Pooja Mishra ₹1,280, Rekha Pillai ₹1,240, Sanjay Kadam ₹1,150, Imran Qureshi ₹940. Recovered this month **₹6,800** (Nitin Bhosale, Geeta Rawat, Harish Menon, Swati Jadhav, Kiran Salunkhe).
- Regulars Radar (lapsed): **Mehta ji** (every 3 days, last 12 days ago, ~₹1,400/month), Anjali Deshmukh, Rohit Pawar, Farhan Shaikh, Lakshmi Iyer. Never contacted.
- Stock: til 3 kg, gud 5 kg, moongfali 2 kg, kite thread 4 rolls (low before Makar Sankranti 2027-01-14). Dead stock: Oats (500g) 18, Olive Oil (1L) 9, no sales in 35 days.
- AI history: 20 proposals in the last 30 days (18 approved incl. 4 won_back, 2 rejected), each with audit_log rows. The seed creates **no pending proposals**; features generate those.
- `DEMO_PHONES` (optional) replaces the fake numbers of the first opted-in scenario customers (Mehta ji, Deepak Tiwari, Sunita Devi, ...).

## API (full request/response examples in docs/api.md)
- Layout: `routes/` thin (zod-validate, call a service, `ok(res, data)`), `services/` logic, `lib/` (db, supabase, env, time, audit, errors, http, merchant, logger, llm).
- Response shape: `{ data }` or `{ error: { code, message } }` (central handler in lib/errors.ts; throw `AppError`). Every request is logged.
- Merchant: header `x-merchant-id`, else `DEMO_MERCHANT_ID` (lib/merchant.ts). **Every query filters by merchant_id.**
- Time: use lib/time.ts (`startOfToday`, `startOfMonth`, `daysAgo`, `formatAgo`), IST boundaries only.
- Writes: every write calls `logAudit(...)` inside the same transaction.
- DB: `getDb()` (postgres.js, numeric → number). SQL helpers: `find_recent_payment`, `lapsed_regulars`, `customer_balances`, `khata_balances(merchant)` (FIFO ageing, migration 003).
- Endpoints: `GET /health` · `GET /llm/test` · `GET /home/summary` · `GET /transactions` · `GET /payments/check` (TODO hook `verifyWithPaytm()` for Task 5) · `GET /khata` · `GET /khata/:customerId` · `POST /khata/entries` · `POST /khata/entries/:id/undo` · `GET /customers/search` · `POST /customers` · `GET /proposals` · `GET /proposals/:id` · `POST /proposals/:id/approve|reject|undo` · `GET /audit` · `GET /stock` · dev only: `POST /dev/proposals/test`.

## Commands
- `npm run dev:api`: API on http://localhost:4000 (`GET /health`, `GET /llm/test`)
- `npm run dev:mobile`: Expo dev server
- `npm run migrate`: run supabase/migrations (idempotent)
- `npm run seed` / `npm run seed -- --reset`: demo data (reset = demo morning)
- `npm run smoke`: end-to-end checks against the running API (run on freshly seeded data)
- `npm run typecheck`: api + scripts + mobile

The original setup brief is kept in `docs/setup-brief.md`.
