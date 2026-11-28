# VyaparAI API

Base URL: `http://localhost:4000` (on a phone: the LAN URL the API prints at startup, e.g. `http://192.168.1.10:4000`).
The server listens on `0.0.0.0` with CORS open to any origin (dev). Through a tunnel: the `https://….trycloudflare.com` URL works for REST and Socket.IO.

**This file is the contract between backend (apps/api) and mobile (apps/mobile).** Shapes change here first, in the same commit as the code. Endpoints still marked **STUB** (briefing, loan score) already answer in their final shape with fixture data and `meta: { stub: true }`; when the real logic lands only the data changes. Their zod schemas live in `apps/api/src/contracts/` and `npm run smoke` validates every one.

## Contents

- [Conventions](#conventions)
- [Health](#health): `GET /health` · `GET /llm/test`
- [Home](#home): `GET /home/summary`
- [Payments](#payments): `GET /transactions` · `GET /payments/check` · `POST /payments/links` · `POST /payments/demo-link` · `POST /paytm/webhook/link` · mock cashier · `GET /demo/live`
- [Real-time (Socket.IO)](#real-time-socketio): connection, room, events
- [Khata (udhaar)](#khata-udhaar): `GET /khata` · `GET /khata/:customerId` · `POST /khata/entries` · `POST /khata/entries/:id/undo`
- [Udhaar reminders](#udhaar-reminders): `POST /khata/:customerId/remind` · `POST /khata/remind-all`
- [WhatsApp messages](#whatsapp-messages): send queue, undo grace period (`SEND_DELAY_SECONDS`), allowlist
- [Customers](#customers): `GET /customers/search` · `POST /customers`
- [Proposals (safety layer)](#proposals-safety-layer): `GET /proposals` · `GET /proposals/:id` · approve / reject / undo
- [Regulars Radar](#regulars-radar): `GET /regulars` · `POST /regulars/propose`
- [Festival restock](#festival-restock): `GET /restock` · `POST /restock/propose` · `POST /restock/:proposalId/received`
- [Evening briefing](#evening-briefing-stub) **STUB**: `GET /briefing/today` · `GET /briefing/today/audio`
- [Loan readiness](#loan-readiness-stub) **STUB**: `GET /loan-score`
- [Detection jobs + dev tools](#detection-jobs--dev-tools): `POST /dev/jobs/:name/run` · `POST /dev/simulate-visit` · `POST /dev/messages/dispatch` · `POST /dev/proposals/test`
- [Audit](#audit): `GET /audit`
- [Stock](#stock): `GET /stock`
- [Voice agent](#voice-agent): `POST /voice/command` · `POST /voice/tts`

## Conventions

| | |
| --- | --- |
| Success | `{ "data": ... }`; stub endpoints add `"meta": { "stub": true }` (ignore it or show a "demo data" hint) |
| Failure | `{ "error": { "code": "SOME_CODE", "message": "Readable text", "details"?: ... } }` |
| Merchant | Header `x-merchant-id: <uuid>`. If missing, `DEMO_MERCHANT_ID` is used. Every query is scoped to this merchant. |
| Money | ₹ as JSON numbers (`340`, `14050`) |
| Time | ISO 8601 UTC strings (`"2026-11-28T09:45:49.535Z"`). "Today" / "this month" use **Asia/Kolkata** boundaries. Many rows also carry `minutesAgo` and `ago` ("2 min ago", "3 hr ago", "yesterday", "5 days ago"). |
| Validation | Every body / query is checked with zod → `400 VALIDATION_ERROR` |

Common error codes: `VALIDATION_ERROR` 400, `INVALID_CHECKSUM` 400 (webhook), `PAYTM_ERROR` 502, `INVALID_JSON` 400, `INVALID_ID` 400, `INVALID_MERCHANT_ID` 400,
`MERCHANT_REQUIRED` 400, `MERCHANT_NOT_FOUND` 404, `NOT_FOUND` 404, `ROUTE_NOT_FOUND` 404, `INTERNAL_ERROR` 500.

---

## Health

### `GET /health` (no merchant needed)

`200` when the database answers, `503` otherwise. `config.whatsapp` is `mock` · `live` · `unconfigured`; `whatsapp.allowlisted` = how many `DEMO_PHONES` numbers get real messages.

```json
{ "data": {
  "status": "ok",
  "service": "vyaparai-api",
  "time": "28/11/2026, 3:15:49 pm",
  "timezone": "Asia/Kolkata",
  "database": { "ok": true, "latencyMs": 92 },
  "mocks": { "MOCK_LLM": false, "MOCK_VOICE": false, "MOCK_PAYTM": true, "MOCK_WHATSAPP": true },
  "mocksOn": ["MOCK_PAYTM", "MOCK_WHATSAPP"],
  "demoMerchantId": "aa396511-2040-41b3-9b74-a4600f27856e",
  "config": { "supabase": true, "llm": "live", "voice": "live", "paytm": "mock", "whatsapp": "mock" },
  "whatsapp": { "sendDelaySeconds": 20, "allowlisted": 2 }
} }
```

### `GET /llm/test` (no merchant needed)

Asks Gemini to say "Namaste" in Hindi. `502 LLM_ERROR` on quota / key / timeout problems.

```json
{ "data": { "mock": false, "model": "gemini-3.5-flash", "reply": "नमस्ते", "ms": 2068 } }
```

---

## Home

### `GET /home/summary`

`changeVsSameWeekdayLastWeek` compares today so far with the same weekday last week **up to the same time of day** (`null` if last week had no sales). `sparkline.today` is per IST hour from 07:00 to the current hour.

```json
{ "data": {
  "merchant": { "id": "aa396511-…", "shopName": "Sharma Kirana Store", "ownerName": "Ramesh Sharma" },
  "todaySales": 8450,
  "todayPaymentsCount": 40,
  "changeVsSameWeekdayLastWeek": 12,
  "sameWeekdayLastWeekSales": 7545,
  "sparkline": {
    "today": [ { "hour": 7, "amount": 1582 }, { "hour": 8, "amount": 1025 }, "…" ],
    "last7Days": [ { "date": "2026-11-22", "amount": 11640 }, "…", { "date": "2026-11-28", "amount": 8450 } ]
  },
  "latestPayments": [
    { "id": "34d3…", "name": "Priya Nair", "isWalkIn": false, "amount": 340, "minutesAgo": 2, "ago": "2 min ago" },
    { "id": "b842…", "name": "Amit Verma", "isWalkIn": false, "amount": 685, "minutesAgo": 9, "ago": "9 min ago" },
    { "id": "f4ad…", "name": "Neha Kulkarni", "isWalkIn": false, "amount": 190, "minutesAgo": 18, "ago": "18 min ago" }
  ],
  "pendingSuggestions": 0
} }
```

Payments without a known customer have `"name": "Walk-in", "isWalkIn": true`.

---

## Payments

### `GET /transactions?limit=20&before=<ISO time>`

Successful payments, newest first. `limit` 1–100 (default 20). For the next page pass `before = nextBefore`.

```json
{ "data": {
  "transactions": [
    { "id": "34d3…", "customerId": "c1…", "name": "Priya Nair", "isWalkIn": false, "amount": 340,
      "paidAt": "2026-11-28T09:30:10.000Z", "minutesAgo": 2, "ago": "2 min ago",
      "paymentMode": "UPI", "source": "seed", "status": "SUCCESS" }
  ],
  "nextBefore": "2026-11-28T07:12:44.000Z"
} }
```

### `GET /payments/check?amount=50&minutes=10`

"Paisa aaya kya?" Uses SQL `find_recent_payment` (all statuses), then `verifyWithPaytm()`: every match that has a
Paytm order id is confirmed with the Transaction Status API (the mock store when `MOCK_PAYTM=true`).
`amount` > 0 (required), `minutes` 1–180 (default 10). `recent` is always the last 4 successful payments.

```json
{ "data": {
  "status": "received",
  "verified": true,
  "amount": 50,
  "minutes": 10,
  "matches": [ { "id": "…", "name": "Smoke Tester", "amount": 50, "minutesAgo": 0, "ago": "just now", "status": "SUCCESS",
                 "paytmOrderId": "MOCK17958647413538249", "verifiedWithPaytm": true, "…": "same fields as /transactions" } ],
  "recent": [ "…4 payments…" ]
} }
```

| `status` | meaning | voice reply (hi) |
| --- | --- | --- |
| `received` + `verified: true` | a SUCCESS payment, confirmed by Paytm | "Haan, ₹50 aaya, Paytm se confirm hai." |
| `received` + `verified: false` | a SUCCESS payment without a Paytm order (seed / walk-in UPI) | "Haan, ₹340 aaya, Priya Nair se, 2 minute pehle." |
| `pending` | only PENDING matches | "Payment pending hai, thoda ruko." |
| `failed` | only FAILED matches | "Payment fail hua." |
| `not_received` | nothing in the window | "Nahi aaya. Saaman mat dena." |

`verifiedWithPaytm` per match: `true` / `false` (Paytm says otherwise or the amount differs) / `null` (no Paytm order id).

### `POST /payments/links` → `201`

```json
{ "amount": 1200, "purpose": "udhaar", "customerId": "<uuid>", "description": "Udhaar Sunita Devi", "proposalId"?: "<uuid>" }
```

`purpose` `udhaar` | `offer` | `other`; `description` 3–30 chars. Creating a link sends nothing to anyone; sending it to a
customer is an executor's job (after approval).

```json
{ "data": {
  "id": "<payment_links.id>", "paytmLinkId": "1795864741353613", "shortUrl": "https://…/mock-paytm/pay/1795864741353613",
  "orderId": "MOCK17958647413538249", "amount": 1200, "purpose": "udhaar", "description": "Udhaar Sunita Devi",
  "customerId": "…", "proposalId": null, "provider": "mock", "status": "issued",
  "qrDataUrl": "data:image/png;base64,…"
} }
```

`provider` is `mock` (MOCK_PAYTM=true: `shortUrl` opens the test cashier, with localhost swapped for your Wi-Fi IP so a phone
can open it) or `paytm` (real staging `shortUrl`). Error: `502 PAYTM_ERROR` (Paytm's result code and message).

### `POST /payments/demo-link` → `201`

`{ "amount": 50 }` (default 50) → same response as above with `purpose: "other"`, `description: "VyaparAI demo"`.

### `POST /paytm/webhook/link` (Paytm → us; no merchant header)

Link Payment Status webhook, form-urlencoded key/value pairs (JSON also accepted): `MID, ORDERID, TXNID, TXNAMOUNT, STATUS,
RESPCODE, RESPMSG, PAYMENTMODE, TXNDATE, MERC_UNQ_REF (link id), LINKNOTES (our payment_links.id), …, CHECKSUMHASH`.

1. `CHECKSUMHASH` verified with the merchant key (official `paytmchecksum`) → else `400 INVALID_CHECKSUM`
2. the link is found by `MERC_UNQ_REF` / `LINKNOTES` → else `404 LINK_NOT_FOUND`
3. **always** confirmed with the Transaction Status API (`/v3/order/status`); its status and amount win → `502 STATUS_CHECK_FAILED` if it can't be reached (Paytm retries), `409 ORDER_NOT_FOUND` if Paytm has no record
4. idempotent on `transactions.paytm_order_id`: a repeated webhook returns `duplicate: true` and changes nothing
5. SUCCESS → `transactions` row (`source: "payment_link"`, `raw` = webhook + status API), link `paid`; `udhaar` link → khata
   `payment` entry (`entry_source: "auto"`); link with `proposal_id` → proposal `done` (udhaar) / `won_back` (offer); audit rows.
   FAILED → `transactions` row with status FAILED, nothing else. PENDING → row with status PENDING.
6. Socket.IO events after commit.

```json
{ "data": { "received": true, "orderId": "MOCK…", "status": "SUCCESS", "duplicate": false, "transactionId": "…",
            "khataEntryId": null, "proposalStatus": null } }
```

### Mock Paytm (only when `MOCK_PAYTM=true`)

- `GET /mock-paytm/pay/:linkId` → mobile "test cashier" page: shop, amount, payer name, **Pay (Success)** / **Fail**.
- `POST /mock-paytm/pay/:linkId/complete` `{ "outcome": "success" | "failure", "payerName"?: "Rahul" }` → plays Paytm: records the
  order in the mock store and POSTs a signed, Paytm-shaped webhook to `/paytm/webhook/link`. Returns
  `{ orderId, webhookStatus, webhookResponse, webhookPayload }` (tests replay `webhookPayload`). `PAYERNAME` is a mock-only field.
  The mock store is in memory: links created before an API restart can't be paid in mock mode.

### `GET /demo/live` (no merchant header; `?merchantId=` optional)

Projector page: big ₹50 QR (creates a demo link on load and after each payment), live feed animating on `payment:new`
with a "✓ Verified by Paytm" badge, failed payments in red. Light theme, teal `#0F766E`.

---

## Real-time (Socket.IO)

Socket.IO v4 on the **same URL and port as the REST API** (`EXPO_PUBLIC_API_BASE_URL`, e.g. `http://192.168.1.10:4000` or the `https://….trycloudflare.com` tunnel URL; path `/socket.io`). Transports: WebSocket first, HTTP long-polling fallback (both pass through cloudflared). Server ping every 20 s.

```js
import { io } from "socket.io-client";
const socket = io(API_BASE_URL, {
  transports: ["websocket", "polling"],
  query: { merchantId },              // optional; default DEMO_MERCHANT_ID
});
socket.on("joined", ({ room }) => …); // "merchant:<id>": you now receive this shop's events
socket.emit("join", { merchantId });  // switch shop / re-join without reconnecting
socket.on("payment:new", (e) => …);
```

On reconnect the client joins again automatically (the `query` is re-sent). Refetch the screen's REST data after a reconnect: events sent while offline are not replayed.

| event | when | payload |
| --- | --- | --- |
| `joined` | right after connect / `join` | `{ room: "merchant:<id>" }` |
| `payment:new` | a Paytm payment succeeded (webhook + status API) | `{ transaction: <payment as in /transactions>, displayName, minutesAgo, verified: true, purpose }` |
| `payment:failed` / `payment:pending` | a link payment failed / is pending | same shape |
| `khata:updated` | khata entry created, undone, or auto-created by an udhaar link payment | `{ customerId, customerName?, balance, entryId, source?: "auto" \| "voice" \| "manual", undone?: true }` |
| `stock:updated` | a restock order was received | `{ proposalId, items: [{ itemId, name, currentQty, onOrderQty }] }` |
| `proposal:updated` | a proposal changed status outside the app's own request | `{ proposalId, status, type?, messageStatus?, reason? }`: restock order created / updated by restockScan or propose (`type: "restock_order"`, status `pending`), received (`done`); queued WhatsApp went out (`messageStatus: "sent"`) or failed (`"failed"`, proposal `failed`, `reason` e.g. the 24-hour-window text); `done` when an udhaar link is paid; `won_back` when a customer with a sent offer pays |

```json
{ "transaction": { "id": "…", "name": "Smoke Tester", "amount": 50, "ago": "just now", "status": "SUCCESS", "source": "payment_link", "…": "…" },
  "displayName": "Smoke Tester", "minutesAgo": 0, "verified": true, "purpose": "udhaar" }
```

We use Socket.IO instead of Supabase Realtime because the app has no login, so RLS would block it.

---

## Khata (udhaar)

Balances ignore entries with `undone = true`. `daysOverdue` = age in IST days of the **oldest credit not yet covered by payments** (payments are allocated to credits FIFO, SQL function `khata_balances`). `isOld` = `daysOverdue > 15`.

### `GET /khata?sort=oldest|highest&search=`

Only customers with balance > 0. `sort` default `oldest` (most overdue first); `highest` = largest balance first. `search` filters by name (`totalDue` always covers all customers).

```json
{ "data": {
  "totalDue": 14050,
  "recoveredThisMonth": 6800,
  "customersWithDues": 10,
  "customers": [
    { "customerId": "2baf…", "name": "Deepak Tiwari", "initials": "DT", "phone": "919000000002",
      "balance": 2100, "daysOverdue": 21, "isOld": true,
      "oldestUnpaidAt": "2026-11-07T10:15:00.000Z", "lastReminderAt": "2026-11-24T15:21:51.000Z" }
  ]
} }
```

`lastReminderAt` = latest of: a queued/sent reminder message, an executed `udhaar_reminder` proposal, `customers.last_contacted_at` (any outreach). Cancelled messages and undone proposals don't count. `null` if never.

### `GET /khata/:customerId`

```json
{ "data": {
  "customer": { "id": "…", "name": "Suresh Patil", "initials": "SP", "phone": "919000000005", "language": "hi", "optedIn": true },
  "balance": 450,
  "daysOverdue": 9,
  "isOld": false,
  "entries": [
    { "id": "…", "customerId": "…", "type": "credit", "amount": 450, "note": "atta, dal, chawal",
      "source": "voice", "undone": false, "createdAt": "2026-11-19T08:40:00.000Z" }
  ]
} }
```

`entries` are newest first and include undone entries (`"undone": true`) so the history is complete.

### `POST /khata/entries` → `201`

```json
{ "customerId": "<uuid>", "type": "credit", "amount": 200, "note": "Suresh ka 200 udhaar", "source": "voice" }
```

`type` `credit` | `payment`; `amount` > 0; `source` `voice` | `manual` (default `manual`).

```json
{ "data": {
  "entry": { "id": "e1…", "customerId": "…", "type": "credit", "amount": 200, "note": "Suresh ka 200 udhaar",
             "source": "voice", "undone": false, "createdAt": "…" },
  "previousBalance": 450,
  "newBalance": 650,
  "customerName": "Suresh Patil"
} }
```

Errors: `404 NOT_FOUND` (customer), `400 PAYMENT_EXCEEDS_BALANCE`.

### `POST /khata/entries/:id/undo`

Only within **10 minutes** of creation.

```json
{ "data": { "entry": { "…": "…", "undone": true }, "newBalance": 450 } }
```

Errors: `409 ALREADY_UNDONE`, `409 UNDO_WINDOW_EXPIRED`, `404 NOT_FOUND`.

---

## Udhaar reminders

The merchant taps "Yaad dilao" on a khata row: **that tap is the merchant's approval**. The API creates an
`udhaar_reminder` proposal (`createdBy: "merchant"`, or reuses this customer's pending one) and approves it through
the same approve service as Suggestions. The executor then:

1. creates a Paytm payment link for the **current balance** (purpose `udhaar`, linked to the proposal);
2. writes the message (Gemini template in the customer's language, facts filled in by code, fixed template as fallback; see [WhatsApp messages](#whatsapp-messages));
3. **queues** the WhatsApp: it goes out after `SEND_DELAY_SECONDS` (default 20) unless undone;
4. sets `customers.last_contacted_at`; the proposal becomes `sent`.

When the customer pays the link, the Paytm webhook writes the khata payment and the proposal becomes `done`
(socket `khata:updated` + `proposal:updated`). Undo (`POST /proposals/:id/undo`, 10 min) cancels the message if it
hasn't gone yet and cancels the link. If Paytm can't create a link the reminder still goes, pointing to the shop's
Paytm QR (`payload.execution.link_error` says why).

### `POST /khata/:customerId/remind`

No body.

```json
{ "data": {
  "proposalId": "7c1f6f0e-3b8a-4f7e-9a51-2d7f0c9b6e10",
  "status": "sent",
  "messagePreview": "Namaste Deepak Tiwari ji, Sharma Kirana Store se ek yaad: aapka ₹2,100 baaki hai. Jab suvidha ho, is link se bhej dijiye: https://…/mock-paytm/pay/1795882179080899 Dhanyavaad!"
} }
```

`messagePreview` is the exact text that will be sent. `status: "sent"` means approved and queued: the message itself
leaves after the grace period (socket `proposal:updated` with `messageStatus`).

Errors: `400 INVALID_ID`, `404 NOT_FOUND` (not this shop's customer), `400 NO_DUES` (balance 0), `400 NO_PHONE`,
`502 EXECUTION_FAILED` (proposal is then `failed`).

### `POST /khata/remind-all`

No body. Same as above for every customer with `daysOverdue > 15` and a phone (demo data: Deepak Tiwari 21 d,
Sunita Devi 18 d, Mohanlal Yadav 16 d). One customer failing doesn't stop the others; `count` = reminders queued.

```json
{ "data": { "count": 3, "proposalIds": ["0b6e…", "5d2a…", "c9f1…"] } }
```

---

## WhatsApp messages

Approved reminders / offers never send immediately. The executor inserts a `messages` row with status `queued` and
`send_at = now + SEND_DELAY_SECONDS` (env, default **20 s**). A dispatcher (every 5 s, plus a sweep at startup) sends due rows.

```
queued ──send_at──▶ sent | failed          queued ──undo before send_at──▶ cancelled (nothing sent)
```

- **Undo** inside the grace period → message `cancelled`, proposal `undone`, payment link cancelled (Paytm Expire Link
  API; if Paytm refuses, cancelled on our side), `last_contacted_at` restored. Undo after sending → proposal still
  `undone` and the link cancelled, but the reply says **"Message pehle hi chala gaya"** (`alreadySent: true`).
- **Allowlist (safety):** real WhatsApp messages go **only** to numbers in `DEMO_PHONES`. Every other number is
  "mock-sent" (logged, `status: sent`, `note: "not allowlisted"`, `mock: true`). `MOCK_WHATSAPP=true` → everything is mock-sent.
- **Failures** never crash a request. The message becomes `failed` with a readable `error`; the proposal becomes `failed`
  with `payload.delivery.reason`. Meta error 131047 (24-hour window) →
  *"Customer ne 24 ghante mein message nahi kiya — pehle 'Hi' bhejna hoga"*. Others: 190 token expired, 131026 not on
  WhatsApp, 130403 blocked, 130429 / 131048 / 131056 rate limits, 131030 test-number allowed list.
- Sent via Graph API `POST https://graph.facebook.com/v27.0/{WHATSAPP_PHONE_ID}/messages` (text message, `preview_url: true`).
- **Message text:** Gemini writes a short template (≤ 300 chars, respectful "ji", no pressure / threats / shaming) in the
  customer's language: Hinglish (Roman) by default, Marathi if `customers.language = "mr"`, English for `"en"`. The model
  uses placeholders `{{amount}} {{link}} {{offer}} {{code}} {{days}}`; code fills them. A template with a missing placeholder,
  any digit, a URL or > 300 chars is replaced by a fixed template (also used when the LLM fails or `MOCK_LLM=true`).
  The pending card's `payload.message` shows `[Paytm link]` until the link exists; if the merchant edits the message,
  the edited text is sent (with the real link swapped in).

---

## Customers

### `GET /customers/search?name=suresh`

Accepts Latin or Devanagari (`name=सुरेश` matches "Suresh Patil": both sides are compared as phonetic Latin keys). Fuzzy, case-insensitive: exact first name → word prefix → partial → first-name Levenshtein (≤1 edit for ≤4 letters, else ≤2). Up to 5 candidates, best first (ties: higher balance, then most recently seen). For "Not this Suresh? Change".

```json
{ "data": { "candidates": [
  { "customerId": "…", "name": "Suresh Patil", "initials": "SP", "phone": "919000000005", "balance": 450, "score": 0 }
] } }
```

### `POST /customers` → `201`

```json
{ "name": "Rahul Jain", "phone": "9876543210", "language": "hi" }
```

`phone` optional (10 digits, `91` is added); `language` `hi` | `en` | `mr` (default `hi`).

```json
{ "data": { "id": "…", "name": "Rahul Jain", "initials": "RJ", "phone": "919876543210", "language": "hi",
            "optedIn": false, "createdAt": "…" } }
```

---

## Proposals (safety layer)

The AI only **proposes**. Code creates actions only via `createProposal()` in `services/proposals.ts` (status `pending`). Nothing runs until the merchant approves; executors are called only by the approve / undo service. Every step writes `audit_log`.

```
pending ──approve──▶ approved ──execute──▶ sent | done ──undo (≤10 min)──▶ undone
   └────reject────▶ rejected               └─(executor error)─▶ failed
```

Types: `udhaar_reminder`, `winback_offer`, `restock_order`, `loan_nudge`.
Statuses: `pending`, `approved`, `rejected`, `sent`, `done`, `failed`, `undone`, `won_back`.

Payload per type:

| type | payload |
| --- | --- |
| `udhaar_reminder` | `{ amount, message, link_url? }` |
| `winback_offer` | `{ offer_amount, message }` (`offer_amount` ≤ merchant `max_offer_amount`) |
| `restock_order` | `{ items: [{ item_id, name, qty, unit?, cost?, pack_size?, unit_cost? }], supplier?, estimated_cost?, total?, festival?, orderBy?, deliver_by?, message? }` (see [Festival restock](#festival-restock)) |
| `loan_nudge` | `{ message, score? }` |

### Proposal card (used by all endpoints below)

```json
{
  "id": "f63c…",
  "type": "udhaar_reminder",
  "typeLabel": "उधार रिमाइंडर",
  "title": "Mohanlal Yadav को ₹3450 की याद दिलाएँ",
  "reason": "₹3450 बकाया है, याद दिलाने का समय",
  "payload": { "amount": 3450, "message": "नमस्ते Mohanlal Yadav, …", "link_url": "https://paytm.me/demo-f63c5152" },
  "preview": { "message": "नमस्ते Mohanlal Yadav, …", "offerAmount": null, "amount": 3450, "items": null },
  "priority": 49,
  "status": "pending",
  "createdBy": "agent",
  "customer": { "id": "2bdd…", "name": "Mohanlal Yadav" },
  "supplier": null,
  "createdAt": "2026-11-26T14:17:00.000Z",
  "approvedAt": null,
  "executedAt": null,
  "undoableUntil": null
}
```

`reason` is the "Kyun?" text. `undoableUntil` is set for `sent` / `done` proposals (executedAt + 10 min).
After execution / undo / reject, `payload.execution`, `payload.undo` or `payload.rejection_reason` hold the details.

### `GET /proposals?status=pending&type=&limit=50`

```json
{ "data": { "proposals": [ "…cards…" ] } }
```

Pending ones are sorted by `priority` desc, then newest; otherwise newest first.

### `GET /proposals/:id` → one card

### `POST /proposals/:id/approve`

```json
{ "edits": { "message": "…", "offerAmount": 25, "items": [ { "itemId": "<uuid>", "qty": 10 } ] } }
```

All edits optional; unknown fields → `400`. `offerAmount` only on `winback_offer` and ≤ `max_offer_amount` (the ₹ amount in the message is updated too, unless you send a new message). `items` only on `restock_order`: qty `0` removes a line, qty must be a multiple of the line's `pack_size` (`400 INVALID_QTY`), costs and `total` are recalculated.

```json
{ "data": {
  "proposal": { "…card…": "…", "status": "sent", "approvedAt": "…", "executedAt": "…", "undoableUntil": "…" },
  "execution": { "status": "sent", "details": { "stub": true, "channel": "whatsapp", "offer_amount": 15 } }
} }
```

Errors: `409 PROPOSAL_NOT_PENDING`, `400 OFFER_TOO_HIGH`, `400 EDIT_NOT_ALLOWED`, `400 UNKNOWN_ITEM`, `400 EMPTY_ORDER`, `400 INVALID_QTY`, `502 EXECUTION_FAILED` (proposal is then `failed`).

### `POST /proposals/:id/reject`

```json
{ "reason": "Ye roz aate hain" }
```

→ `{ "data": <card with status "rejected"> }`. Error: `409 PROPOSAL_NOT_PENDING`.

### `POST /proposals/:id/undo`

Only for `sent` / `done`, within 10 minutes of execution. Calls the executor's `undo()`.

```json
{ "data": { "proposal": { "…": "…", "status": "undone" }, "undo": { "details": {
  "channel": "whatsapp", "messageCancelled": true, "alreadySent": false, "sentAt": null,
  "notice": "Message roka gaya, kuch nahi bheja", "linksCancelled": 1
} } } }
```

For `udhaar_reminder` / `winback_offer`: `messageCancelled` = the queued WhatsApp was stopped in time; `alreadySent: true`
+ `notice: "Message pehle hi chala gaya"` = it had already gone (show that to the merchant). `linksCancelled` only on reminders.

Errors: `409 ALREADY_UNDONE`, `409 NOT_UNDOABLE`, `409 UNDO_WINDOW_EXPIRED`.

---

## Regulars Radar

Lapsed regulars (SQL `lapsed_regulars`: ≥ 6 visit days in 90, gone > 2× their usual gap and ≥ 7 days, opted in, has a
phone, not contacted in 14 days) → win-back offers. A customer whose latest radar offer (last 30 days) is `pending`,
`sent` or `won_back` stays on the list with that status even after leaving `lapsed_regulars` (contacted / came back).

### `GET /regulars`

| field | meaning |
| --- | --- |
| `summary.regulars` | customers with ≥ 6 visit days in the last 90 |
| `summary.missing` | lapsed regulars right now |
| `summary.moneyAtRisk` | sum of their `monthlySpend` (₹/month) |
| `summary.winbackRate` | % won back = `won_back` ÷ (`sent` + `won_back`) win-back offers created in the last 30 days |
| `visitDays` | days with a visit in the last 90 days |
| `usualGapDays` | average days between visits |
| `visitTimeline` | visit dates (IST, `YYYY-MM-DD`), oldest first, **last 30 days** |
| `priority` | `high` (gone ≥ 5× the usual gap) · `medium` (≥ 3.5×) · `low`. List order: SQL priority (spend × how overdue) |
| `suggestedOffer` | the proposal's offer + message if one exists, else what a new one would offer: 5% of the average bill rounded to ₹5 (min ₹5), never above `max_offer_amount` (₹30) |
| `status` | from the latest win-back (30 days): `new` (none / rejected / undone) · `pending` · `sent` · `won_back` |

```json
{ "data": {
  "summary": { "regulars": 30, "missing": 5, "moneyAtRisk": 8467, "winbackRate": 57 },
  "customers": [
    { "customerId": "c278…", "name": "Anjali Deshmukh", "visitDays": 40, "usualGapDays": 2, "daysSince": 10, "monthlySpend": 2008,
      "priority": "high", "suggestedOffer": { "amount": 10, "message": "Namaste Anjali Deshmukh ji, Sharma Kirana Store mein aapki kami mehsoos ho rahi hai! Agli khareed par ₹10 ki chhoot, code VYAPAR10 (7 din tak). Zaroor aaiye!" },
      "visitTimeline": ["2026-10-31", "2026-11-02", "…", "2026-11-16", "2026-11-18"], "status": "new" },
    { "customerId": "9105…", "name": "Rohit Pawar", "visitDays": 24, "usualGapDays": 3, "daysSince": 20, "monthlySpend": 1357, "priority": "high", "…": "…", "status": "new" },
    { "customerId": "4c90…", "name": "Farhan Shaikh", "usualGapDays": 4, "daysSince": 15, "monthlySpend": 2041, "priority": "medium", "…": "…" },
    { "customerId": "8b19…", "name": "Lakshmi Iyer", "usualGapDays": 5, "daysSince": 18, "monthlySpend": 1754, "priority": "medium", "…": "…" },
    { "customerId": "da9e…", "name": "Mehta ji", "visitDays": 26, "usualGapDays": 3, "daysSince": 12, "monthlySpend": 1307, "priority": "medium",
      "suggestedOffer": { "amount": 10, "message": "…" },
      "visitTimeline": ["2026-11-01", "2026-11-04", "2026-11-07", "2026-11-10", "2026-11-13", "2026-11-16"], "status": "new" }
  ]
} }
```

### `POST /regulars/propose` → `201`

```json
{ "customerIds": ["2c9a…", "6f1d…"] }
```

1–20 ids. Creates one pending `winback_offer` per customer (shown in Suggestions; nothing is sent until approved).
A customer that already has an active offer (pending, or sent in the last 30 days) gets **its existing proposal id**,
so the call is idempotent. `proposalIds` is in the order of `customerIds`.

```json
{ "data": { "proposalIds": ["3e0d…", "91ab…"] } }
```

Errors: `400 VALIDATION_ERROR` (empty / not uuids), `400 UNKNOWN_CUSTOMER` (not a lapsed regular and no active offer, `details.customerIds`).

Approving sends the offer: amount = min(offer, `max_offer_amount`), code `VYAPAR{amount}` valid 7 days
(`payload.code`, `payload.valid_until`), queued WhatsApp. The customer's next SUCCESS payment within 30 days → `won_back`
(audit `proposal_won_back`, socket `proposal:updated`).

---

## Festival restock

All quantities come from formulas in `apps/api/src/services/restock/engine.ts` (pure TypeScript, unit-tested). The LLM never
decides a number; it may only word the supplier message. "Today" is the IST date.

| term | formula |
| --- | --- |
| next festival | nearest row in `festivals` within the next 60 days that has `festival_boosts` for a category we stock; none → `festival: null`, regular restock only |
| `dailyAvg` | mean daily qty over the last 28 full days, **skipping days inside any festival boost window** (window = the `days_before` days before a festival). Days without sales count as 0 |
| `boost` | **learned** from last year's same festival: avg daily qty in last year's window ÷ normal daily avg of the 28 days before it, 1 decimal, used when the window had ≥ 3 sale days; else `festival_boosts.multiplier`. `1` for regular lines. The reason says which ("pichhli Sankranti" = learned, "Sankranti ka aam boost" = default) |
| festival line | `need = dailyAvg × boost × days_before` · `stockLeft = max(0, currentStock − dailyAvg × daysUntilWindowStart)` · `suggestedQty = ceilToPack(need × (1 + safety_buffer) − stockLeft − on_order_qty)` |
| regular line (items the festival does not boost) | only if `currentStock < dailyAvg × (lead_days + 7)`: `suggestedQty = ceilToPack(dailyAvg × 14 − currentStock − on_order_qty)` |
| `orderBy` | festival line: window start − supplier `lead_days`; regular line: the day stock runs out − `lead_days` (not before today). `festival.orderBy` = earliest festival line |
| dead stock | stock > 0 and no sale in the last 30 days (never ordered) |

Only lines with `suggestedQty > 0` are listed; every `suggestedQty` is a multiple of `packSize`. `lineTotal = suggestedQty × unitCost`
(cost price), `subtotal` = sum per supplier, `total` = sum of subtotals. `cashAvailable` = `merchants.cash_available` (seed ₹12,000).
Items without a supplier (milk, bread, eggs: delivered daily by their own vendor) are never ordered here. Festival lines come
first, then regular lines; within each, biggest `lineTotal` first.

### `GET /restock`

```json
{ "data": {
  "festival": { "name": "मकर संक्रांति (Makar Sankranti)", "date": "2027-01-14", "daysLeft": 47, "orderBy": "2027-01-03" },
  "suppliers": [
    { "supplierId": "2f0c…", "name": "Gupta Traders",
      "items": [
        { "itemId": "9b1e…", "name": "Moongfali (Peanuts, 1kg)", "unit": "kg", "currentStock": 2, "dailyAvg": 0.9, "boost": 2.3,
          "suggestedQty": 18, "packSize": 1, "unitCost": 120, "lineTotal": 2160,
          "reason": "Roz 0.9 kg × 2.3 (pichhli Sankranti) × 7 din = 14.49 kg + 20% buffer − 0 kg stock → 18 kg" },
        { "itemId": "4d7a…", "name": "Safed Til (1kg)", "unit": "kg", "currentStock": 3, "dailyAvg": 0.5, "boost": 2.9,
          "suggestedQty": 13, "packSize": 1, "unitCost": 160, "lineTotal": 2080,
          "reason": "Roz 0.5 kg × 2.9 (pichhli Sankranti) × 7 din = 10.15 kg + 20% buffer − 0 kg stock → 13 kg" },
        { "itemId": "…", "name": "Gud (Jaggery, 1kg)", "…": "…", "suggestedQty": 14, "lineTotal": 770 },
        { "itemId": "…", "name": "Sunflower Oil (1L)", "unit": "pouch", "currentStock": 24, "dailyAvg": 2.7, "boost": 1,
          "suggestedQty": 14, "packSize": 1, "unitCost": 135, "lineTotal": 1890,
          "reason": "Roz 2.7 pouch bikta hai, sirf 8 din ka stock bacha (14 din = 37.8 − 24 stock → 14 pouch)" }
      ],
      "subtotal": 6900 },
    { "supplierId": "…", "name": "Shree Patang Bhandar",
      "items": [
        { "itemId": "…", "name": "Manja Kite Thread (roll)", "unit": "roll", "currentStock": 4, "dailyAvg": 0.05, "boost": 7.7,
          "suggestedQty": 3, "packSize": 1, "unitCost": 90, "lineTotal": 270,
          "reason": "Roz 0.05 roll × 7.7 (pichhli Sankranti) × 10 din = 3.85 roll + 20% buffer − 2.15 roll stock → 3 roll" }
      ],
      "subtotal": 270 }
  ],
  "deadStock": [
    { "itemId": "…", "name": "Olive Oil (1L)", "stock": 9, "daysSinceLastSale": 42 },
    { "itemId": "…", "name": "Oats (500g)", "stock": 18, "daysSinceLastSale": 35 }
  ],
  "total": 7170,
  "cashAvailable": 12000
} }
```

(Numbers from the seeded demo shop on 2026-11-28; they move with the date.)

### `POST /restock/propose` → `201`

The merchant's edited list (drop a line by leaving it out; any shop item with a supplier may be added):

```json
{ "items": [ { "itemId": "4d7a…", "qty": 13 }, { "itemId": "…", "qty": 3 } ] }
```

`qty` must be > 0 and a multiple of the item's `packSize`. Groups by supplier → **one pending `restock_order` per supplier**. If
that supplier already has a pending restock order, it is **replaced** by this list (same id returned), never duplicated.
Payload: `{ supplier, items: [{ item_id, name, qty, unit, pack_size, unit_cost, cost, kind: "festival"|"regular"|"manual", reason? }],
total, estimated_cost, festival: { name, date, daysLeft } | null, orderBy, deliver_by, message, preview_message }`.
Reason (card "Kyun?"): `"Sankranti 47 din mein — 4 items, ₹6,900"` (`"Stock kam ho raha hai — 1 item, ₹240"` without festival lines).
Approving it in Suggestions sends the order to that supplier.

```json
{ "data": { "proposalIds": ["a7c2…", "e410…"] } }
```

Errors: `400 VALIDATION_ERROR`, `400 INVALID_QTY` (message e.g. "Atta (5kg): 12 is not a multiple of the pack size 5 (use 10 or 15)",
`details.items: [{ itemId, qty, packSize }]`), `400 UNKNOWN_ITEM` (`details.itemIds`), `400 DUPLICATE_ITEM`, `400 NO_SUPPLIER`.

### Approve / undo a restock order

`POST /proposals/:id/approve` (edits: `items` qty, also a multiple of `pack_size` → else `400 INVALID_QTY`; `message`) →
the order WhatsApp is **queued** (sent after `SEND_DELAY_SECONDS`, allowlist rules as for customers) → `stock.on_order_qty += qty`
per item → status `sent`. The message: Gemini words a short Hinglish template, code fills the numbered list and the delivery
date (`deliver_by` = `orderBy` + lead days); fixed text if the LLM fails / `MOCK_LLM`; the merchant's own text if they edited it.

```
Namaste Gupta Traders ji, Sharma Kirana Store se naya order:
1. Moongfali (Peanuts, 1kg) — 18 kg
2. Safed Til (1kg) — 13 kg
Kripya 5 January tak deliver kar dijiye. Dhanyavaad!
```

`POST /proposals/:id/undo` within the grace period → message `cancelled`, `on_order_qty` reverted, status `undone`
(`undo.details.onOrderReverted`). After the message went out, undo still reverts `on_order_qty` and says "Message pehle hi chala gaya"
(tell the supplier yourself). A received order cannot be undone (`409 ALREADY_RECEIVED`).

### `POST /restock/:proposalId/received`

The supplier delivered a `sent` order: `stock.current_qty += qty`, `on_order_qty −= qty` (not below 0), proposal `done`
(`payload.received`), audit `restock_received`, socket `proposal:updated` + `stock:updated`. No body.

```json
{ "data": {
  "proposal": { "…card…": "…", "status": "done" },
  "stock": [ { "itemId": "4d7a…", "name": "Safed Til (1kg)", "currentQty": 16, "onOrderQty": 0 } ]
} }
```

Errors: `404 NOT_FOUND`, `400 NOT_RESTOCK`, `409 ALREADY_RECEIVED`, `409 NOT_SENT` (still pending / undone / failed).

---

## Evening briefing (STUB)

### `GET /briefing/today`

`text` is the full Hindi briefing (what the audio says). `points` are the cards; `icon` is one of
`sales` · `udhaar` · `recovered` · `regulars` · `stock` · `festival`. `tomorrowAction.navigateTo` is one of
`home` · `khata` · `suggestions` · `stock` · `restock` · `regulars` · `loan`.

```json
{ "data": {
  "date": "2026-11-28",
  "text": "नमस्ते रमेश जी। आज की बिक्री 8,450 रुपये रही, पिछले हफ़्ते इसी दिन से 12 प्रतिशत ज़्यादा। कुल उधार 14,050 रुपये बाकी है, इस महीने 6,800 रुपये वापस आए। Mehta ji 12 दिन से नहीं आए। संक्रांति के लिए तिल और गुड़ कम है, कल Gupta Traders को ऑर्डर दें।",
  "points": [
    { "icon": "sales", "labelHi": "आज की बिक्री", "labelEn": "Today's sales", "value": "₹8,450 · +12%" },
    { "icon": "udhaar", "labelHi": "कुल उधार", "labelEn": "Udhaar due", "value": "₹14,050" },
    { "icon": "recovered", "labelHi": "इस महीने वसूली", "labelEn": "Recovered this month", "value": "₹6,800" },
    { "icon": "regulars", "labelHi": "नहीं आए ग्राहक", "labelEn": "Regulars missing", "value": "5 · Mehta ji" },
    { "icon": "stock", "labelHi": "कम स्टॉक", "labelEn": "Low stock", "value": "तिल 3 kg · गुड़ 5 kg" }
  ],
  "tomorrowAction": { "textHi": "संक्रांति के लिए तिल, गुड़ और मूंगफली का ऑर्डर दें", "textEn": "Order til, gud and peanuts for Sankranti", "navigateTo": "restock" },
  "audioAvailable": true
}, "meta": { "stub": true } }
```

### `GET /briefing/today/audio`

Sarvam TTS (`bulbul:v3`) of `text`, cached per day. If `audioAvailable` is false (TTS down / `MOCK_VOICE`), speak `text` on-device.

```json
{ "data": { "audioBase64": "<base64 mp3>", "mimeType": "audio/mpeg" }, "meta": { "stub": true } }
```

**Stub:** 0.3 s of silence (a valid MP3), so playback code can be tested.

---

## Loan readiness (STUB)

### `GET /loan-score`

`score` 0–100; `label` `Excellent` (≥ 85) · `Good` (65–84) · `Fair` (45–64) · `Weak`, with `labelHi`. Each factor has a `level`
(`high` \| `medium` \| `low`, i.e. good / ok / needs work). `monthlyIncome` = last 6 IST months of Paytm collections, oldest first;
the current month is month-to-date.

```json
{ "data": {
  "score": 72, "label": "Good", "labelHi": "अच्छा", "eligibleAmount": 75000,
  "factors": [
    { "name": "Regular UPI income", "nameHi": "नियमित UPI आमदनी", "value": "29/30 days", "level": "high", "explanation": "पिछले 30 में से 29 दिन Paytm पर पैसा आया" },
    { "name": "Sales growth", "nameHi": "बिक्री में बढ़त", "value": "+12%", "level": "medium", "explanation": "बिक्री पिछले हफ़्ते से 12% ज़्यादा, पिछले 6 महीने स्थिर" },
    { "name": "Udhaar recovery", "nameHi": "उधार वसूली", "value": "₹6,800 this month", "level": "medium", "explanation": "₹14,050 अभी बाकी है; 3 ग्राहकों का उधार 15 दिन से पुराना" },
    { "name": "Business history", "nameHi": "कारोबार का रिकॉर्ड", "value": "13 months", "level": "high", "explanation": "13 महीने का लगातार Paytm रिकॉर्ड" },
    { "name": "Dead stock", "nameHi": "फँसा हुआ माल", "value": "₹9,180", "level": "low", "explanation": "Oats और Olive Oil 35 दिन से नहीं बिके" }
  ],
  "monthlyIncome": [
    { "month": "2026-06", "amount": 268400 }, { "month": "2026-07", "amount": 259700 }, { "month": "2026-08", "amount": 281300 },
    { "month": "2026-09", "amount": 276800 }, { "month": "2026-10", "amount": 318600 }, { "month": "2026-11", "amount": 271250 }
  ],
  "tip": "Deepak Tiwari, Sunita Devi और Mohanlal Yadav का पुराना उधार वसूल करें: स्कोर लगभग 5 अंक बढ़ सकता है"
}, "meta": { "stub": true } }
```

---

## Detection jobs + dev tools

Jobs only **propose** (pending); nothing is sent until the merchant approves. node-cron, Asia/Kolkata, every merchant.

| job | when | does |
| --- | --- | --- |
| `restockScan` | daily 09:00 | next festival's `orderBy` within 3 days (adds the festival lines) **or** any regular low-stock line → ONE pending `restock_order` per supplier. An existing pending order for that supplier is **updated** (lines for the computed items replaced, other lines kept), never duplicated. Card button: "Review order". |
| `udhaarScan` | daily 10:00 | balance > 0, `daysOverdue` > 15, opted in with a phone, not contacted in 7 days, no pending / recently sent reminder → `udhaar_reminder`. Priority = balance × daysOverdue. Reason "₹1,200 baaki, 18 din se" (+ " — sabse purana" only for the shop's oldest due); `payload.reasonEn` in English. |
| `regularsScan` | daily 18:00 | rows from `lapsed_regulars()` → `winback_offer` (offer as in Regulars Radar). Reason "Har 3 din aate the, 12 din se nahi aaye". No duplicate while one is pending / sent (30 d). |

Dev-only routes (mounted when `NODE_ENV != production`):

### `POST /dev/jobs/:name/run` (`restockScan` | `udhaarScan` | `regularsScan`)

Runs the job now for this merchant.

```json
{ "data": { "job": "udhaarScan", "created": 3, "proposalIds": ["…", "…", "…"],
            "customers": ["Deepak Tiwari", "Mohanlal Yadav", "Sunita Devi"], "skipped": [] } }
```

`regularsScan` returns `skipped` as a number (customers that already had an active offer). `restockScan` returns
`{ job, created, updated, proposalIds, festival: { name, orderBy, due } | null, lowStock: ["Sunflower Oil (1L)"] }`. Error: `404 UNKNOWN_JOB`.

### `POST /dev/simulate-visit` → `201`

`{ "customerId": "<uuid>", "amount": 160 }` (amount default 150). Inserts a SUCCESS transaction (`source: "mock"`), emits
`payment:new` and runs the won-back check.

```json
{ "data": { "transaction": { "id": "…", "name": "Mehta ji", "amount": 160, "ago": "just now", "…": "…" }, "wonBack": ["<proposalId>"] } }
```

### `POST /dev/messages/dispatch`

Sends every **due** queued message now (the dispatcher also does this every 5 s) → `{ "data": { "handled": 1 } }`.

### `POST /dev/proposals/test` → `201`

Creates a pending test `winback_offer` (no customer, `payload.test = true`; approving it sends nothing). Body optional: `{ "offerAmount": 10 }`.

---

## Audit

### `GET /audit?limit=50&before=<id>`

Newest first. `limit` 1–200. Page with `before` = last `id`.

```json
{ "data": { "entries": [
  { "id": 180, "actor": "merchant",
    "actorBadge": { "label": "You", "labelHi": "आप", "color": "blue" },
    "action": "proposal_undone", "text": "वापस लिया: वापसी ऑफ़र",
    "entity": "proposal", "entityId": "8d06…",
    "details": { "type": "winback_offer", "stub": true, "cancelled": "whatsapp_message" },
    "createdAt": "2026-11-28T09:45:49.535Z", "ago": "just now" }
] } }
```

Actors: `agent` (badge "AI", violet), `merchant` ("आप", blue), `system` ("सिस्टम", gray).
Actions: `proposal_created`, `proposal_approved`, `proposal_rejected`, `proposal_executed`, `proposal_execution_failed`, `proposal_undone`, `khata_entry_created`, `khata_entry_undone`, `customer_created`, `proposal_won_back`, `message_queued`, `message_sent`, `message_failed`, `message_cancelled`, `payment_link_created`, `payment_link_cancelled`, `payment_received`. (`proposal_created` has actor `merchant` when the merchant tapped "Yaad dilao".)

---

## Stock

### `GET /stock`

```json
{ "data": {
  "items": [
    { "itemId": "3203…", "name": "Ande (Eggs, 6 pcs)", "category": "eggs", "unit": "tray", "packSize": 6,
      "costPrice": 38, "sellPrice": 45, "currentQty": 20, "onOrderQty": 0,
      "supplier": { "id": "eeae…", "name": "Gupta Traders", "leadDays": 2 },
      "sales30d": 267, "avgDailySales": 8.9, "daysOfCover": 2.2, "deadStock": false, "stockValue": 760 }
  ],
  "deadStockCount": 2,
  "deadStockValue": 9180
} }
```

`deadStock` = no sales in the last 30 days. `daysOfCover` = currentQty ÷ 30-day average (null if it doesn't sell).
`stockValue` = currentQty × cost price.

---

## Voice agent

Flow: audio → Sarvam STT (`saaras:v4`, mode `codemix`) → intent (Gemini `generateJson`, raced against a rule
parser) → existing services (**read-only**) → reply template (hi / mr / en) → Sarvam TTS (`bulbul:v3`, MP3).
Upload types are normalised first (Expo's `audio/m4a` → `audio/x-m4a`, which Sarvam accepts; `application/octet-stream` → guessed from the file name). Formats Sarvam doesn't list (e.g. CAF) are converted with ffmpeg to 16 kHz mono WAV before upload, and if Sarvam still rejects a file (400) it is converted and retried once (`sttConverted: true`). Max 30 s of audio, 5 MB upload.

Latency: STT timeout 6 s, Gemini 4 s (2 s when the rules already matched), TTS 2.5 s inside /voice/command (slower → no audio, `ttsError` set, speak `replyText` on-device) and 5 s for /voice/tts. Fixed replies are pre-generated at startup (TTS cache); replies whose speech is over 90 characters get no server audio (`ttsSkipped: "too_long"`, speak `replyText` on-device). Measured on the demo data: average 2.0 s, max 2.9 s per command.

Intent sources: Gemini answers when it is fast. If the rule parser already recognised the phrase, Gemini gets at most
2.5 s; otherwise up to 6 s. On timeout / quota / error the rule parser's answer is used (`intentSource: "fallback"`,
`llmError.kind`: `slow` · `timeout` · `rate_limit` · `auth` · `model` · `api` · `schema` · `network` · `config`).
`MOCK_LLM=true` → rules only. `MOCK_VOICE=true` → STT uses the `text` field, no reply audio (use on-device speech).

### `POST /voice/command`

Either **multipart** (`audio` file, optional `text`, `language` hint `hi|mr|en`, `tts` `"true"|"false"`) or **JSON**
`{ "text": "Suresh ka 200 udhaar likh do", "language"?: "hi", "tts"?: true }` for typed input / MOCK_VOICE.

```json
{ "data": {
  "transcript": "सुरेश का 200 उधार लिख दो।",
  "language": "hi",
  "intent": { "intent": "khata_entry", "customerName": "Suresh", "amount": 200, "entryType": "credit", "language": "hi", "confidence": 0.95 },
  "intentSource": "llm",
  "result": {
    "kind": "khata_draft",
    "customer": { "customerId": "…", "name": "Suresh Patil", "initials": "SP", "phone": "919000000005", "balance": 450 },
    "candidates": [ { "customerId": "…", "name": "Suresh Patil", "initials": "SP", "phone": "…", "balance": 450 } ],
    "entryType": "credit",
    "amount": 200,
    "currentBalance": 450,
    "newBalancePreview": 650,
    "warning": null,
    "save": { "method": "POST", "path": "/khata/entries",
              "body": { "customerId": "…", "type": "credit", "amount": 200, "note": "सुरेश का 200 उधार लिख दो।", "source": "voice" } }
  },
  "replyText": "Suresh Patil ka ₹200 udhaar likhun? Naya baaki ₹650 hoga.",
  "replySpeech": "Suresh Patil का 200 रुपये उधार लिखूँ? नया बाकी 650 रुपये होगा।",
  "replyAudioBase64": "<base64 mp3>",
  "replyAudioMimeType": "audio/mpeg",
  "timings": { "sttMs": 275, "llmMs": 1712, "actionMs": 271, "ttsMs": 0, "totalMs": 2261 }
} }
```

**The khata draft is NOT saved.** After "Haan, save karo" the app sends `result.save.body` to `POST /khata/entries`.
"Not this Suresh? Change" → pick from `result.candidates` (or `GET /customers/search`).
Also always present: `sttConverted` (true if ffmpeg conversion was needed). Optional fields: `llmError` (why the rules answered), `ttsError` (TTS failed; speak `replyText` on-device), `ttsSkipped` (`too_long` / `disabled`; speak `replyText` on-device), `navigateTo`.

`result.kind` by intent:

| intent | result.kind | reply (hi) | navigateTo |
| --- | --- | --- | --- |
| `khata_entry` | `khata_draft` (`warning: "PAYMENT_EXCEEDS_BALANCE"` if a payment is above the balance) · `needs_input` (`missing: "amount" \| "customer"`) · `customer_not_found` | "Suresh Patil ka ₹200 udhaar likhun? Naya baaki ₹650 hoga." / "Kitne rupaye?" / "Yeh naya customer hai? Naam dobara boliye." | — |
| `payment_check` | `payment_check` (same fields as `GET /payments/check`, 10-min window) | "Haan, ₹340 aaya, Priya Nair se, 2 minute pehle." / "Nahi aaya. Saaman mat dena." | — |
| `khata_query` | `khata_balance` `{ customer, balance, daysOverdue, candidates }` · `khata_total` (no name) | "Deepak Tiwari ka ₹2,100 baaki hai, 21 din se." / "Kul ₹14,050 baaki hai, 10 logon par." | `khata` (total only) |
| `sales_query` | `sales` `{ todaySales, changeVsSameWeekdayLastWeek, todayPaymentsCount }` | "Aaj ki bikri ₹8,450 hai, pichle shanivaar se 12% zyada." | — |
| `restock_query` | `navigate` | Real data (top 3 festival lines, else regular lines, + their earliest order-by): "Makar Sankranti 47 din mein hai. Moongfali 18 kilo, Til 13 kilo, Gud 14 kilo mangwana hai. Order 5 January tak bhejiye." Speech is shorter (2 items, < 90 chars). Nothing to order → "Abhi kuch mangwana nahi hai, stock theek hai." | `restock` |
| `regulars_query` | `navigate` | "Jo regular customer nahi aa rahe, unki list dikha raha hoon." | `regulars` |
| `briefing` | `navigate` | "Aaj ka hisaab khol raha hoon." | `briefing` |
| `unknown` | `unknown` | "Maaf kijiye, samajh nahi aaya. Dobara boliye." | — |

Replies come in the user's language (`hi` Hinglish, `mr` Marathi, `en` English). `replyText` is for the screen (₹2,100);
`replySpeech` is what TTS reads (Devanagari, "2100 रुपये").

Errors: `400 AUDIO_OR_TEXT_REQUIRED`, `400 UPLOAD_ERROR` (file too big / bad multipart), `502 STT_FAILED`
(Sarvam STT down or MOCK_VOICE without `text`).

### `POST /voice/tts`

```json
{ "text": "नमस्ते", "language": "hi" }
```

```json
{ "data": { "audioBase64": "<base64 mp3>", "mimeType": "audio/mpeg", "cached": false, "ms": 640 } }
```

Replies are cached in memory by (text, language), so repeats are instant (`cached: true`). With `MOCK_VOICE=true`
`audioBase64` and `mimeType` are `null`. Error: `502 TTS_FAILED`.
