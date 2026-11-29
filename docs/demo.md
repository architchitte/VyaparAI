# VyaparAI: 3-minute judge demo

**PraDy talks and drives the laptop/projector. Harshvardhan operates the phone** (screen mirrored next to `/demo/live`).
Every step has a fallback: if something fails, take the fallback straight away. Don't debug on stage.

## T-30 min: prepare

1. `npm run dev:api` (one copy only: the Supabase pooler allows 15 clients).
2. If Paytm runs in staging: `npm run tunnel` in a second window. The URL is written to `apps/api/.env` and picked up
   without a restart. Harshvardhan scans the QR / pastes the URL into the app's `/dev` screen.
3. `npm run demo:prepare` (~10 min with smoke tests; `-- --skip-smoke` ≈ 1 min). It re-seeds the demo morning (same
   merchant id), cancels leftovers, runs `udhaarScan` (3 pending reminders), warms TTS / briefing / restock / loan
   score and prints the checklist.
4. From **every** phone in `DEMO_PHONES`, send "Hi" to the WhatsApp test number (Meta's 24-hour window).
5. Open `/demo/live` on the projector. All five dots in the status bar should be green.
6. Panic switches are ready in a terminal: `npm run mode -- paytm=mock` (also `whatsapp=`, `voice=`, `llm=`, `reset`).
7. Groq free tier = ~8,000 tokens/min per model (~3–4 voice commands/min each, primary + fallback). **Leave ~15 s between voice commands while rehearsing**, or use `npm run mode -- llm=mock`
   for rehearsals and `npm run mode -- reset` before the judges arrive. The rule parser handles every line below.

## The 3 minutes

| # | Time | PraDy says / does | Harshvardhan does | Expected on screen | Fallback |
| --- | --- | --- | --- | --- | --- |
| 1 | 0:00 | "Ramesh ji run a kirana in Mumbai. This is his morning on Paytm." | Home tab | **₹8,450** today, **+12%** vs last week; last payment Priya Nair ₹340, 2 min ago | API down → app's cached screen; restart `npm run dev:api` while talking |
| 2 | 0:15 | "Judge, please pay ₹50 from your phone." Points at the QR on `/demo/live` | Watches Home | Judge scans → pays → `/demo/live` card pops ("✓ Verified by Paytm" in staging, "Received" in mock); Home updates live | Staging link fails (our MID returns 5023 today) → `npm run mode -- paytm=mock`, click **Naya QR**: the mock cashier opens on the judge's phone, "Pay (Success)" |
| 3 | 0:35 | "He doesn't type. He speaks." | Mic: **"Suresh ka 200 udhaar likh do"** → **"Haan, save karo"** | Draft: Suresh Patil +₹200, new balance ₹650 → saved; total udhaar ₹14,250. Undo stays 10 min | STT fails → type the same line into the voice text box (`npm run mode -- voice=mock` if Sarvam is down) |
| 4 | 0:55 | "A customer shows a payment screenshot. Real or fake?" | Mic: **"500 aaya kya?"** | "**Nahi aaya. Saaman mat dena.**" (no ₹500 in the last 10 min) | Type it. Groq slow / quota → the rule parser answers anyway (same reply) |
| 5 | 1:10 | "AI found three old dues. It only proposes; Ramesh decides." | Suggestions tab → **Approve** Sunita Devi (₹1,200, 18 din) | Card "sent"; 20 s undo window, then WhatsApp with a Paytm link arrives on our phone (1st DEMO_PHONE) | WhatsApp fails (token, 24 h window) → show the queued/sent message in Suggestions → History; `npm run mode -- whatsapp=mock` |
| 6 | 1:30 | "Sunita ji pays from that link." | Opens the link on the phone, pays ₹1,200 | Paytm webhook → status API confirms → Khata: Sunita **₹0** live, proposal "done", `/demo/live` shows the payment | Link won't open → mock cashier (`paytm=mock`, approve the reminder again); show the audit log for the undo trail |
| 7 | 1:50 | "Regulars who stopped coming." | Regulars tab → Mehta ji → **Send offer** | "Har 3 din aate the, 12 din se nahi aaye", ~₹1,300/month; offer **₹10, code VYAPAR10** → sent to the 2nd DEMO_PHONE | Same as step 5 |
| 8 | 2:10 | "Makar Sankranti is coming. Last year til and kite thread sold out." | Restock tab | Sankranti 14 Jan, order by **3 Jan**; boosts **learned from last year's Sankranti sales**: til **2.9×**, moongfali 2.3×, kite thread 7.7×. Gupta Traders + Shree Patang Bhandar, quantities in pack sizes → **Propose order** → approve → supplier WhatsApp (3rd DEMO_PHONE) | LLM down → supplier message uses the fixed template (numbers never come from the LLM) |
| 9 | 2:30 | "At night he just listens." | Briefing tab → ▶ | Hindi audio (Sarvam, cached): sales, change, top item, old dues, tomorrow's action | No audio → the app speaks the text on-device (`voice=mock`) |
| 10 | 2:45 | "And this unlocks credit." | Loan tab | Score **87 Excellent**, indicative **₹1,95,000**, "not a loan offer"; what-if tip, e.g. "₹6,750 purana udhaar vasool karein, score +3" (the amount changes after step 6) | Cached for 1 h; just show it |
| — | 3:00 | "AI proposes, the shopkeeper approves, everything can be undone." | — | — | — |

### If the internet fails

- **Laptop + phone on one hotspot**, API on the laptop. With `npm run mode -- paytm=mock whatsapp=mock llm=mock` the
  whole flow works with only Supabase reachable (voice: type the lines if Sarvam is unreachable, `voice=mock`).
- If the API or Supabase is unreachable: switch the app to **demo data** (bundled fixtures, `apps/mobile/src/api/fixtures`).
  Screens keep working, but live parts don't (payments on `/demo/live`, WhatsApp, real voice). Keep a screen recording of a
  full run as the last resort.

### Mobile items to confirm before the demo (Harshvardhan)

- Since P5 every `/dev/*` route needs header `x-admin-token: <DEV_ADMIN_TOKEN>`, otherwise the API answers `401
  ADMIN_TOKEN_REQUIRED`. The app calls `/dev/proposals/test`, `/dev/jobs/:name/run`, `/dev/simulate-visit` and
  `/dev/messages/dispatch` (Suggestions "Test proposal", diagnostics screen). Let the `/dev` screen take the token as a
  typed setting (never an `EXPO_PUBLIC_*` var), or hide those buttons for the demo. PraDy shares the token in person.
- A Soundbox-style voice for `payment:new` (step 2) isn't in the app yet: without it, the projector card is the "wow".

## Q&A prep (short answers)

**Why not a fully autonomous AI?**
Money and customer relationships are at stake, and even good models sometimes get a name or an amount wrong in Hinglish
speech. So the AI only *proposes* (`createProposal`). Nothing spends money or messages a customer until Ramesh taps
Approve, every action is in the audit log, and it can be undone (20 s before a message leaves, 10 min for khata entries).
The safety layer is enforced in code: only the approval path can reach the executors, and a smoke test fails if anything else imports them.
*(KiranaBench: no KiranaBench results are in this repo. Quote its numbers only if you have the real run; the evidence in the
repo is `npm run smoke:voice`, 10 Hinglish/Marathi phrases with the rule parser as the safety net.)*

**Where do customer phone numbers come from?**
From the khata: the shopkeeper already notes them, and an opt-in QR at the counter lets customers add themselves. Messages go
only to opted-in customers. Honest gap: today the demo customers have seeded numbers, and real opt-in capture is a next step.

**Is the Paytm part real?**
Yes, Paytm Payments **staging** APIs: payment-link creation, a checksum-verified webhook, and every webhook confirmed against the
Transaction Status API before we credit anything (idempotent on order id). Our staging MID doesn't have Payment Links enabled
yet (error 5023), so the live demo can switch to a mock cashier that sends the same signed, Paytm-shaped webhook through the same code.

**Data privacy and fairness?**
The loan score uses only the shop's own cash flow (UPI income, steadiness, growth, active days, udhaar risk), never name, gender,
religion, caste, location or phone. Keys stay on the server, logs mask phone numbers, and customer messages are opt-in. It is an
indicative score, not a loan offer.

**Cost per merchant?**
Small. LLM: a Flash-Lite model only for wording and intent, at a few calls per merchant per day (intents mostly hit the rule parser,
identical prompts are cached). Sarvam: about one briefing (~200 chars) plus short replies per day, and fixed replies are cached.
WhatsApp: utility messages only on approval. Roughly a few rupees per merchant per month at scale. Give the exact per-unit
prices from the current price sheets if asked; don't quote from memory.

**How does it scale to millions of Paytm merchants?**
It is stateless Express plus Postgres, and every query is filtered by `merchant_id`. Jobs are per merchant and only propose,
so they can be sharded or queued. Forecasts are plain TypeScript formulas (no GPU, no per-merchant model). The LLM is optional
on every path: rules and templates take over, so a quota outage degrades wording, not features. Inside Paytm it would use the
existing transaction stream instead of webhooks.

**How is the festival boost calculated?**
Daily average = mean of the last 28 days, skipping days inside any festival window (so old spikes don't inflate normal demand).
Boost = learned from the same festival last year: average daily sales in last year's window ÷ the 28 normal days before it,
if the window had at least 3 sale days, otherwise the festival's default multiplier. Need = average × boost × window days;
order = need × (1 + safety buffer) − stock left at the window start − already on order, rounded up to the pack size; order-by
date = window start − supplier lead time. All pure TypeScript in `services/restock/engine.ts` with unit tests; the LLM only
writes the supplier message.
