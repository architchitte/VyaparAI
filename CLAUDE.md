# VyaparAI — project memory

Read this before every task.

## What it is
- Voice-first AI copilot for small Indian kirana shops on Paytm.
- Paytm Build for India AI Hackathon, Track 1: Merchant Growth AI. Team: **"sudo rm -rf"**.

## Team & ownership (two developers on `main` at the same time)
- **Harshvardhan (backend):** `apps/api/` (except `apps/api/src/modules/calling/`), `supabase/`, `scripts/`, `docs/api.md`, root `CLAUDE.md`, `.gitignore`, root `package.json`, `.env.example` files.
- **PraDy:** `apps/api/src/modules/calling/`, `design/` (read-only for others), `apps/mobile/` (incl. `apps/mobile/CLAUDE.md` and its own `package-lock.json`), `docs/mobile.md`.
- Nobody edits the other person's files. Commit only your own folders (never `git add .`). Pull with rebase before every push. Commit prefixes `api:` / `mobile:`.
- No npm workspaces and **no root lockfile** (`.npmrc` has `package-lock=false`; the root has no dependencies). apps/api and apps/mobile each have their own package.json + package-lock.json; install packages inside the app (`npm --prefix apps/api install <pkg>`).
- **`docs/api.md` is the contract** with mobile: change a shape there first, in the same commit as the code. Zod response schemas for the new feature endpoints are in `apps/api/src/contracts/`; `npm run smoke` validates them.

## Safety layer (core rule, never break it)
- The AI only **proposes** actions. Nothing that spends money or messages a customer runs until the merchant approves.
- Every executed action is written to `audit_log` and can be undone.
- In code: AI / jobs / voice create actions **only** via `createProposal()` in `apps/api/src/services/proposals.ts` (status `pending`). Executors (`services/executors/`) run **only** from `approveProposal` / `undoProposal` in that file. `claimExecutors()` hands the registry out once (proposals.ts claims it), and `npm run smoke` fails if anything else imports executors. Never call an executor from a route, job or AI code.
- Executors: `udhaar_reminder` and `winback_offer` (P2) and `restock_order` (P3: supplier WhatsApp queued + `stock.on_order_qty += qty`; undo cancels + reverts) are real; `loan_nudge` is still a stub (a later task replaces only its `execute()` / `undo()` bodies). `undo(proposal, db)` runs inside the undo transaction. Undo window: 10 min (proposals and khata entries).
- Messaging executors **never send directly**: they queue a `messages` row (`queued`, `send_at = now + SEND_DELAY_SECONDS`, default 20 s, the undo grace period). `services/messageQueue.ts` (dispatcher every 5 s + sweep at startup) sends due rows via `lib/whatsapp.ts`; undo before then → `cancelled`, nothing sent (undo after → "Message pehle hi chala gaya").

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
  - LLM: **Groq** (OpenAI-compatible chat completions, plain fetch, no SDK), model ID from `GROQ_MODEL` (never hardcode a model name; default in .env `openai/gpt-oss-20b`, fallback `GROQ_FALLBACK_MODEL` `openai/gpt-oss-120b`), key `GROQ_API_KEY` (`MOCK_LLM`). **No Gemini anywhere.** Groq has no embeddings API, so shop-assistant RAG embeddings are off (`lib/embeddings.ts` returns null) and retrieval is keyword search with Devanagari → Latin transliteration; the `rag_documents.embedding` column is kept for a future provider. Wrapped in `apps/api/src/lib/llm.ts`: `generateText(prompt, systemInstruction?)` and `generateJson<T>(prompt, zodSchema, systemInstruction?, { thinking?, timeoutMs? })` (structured output via `response_format: json_schema` + zod validation, default 15 s timeout, one retry; errors are `LlmError` with `kind`). Reasoning effort for voice parsing from `LLM_THINKING` (default low; gpt-oss only). **All other code must call these helpers, never the Groq API directly.**
  - Sarvam AI (`apps/api/src/lib/sarvam.ts`, plain fetch): STT `saaras:v4` mode `codemix` (≤30 s; normalise the upload type first: Sarvam rejects `audio/m4a` but accepts the same bytes as `audio/x-m4a`; unlisted formats or a 400 → ffmpeg-static to 16 kHz mono WAV via `lib/audio.ts`), TTS `bulbul:v3` speaker `ritu`, MP3, `enable_preprocessing`, in-memory cache by (text, language) pre-warmed with fixed Hindi replies at startup; timeouts STT 6 s / TTS 5 s (`MOCK_VOICE`: STT returns the client's `text`, TTS returns no audio).
  - **Groq free tier: ~30 requests/min and ~1,000/day per model, but only ~8,000 tokens/min per model** (one voice intent ≈ 2,000 tokens, so ~3–4 commands/min per model). When it is out, slow or failing, the voice agent's rule parser answers (see Voice agent).
  - LLM resilience (P5, `lib/llm.ts` + `lib/llmGuard.ts`): on 429 / timeout / model or API error, one retry on `GROQ_FALLBACK_MODEL`, then the caller's rules/template. Local guard `LLM_MAX_PER_MINUTE` (default 25) per model, cooldown after a 429 or when Groq's `x-ratelimit-remaining-tokens` drops below 2,500, identical prompts cached 10 min. Logs `[llm] primary|fallback <model> ok|failed` with tokens used / left.
  - Paytm Payments STAGING (`apps/api/src/lib/paytm/`, see **Payments** below; `MOCK_PAYTM`)
  - WhatsApp Cloud API (`lib/whatsapp.ts`, Graph v27.0 text messages, `sendText` never throws; `MOCK_WHATSAPP`). **Allowlist: real messages only to `DEMO_PHONES`**, every other number is mock-sent (`note: "not allowlisted"`). Meta 131047 (24-hour window) → "Customer ne 24 ghante mein message nahi kiya — pehle 'Hi' bhejna hoga".
  - Customer messages (`services/messages.ts`): Groq `generateText` writes a template (≤ 300 chars, respectful "ji", no pressure) in the customer's language (Hinglish Roman default, Marathi for `mr`); the model only uses placeholders `{{amount}} {{link}} {{offer}} {{code}} {{days}}`, code fills them; invalid template / LLM error / `MOCK_LLM` → fixed template. After a rate-limit error Groq is skipped for 60 s.
- Forecasting is TypeScript only (moving average × festival boost). No Python.

## Dev machine: Windows
- The team develops on **Windows (PowerShell 5.1)**. Everything must run there as well as on macOS/Linux.
- npm scripts: no bash-only syntax (`&&` chains, `rm -rf`, `export X=`, `$VAR`, `cp`). Use `cross-env` for env vars, `run-s` (npm-run-all2) for sequences, and small Node scripts (`scripts/*.mjs`) for anything else.
- File paths: `path.join(__dirname, "..", "x")` segments, never hand-built `"a/b"` strings. Use `os.tmpdir()` for temp files.
- Child processes: `execFile` / `spawn` with an args array (paths contain spaces, e.g. "New folder"); `shell: true` only for fixed commands such as `npm` (npm.cmd on Windows). ffmpeg comes from `ffmpeg-static` (ffmpeg.exe on Windows) via `ffmpegBinary()` in apps/api/src/lib/audio.ts.
- Docs: show PowerShell commands (`Copy-Item`, `curl.exe`; plain `curl` is `Invoke-WebRequest` in PS 5.1). Don't pass inline JS through `node -e` in PowerShell (it strips quotes): put it in a file.
- Text files the scripts edit (`.env`) may have CRLF line endings: keep them.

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
- Stock: til 3 kg, gud 5 kg, moongfali 2 kg, kite thread 4 rolls (low before Makar Sankranti 2027-01-14). Staples cover > lead time + 7 days except Sunflower Oil (24, regular low stock). Milk, bread, eggs have **no supplier** (daily vendor, never restocked here). Dead stock: Oats (500g) 18, Olive Oil (1L) 9, no sales in 35+ days. `merchants.cash_available` ₹12,000 (migration 006).
- AI history: 20 proposals in the last 30 days (18 approved incl. 4 won_back, 2 rejected), each with audit_log rows. The seed creates **no pending proposals**; features generate those. The old reminders to Deepak / Sunita / Mohanlal are 8–10 days old, so today's `udhaarScan` proposes exactly those three (Suresh 9 d and Kavita 5 d are not overdue > 15 d).
- **Test phone override (migration 011, ON for the demo shop):** a DB trigger forces every `customers.phone` / `suppliers.phone` of a shop listed in `test_phone_overrides` to that one tester number, on every insert/update, so seeds and smoke tests can't bring back fake numbers and every WhatsApp goes to the tester. Off: `delete from test_phone_overrides where merchant_id = '<uuid>'`. The number must also be in `DEMO_PHONES` to get real (not mock-sent) messages.
- `DEMO_PHONES` (optional) replaces fake numbers: **1st → Sunita Devi, 2nd → Mehta ji, 3rd → supplier Gupta Traders** (restock orders), then Deepak Tiwari, Mohanlal Yadav, ... (`DEMO_PHONE_ORDER` in scripts/seed.ts). It is also the WhatsApp allowlist.

## API (full request/response examples in docs/api.md)
- Layout: `routes/` thin (zod-validate, call a service, `ok(res, data)`), `services/` logic, `lib/` (db, supabase, env, time, audit, errors, http, merchant, logger, llm).
- Response shape: `{ data }` or `{ error: { code, message } }` (central handler in lib/errors.ts; throw `AppError`). Every request is logged.
- Merchant: header `x-merchant-id`, else `DEMO_MERCHANT_ID` (lib/merchant.ts). **Every query filters by merchant_id.**
- Time: use lib/time.ts (`startOfToday`, `startOfMonth`, `daysAgo`, `formatAgo`), IST boundaries only.
- Writes: every write calls `logAudit(...)` inside the same transaction.
- DB: `getDb()` (postgres.js, numeric → number, pool of 5 warmed at startup by `keepDbWarm()`). **Supabase session pooler allows only 15 clients in total**: never leave extra API copies running (index.ts exits if the port is taken). SQL helpers: `find_recent_payment`, `lapsed_regulars`, `customer_balances`, `khata_balances(merchant)` (FIFO ageing, migration 003).
- Real since P2: `GET /regulars`, `POST /regulars/propose` (services/regulars.ts), `POST /khata/:customerId/remind`, `POST /khata/remind-all` (services/reminders.ts: createProposal(createdBy "merchant") → approveProposal, the tap is the approval). `onTransactionCreated()` (services/regulars.ts) must be called after every SUCCESS transaction insert (webhook, dev simulate-visit): sent win-back (30 d) → `won_back`.
- Restock (P3, `services/restock/`): **all quantities come from the pure formulas in `engine.ts`** (unit tests: `npm test`); the LLM only words the supplier message (`supplierMessage.ts`, placeholders `{{items}} {{date}}`). Daily avg = last 28 days without festival-window days; boost learned from last year's same festival (≥ 3 sale days) else `festival_boosts.multiplier`; order estimates use `last_cost ?? cost_price`. `GET /restock`, `POST /restock/propose` (qty multiple of packSize, ONE pending `restock_order` per supplier: an existing pending one is updated), `POST /restock/:proposalId/received` (accepts optional actual `{ items: [{ itemId, qty?, unitCost?, newSellPrice? }] }`, delegates to `receiveStockInTx` for weighted avg cost + `stock_purchases` + `price_history`, on order −= qty, `done`, socket `stock:updated` + `inventory:updated`). Voice `restock_query` answers with the top items + order-by date.
- Purchase Pricing (`services/pricing.ts` + `services/inventory.ts`, migration 013): `weightedAvgCost`, `costChangePct`, `marginPct`, `suggestSellPrice` (rounded to `price_round_to`, never > `mrp`), flags (`bigJump` >25%, `marginDrop` >3 pts, `priceDown`). Historical `item_sales.unit_price` stays immutable. Voice `stock_receive` creates a draft via `/inventory/receive/preview`, executes `receiveStock`, and supports 10-min undo (`POST /inventory/receive/:purchaseId/undo`).
- Jobs (`services/jobs/`, node-cron, Asia/Kolkata, all merchants): `restockScan` 09:00, `udhaarScan` 10:00, `regularsScan` 18:00 (they only call createProposal), `briefing` 21:00 (rebuilds the briefing + audio, emits `briefing:ready`, proposes nothing). Dev: `POST /dev/jobs/:name/run`, `POST /dev/simulate-visit`, `POST /dev/messages/dispatch`.
- Briefing (P4, `services/briefing/`): **facts only from existing services** (`getHomeSummary`, `getKhataOverview` isOld = daysOverdue > 15 → "Purana udhaar / Old dues", never total due, `listProposals`, `loadRestock`), top item = highest revenue in `item_sales` today (else 7 days). tomorrowAction: restock line orderBy ≤ 3 days → top pending proposal → oldest overdue customer. Groq writes ≤ 4 Hindi sentences with `{{sales}} {{change}} {{topItem}} {{udhaar}} {{action}}` (rejected if it has a digit, a weekday/month, a bad placeholder, > 4 sentences) → fixed template fallback. Cached in `briefings` (unique merchant + date, `facts` jsonb, migration 007): `?refresh=true` or > 30 min old during 07:00–22:00 → rebuilt. Audio: Sarvam TTS once per text (2,500-char limit per request, our text is ~200) → private Storage bucket `briefings` (auto-created), fallback `apps/api/.cache/` (gitignored); MOCK_VOICE → `audioBase64: null`. Voice `briefing` intent = first 2 sentences of the cached briefing.
- Loan score (P4, `services/loanScore/`): pure `features.ts` (from SUCCESS transactions per IST day + khata overdue) + `scorecard.ts` (config `SCORECARD`: income 25, steadiness 25, growth 15, active days 20, udhaar risk 15; score = sum of band points; ≥75 Excellent, 60–74 Good, 45–59 Fair, else Weak) + `whatIf` (improve the weakest factor, **re-run the scorecard**, tip shows the real gain). eligibleAmount = avg × score% × 0.8, floor ₹5,000, cap ₹5,00,000, "Indicative estimate, not a loan offer." Saved to `loan_scores` (features + points + what-if), cached 1 h (`?refresh=true`). Unit tests in `scorecard.test.ts`.
- **Fairness (responsible AI):** the loan score uses only the shop's own cash-flow data (payments, khata dues). Never name, gender, religion, caste, location, phone or any personal attribute.
- Demo hardening (P5): `/dev/*` needs header `x-admin-token = DEV_ADMIN_TOKEN` (lib/devAccess.ts) and is off in production unless `DEMO_MODE=true`. Panic switches `GET|POST /dev/mode` override `env.MOCK_*` in memory (lib/runtimeFlags.ts); every module must read `env.MOCK_*` at call time (never cache it at startup) so they work. `GET /health/full` = live check per service (services/healthFull.ts, cached 30 s), shown on `/demo/live`. `API_BASE_URL` + `DEV_ADMIN_TOKEN` hot-reload from apps/api/.env (lib/envReload.ts). Console output goes through `lib/redact.ts` (secrets → [redacted], phones → 98xxxxxx10).
- Endpoints (see docs/api.md): `GET /health` · `GET /health/full` · `GET /llm/test` · `GET /home/summary` · `GET /transactions` · `GET /payments/check` (TODO hook `verifyWithPaytm()` for Task 5) · `GET /khata` · `GET /khata/:customerId` · `POST /khata/entries` · `POST /khata/entries/:id/undo` · `GET /customers/search` · `POST /customers` · `GET /proposals` · `GET /proposals/:id` · `POST /proposals/:id/approve|reject|undo` · `GET /audit` · `GET /stock` · `GET /inventory` · `POST /inventory/receive/preview` · `POST /inventory/receive` · `POST /inventory/receive/:purchaseId/undo` · `PATCH /inventory/items/:id/sell-price` · `GET /inventory/items/:id/price-history` · `POST /voice/command` · `POST /voice/tts` · `POST /payments/links` · `POST /payments/demo-link` · `POST /paytm/webhook/link` · `GET /demo/live` · `GET /restock` · `POST /restock/propose` · `POST /restock/:proposalId/received` · `GET /briefing/today[?refresh=true]` · `GET /briefing/today/audio` · `GET /loan-score[?refresh=true]` · mock only: `GET /mock-paytm/pay/:linkId`, `POST /mock-paytm/pay/:linkId/complete` · dev only (x-admin-token): `GET|POST /dev/mode`, `POST /dev/proposals/test`, `POST /dev/jobs/:name/run`, `POST /dev/simulate-visit`, `POST /dev/messages/dispatch`.

## Payments (Paytm) — apps/api/src/lib/paytm/, services/paymentLinks.ts, services/paytmWebhook.ts
- `lib/paytm/index.ts` picks `real.ts` (MOCK_PAYTM=false) or `mock.ts` (true); same signatures: `createPaymentLink`, `getTransactionStatus`, `verifyChecksum`. Merchant key server-side only.
- Hosts (docs read in Task 5, keyed by PAYTM_ENV in `config.ts`): staging links `https://securestage.paytmpayments.com` (/link/create), staging status `https://securegw-stage.paytmpayments.in` (/v3/order/status) — two different hosts. Production hosts were not in the docs: set PAYTM_LINK_HOST / PAYTM_STATUS_HOST.
- Checksum = official `paytmchecksum` (generateSignature → Promise, verifySignature → sync bool, mutates its input; JSON APIs sign the exact body string sent). Key must be 16 bytes: **quote PAYTM_KEY in .env** (it can contain `#`).
- Staging quirks seen: linkName must be letters/digits only (a space → 5007); unknown order on the status API → TXN_FAILURE 501 "System Error"; our staging MID returns 5023 "Merchant Id is invalid" on /link/create (Payment Links not enabled on it yet).
- Webhook `POST /paytm/webhook/link` (form or JSON): verify CHECKSUMHASH → find link (MERC_UNQ_REF / LINKNOTES) → **always** confirm with the status API → idempotent on transactions.paytm_order_id → SUCCESS: txn (source payment_link, raw) + link paid + udhaar → auto khata payment + proposal done/won_back (payment_links.proposal_id, migration 004) → Socket.IO events. FAILED: txn with status FAILED only.
- Mock: links open `/mock-paytm/pay/:linkId` (test cashier, LAN-reachable); "Pay (Success)"/"Fail" plays Paytm and POSTs a signed, Paytm-shaped webhook to our own endpoint. Mock store is in memory.
- Real-time: Socket.IO on the API port, room `merchant:<id>`; events payment:new, payment:failed, payment:pending, khata:updated, proposal:updated, stock:updated, briefing:ready (`lib/realtime.ts`, `emitToMerchant`). Not Supabase Realtime (no login → RLS).
- "Paisa aaya kya?" = received (verified or not) / pending / failed / not_received, with matching voice replies.
- Staging needs a public URL for the webhook: `cloudflared tunnel --url http://localhost:4000` → API_BASE_URL. Projector: `/demo/live`.

## Voice agent (apps/api/src/services/agent/)
- `POST /voice/command` (multipart `audio` or JSON `{ text }`) → STT → `intent.ts` → `handle.ts` → `replies.ts` → TTS. `POST /voice/tts`. Timings logged per request; target < 4 s (measured avg 2.0 s, max 2.9 s). Speech over 90 chars is not synthesised (`ttsSkipped`).
- `intent.ts`: Groq `generateJson` with few-shots, raced against `fallback.ts` (rules for all 9 example phrases, Latin + Devanagari, Hindi/Marathi number words in `numbers.ts`). Rules recognised the phrase → Groq gets ≤ 2.5 s; else ≤ 6 s. Groq gaps are filled from the rules when both agree. Never invent an amount (kept only if the text contains a number).
- `handle.ts` is **read-only**: khata entries come back as a draft (`result.save` = the POST /khata/entries body); the app saves only after "Haan, save karo".
- Every reply comes from `replies.ts` templates (hi Hinglish / mr / en): `text` for screen ("₹2,100"), `speech` for TTS (Devanagari, "2100 रुपये").
- Names: STT gives Devanagari; `services/names.ts` transliterates and compares phonetic Latin keys ("सुरेश" = "Suresh").

## Commands
- `npm install` at the root installs everything (postinstall → scripts/install-apps.mjs runs `npm install` in apps/api and apps/mobile)
- `npm run dev:api`: API on http://localhost:4000 (`GET /health`, `GET /llm/test`); `npm run dev:api:mock` with all MOCK_* flags on
- `npm run dev:mobile`: Expo dev server
- `npm run migrate`: run supabase/migrations (idempotent)
- `npm run seed` / `npm run seed -- --reset`: demo data (reset = demo morning)
- `npm run smoke`: end-to-end checks against the running API (run on freshly seeded data)
- `npm run smoke:payments [-- --keep]`: Paytm pipeline in MOCK mode (link → cashier → webhook → DB → socket, duplicate + tampered webhooks, udhaar auto-khata, proposal won_back); cleans up its rows
- `npm run smoke:pricing`: purchase price change & stock receive end to end (preview, receive, avg cost, margin, MRP cap, bigJump flag, sell-price update, history, undo, voice `stock_receive` + undo)
- `npm run smoke:p2`: reminders + Regulars Radar + WhatsApp queue end to end (needs `npm run dev:api:mock` on freshly seeded data; changes demo data, re-seed after). Prints a pass/fail table.
- `npm run smoke:voice [-- --pace=13]`: voice agent checks (10 phrases, TTS→STT audio loop, payment check); `--pace` keeps Groq under its per-minute token limit
- `npm run smoke:p3`: festival restock end to end (needs `npm run dev:api:mock` on freshly seeded data; changes demo data, re-seed after). Prints a pass/fail table.
- `npm run smoke:p4`: briefing + loan score end to end (works with `dev:api:mock` or live `dev:api`; live also checks Sarvam audio + Storage). Writes only briefings / loan_scores rows. Prints a pass/fail table.
- `npm run smoke:all [-- --live-llm]`: every suite against the running API with one pass/fail table; switches to test mode via `/dev/mode` (mock Paytm/WhatsApp/Groq) and restores it; re-seeds after smoke / p2 / p3 (same merchant id)
- `npm run demo:prepare [-- --skip-smoke]`: env + Supabase + migrations check → smoke:all → cleanup → warm caches (TTS, briefing + audio, restock, loan score, regulars) → demo checklist. Script in docs/demo.md.
- `npm run tunnel`: cloudflared quick tunnel → API_BASE_URL in apps/api/.env (hot-reloaded) + QR. `npm run mode -- paytm=mock`: panic switch from the terminal.
- `npm test`: restock engine + loan scorecard + purchase pricing unit tests (node:test via tsx)
- `npm run typecheck`: api + scripts + mobile (scripts/run-seq.mjs)

The original setup brief is kept in `docs/setup-brief.md`.
