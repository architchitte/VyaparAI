# VyaparAI API

Base URL: `http://localhost:4000` (on a phone: the LAN URL the API prints at startup, e.g. `http://192.168.1.10:4000`).
The server listens on `0.0.0.0` with CORS open to any origin (dev). Through a tunnel: the `https://….trycloudflare.com` URL works for REST and Socket.IO.

**This file is the contract between backend (apps/api) and mobile (apps/mobile).** Shapes change here first, in the same commit as the code. The feature endpoints have zod schemas in `apps/api/src/contracts/` and `npm run smoke` validates every one (no endpoint is a stub any more; `meta.stub` is gone).

## Contents

- [Conventions](#conventions)
- [Health](#health): `GET /health` · `GET /health/full` · `GET /llm/test`
- [Merchant](#merchant): `GET /merchant` · `PATCH /merchant`
- [Dashboard & Summary](#dashboard--summary): `GET /dashboard/today` · `GET /summary/today` · `GET /summary/today/audio`
- [Home](#home): `GET /home/summary`
- [Vendors](#vendors): `GET /vendors` · `POST /vendors` · `PATCH /vendors/:id` · `DELETE /vendors/:id`
- [Inventory & Cash Sales](#inventory--cash-sales): `GET /inventory` · `POST /inventory/items` · `PATCH /inventory/items/:id` · `DELETE /inventory/items/:id` · `POST /inventory/adjust` · `POST /inventory/receive/preview` · `POST /inventory/receive` · `POST /inventory/receive/:purchaseId/undo` · `PATCH /inventory/items/:id/sell-price` · `GET /inventory/items/:id/price-history` · `POST /inventory/cash-sale` · `POST /inventory/cash-sale/:saleId/undo`
- [Assistant](#assistant): `POST /assistant/ask`
- [Payments](#payments): `GET /transactions` · `GET /payments/check` · `POST /payments/followup` · `GET /payments/counter-qr` · `POST /payments/links` · `POST /payments/demo-link` · `POST /paytm/webhook/link` · mock cashier · `GET /demo/live`
- [Real-time (Socket.IO)](#real-time-socketio): connection, room, events
- [Khata (udhaar)](#khata-udhaar): `GET /khata` · `GET /khata/:customerId` · `POST /khata/entries` · `POST /khata/entries/:id/undo`
- [Udhaar reminders](#udhaar-reminders): `POST /khata/:customerId/remind` · `POST /khata/remind-all`
- [WhatsApp messages](#whatsapp-messages): send queue, undo grace period (`SEND_DELAY_SECONDS`), allowlist
- [Customers](#customers): `GET /customers/search` · `POST /customers`
- [Proposals (safety layer)](#proposals-safety-layer): `GET /proposals` · `GET /proposals/:id` · approve / reject / undo
- [Regulars Radar](#regulars-radar): `GET /regulars` · `POST /regulars/propose`
- [Festival restock](#festival-restock): `GET /restock` · `POST /restock/propose` · `POST /restock/:proposalId/received`
- [Stock batches & clearance offers](#stock-batches--clearance-offers): `GET /inventory/batches` · `GET /clearance` · `POST /clearance/propose`
- [Evening briefing](#evening-briefing): `GET /briefing/today` · `GET /briefing/today/audio`
- [Loan readiness](#loan-readiness): `GET /loan-score`
- [Detection jobs + dev tools](#detection-jobs--dev-tools): `POST /dev/jobs/:name/run` · `POST /dev/simulate-visit` · `POST /dev/messages/dispatch` · `POST /dev/proposals/test` · `GET|POST /dev/mode`
- [Audit](#audit): `GET /audit`
- [Stock](#stock): `GET /stock`
- [Voice agent](#voice-agent): `POST /voice/command` · `POST /voice/tts`

## Conventions

| | |
| --- | --- |
| Success | `{ "data": ... }` |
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

### `GET /health/full[?refresh=true]` (no merchant needed)

One lightweight live check per service, mock or real, cached 30 s (a `/dev/mode` change refreshes it). Nothing
spends quota, money or sends a message: Groq `GET /models/:id` (no prompt), Sarvam an empty TTS request (400 = key
accepted, 401/403 = rejected), Paytm both staging hosts answer over HTTPS (reachability only, not that the MID can
create links), WhatsApp reads our phone-number object (catches an expired token), DB `select 1`. Always `200`;
`allOk` false when any service is down. `llm` = model order and this process's call counters (reset on restart).
Used by the status bar on `/demo/live`.

```json
{ "data": {
  "allOk": true, "checkedAt": "2026-11-28T17:54:11.540Z", "cached": false, "paytmEnv": "staging",
  "services": {
    "llm":      { "ok": true, "mode": "real", "detail": "openai/gpt-oss-20b reachable", "latencyMs": 582 },
    "sarvam":   { "ok": true, "mode": "real", "detail": "reachable, key accepted (HTTP 400)", "latencyMs": 104 },
    "paytm":    { "ok": true, "mode": "real", "detail": "staging hosts reachable (HTTP 404/503)", "latencyMs": 333 },
    "whatsapp": { "ok": true, "mode": "mock", "detail": "MOCK_WHATSAPP on (all messages mock-sent)", "latencyMs": null },
    "db":       { "ok": true, "mode": "real", "detail": "Supabase Postgres ok", "latencyMs": 143 }
  },
  "llm": { "order": ["openai/gpt-oss-20b", "openai/gpt-oss-120b"], "maxPerMinute": 25, "cacheEntries": 0, "cacheHits": 0,
           "models": [{ "model": "openai/gpt-oss-20b", "callsToday": 0, "callsLastMinute": 0, "coolingDownSec": 0 }] }
} }
```

### `GET /llm/test` (no merchant needed)

Asks Groq to say "Namaste" in Hindi. `502 LLM_ERROR` on quota / key / timeout problems.

```json
{ "data": { "mock": false, "model": "openai/gpt-oss-20b", "reply": "नमस्ते", "ms": 798 } }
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

### `POST /payments/followup` → `201`

Creates (or reuses existing `pending`/`sent`) `payment_followup` proposal after a `not_received` check:
Body: `{ "amount": 500, "customerName"?: "Sunita Devi", "customerId"?: "<uuid>" }`. Returns the proposal card (`category: "payment"`).

### `GET /payments/counter-qr?amount=50`

Returns `{ "data": { "qrDataUrl": "data:image/png;base64,…", "url": "https://…" } }` (Paytm payment link QR for `amount`).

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

### Mock Paytm (only while `MOCK_PAYTM` is on, also when switched on at runtime with `POST /dev/mode`; otherwise `404`)

- `GET /mock-paytm/pay/:linkId` → mobile "test cashier" page: shop, amount, payer name, **Pay (Success)** / **Fail**.
- `POST /mock-paytm/pay/:linkId/complete` `{ "outcome": "success" | "failure", "payerName"?: "Rahul" }` → plays Paytm: records the
  order in the mock store and POSTs a signed, Paytm-shaped webhook to `/paytm/webhook/link`. Returns
  `{ orderId, webhookStatus, webhookResponse, webhookPayload }` (tests replay `webhookPayload`). `PAYERNAME` is a mock-only field.
  The mock store is in memory: links created before an API restart can't be paid in mock mode.

### `GET /demo/live` (no merchant header; `?merchantId=` optional)

Projector page: big ₹50 QR (creates a demo link on load and after each payment), live feed animating on `payment:new`
with a "✓ Verified by Paytm" badge, failed payments in red. Light theme, teal `#0F766E`. A status bar under the title
shows a green/red dot and mock/real for Groq, Sarvam, Paytm, WhatsApp and DB (`GET /health/full` every 30 s).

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
| `payment:new` | any `SUCCESS` transaction (Paytm webhook, payment link, cash sale) | `{ transaction: { id, amount, payerName, source, paidAt, ... }, displayName, minutesAgo, verified, purpose }` |
| `payment:failed` / `payment:pending` | a link payment failed / is pending | same shape |
| `khata:updated` | khata entry created, undone, or auto-created by an udhaar link payment | `{ customerId, customerName?, balance, entryId, source?: "auto" \| "voice" \| "manual", undone?: true }` |
| `briefing:ready` | job `briefing` (21:00 IST) rebuilt today's briefing + audio | `{ date, tomorrowAction, audioAvailable }`: refetch `GET /briefing/today` |
| `summary:ready` | today's summary + audio was rebuilt | `{ date, generatedAt, audioAvailable }`: refetch `GET /summary/today` |
| `stock:updated` | a restock order was received | `{ proposalId, items: [{ itemId, name, currentQty, onOrderQty }] }` |
| `inventory:updated` | item created/updated/deleted, adjusted, stock received / undo, sell price update, or cash sale / undo | `{ action, purchaseId?, saleId?, itemIds? }` |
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
2. writes the message (Groq template in the customer's language, facts filled in by code, fixed template as fallback; see [WhatsApp messages](#whatsapp-messages));
3. **queues** the WhatsApp: it goes out after `SEND_DELAY_SECONDS` (default 20) unless undone;
4. sets `customers.last_contacted_at`; the proposal becomes `sent`.

When the customer pays the link, the Paytm webhook writes the khata payment and the proposal becomes `done`
(socket `khata:updated` + `proposal:updated`). Undo (`POST /proposals/:id/undo`, 10 min) cancels the message if it
hasn't gone yet and cancels the link. If Paytm can't create a link the reminder still goes, pointing to the shop's
Paytm QR (`payload.execution.link_error` says why).

### `POST /khata/:customerId/remind`

No body. **Every call sends a fresh reminder**, even if one went recently: the merchant's tap (or a voice
"Vedant ko reminder bhejo" confirmed with "haan") is the approval. Only the automatic `udhaarScan` keeps the
7-day gap. A reminder being executed at that very moment → `409 REMINDER_IN_PROGRESS` (double tap).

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
`409 REMINDER_IN_PROGRESS` (one is being sent right now),
`502 EXECUTION_FAILED` (proposal is then `failed`).

### `POST /khata/remind-all`

No body. Same as above for every customer with `daysOverdue > 15` and a phone (demo data: Deepak Tiwari 21 d,
Sunita Devi 18 d, Mohanlal Yadav 16 d). One customer failing doesn't stop the others; `count` = reminders queued.

```json
{ "data": { "count": 3, "proposalIds": ["0b6e…", "5d2a…", "c9f1…"] } }
```

---

## WhatsApp messages

WhatsApp is sent through **Twilio Programmable Messaging**. The mobile API, proposal approval, queue, undo grace period and customer opt-in behavior are unchanged. The mobile app holds no Twilio credentials.

### Twilio configuration

Add these backend-only keys to `apps/api/.env` (blank placeholders are in `.env.example`):

```dotenv
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886
MOCK_WHATSAPP=true
```

Use the Account SID and primary Auth Token from Twilio Console. The example sender is Twilio's Sandbox; for production use your approved Twilio WhatsApp sender. Meta's old WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_VERIFY_TOKEN and WHATSAPP_APP_SECRET are retired and never used for sending or callback authentication.

For the Sandbox, each recipient must first send the Console's `join <code>` from their WhatsApp account to the Sandbox sender, then send `Hi` to open the 24-hour customer service window. Normal app messages send the merchant-approved text via `Body`; there is no automatic template substitution that would change the preview. Outside this window, an approved Content Template is required. The optional diagnostic template is configured with `TWILIO_WHATSAPP_CONTENT_SID=HX...` and `TWILIO_WHATSAPP_CONTENT_VARIABLES={"1":"example"}`; it does not replace application messages.

```powershell
# Adds missing empty Twilio keys, preserving existing credentials and CRLF:
& .\apps\api\node_modules\.bin\tsx.cmd scripts/whatsapp-configure.ts
npm run tunnel
npm run whatsapp:diagnose -- --check-only
# When credentials and Sandbox membership are ready, allow live app sends:
npm run mode -- whatsapp=real
# Explicit real diagnostic text (even when MOCK_WHATSAPP is true), allowlist still enforced:
npm run whatsapp:diagnose -- --to=919987614157
# Optional approved template, using the configured Content SID/variables:
npm run whatsapp:diagnose -- --to=919987614157 --template
& .\apps\api\node_modules\.bin\tsx.cmd scripts/whatsapp-report.ts
```

Twilio keys and DEMO_PHONES hot-reload after saving the API env file. The mock flag is deliberately separate: use `/dev/mode` or restart with the desired env flags. Keep `MOCK_WHATSAPP=true` while credentials are missing. Health reports unconfigured in live mode when Twilio settings are incomplete; there is no fallback to Meta. Diagnostic commands print masked phones and no credentials.

### Twilio Console webhooks

After `npm run tunnel`, set these URLs in Twilio Console → WhatsApp sender / Sandbox settings, using HTTP **POST**:

| Setting | URL |
| --- | --- |
| When a message comes in | `<API_BASE_URL>/whatsapp/webhook` |
| Status callback | `<API_BASE_URL>/whatsapp/status` |

Every API send also includes its `StatusCallback` automatically. No Meta GET challenge or verify token is used. Re-save the Twilio Console incoming URL when the tunnel changes; old outbound messages retain the callback URL they were created with. `scripts/whatsapp-subscription.ts` now prints these Twilio setup URLs and never calls Meta.

- `GET /whatsapp/webhook`: returns `{data:{provider:"twilio",incomingWebhook,statusCallback}}`; no merchant header or secrets.
- `POST /whatsapp/status`: accepts Twilio's form-urlencoded `AccountSid`, `MessageSid`, `MessageStatus`, optional `ErrorCode`, `ErrorMessage`, `ChannelStatusMessage` and other signed fields.
- `POST /whatsapp/webhook`: incoming `AccountSid`, `MessageSid`, `From=whatsapp:+...`, `To=whatsapp:+...`, `Body`, `NumMedia`. Returns empty TwiML `<Response></Response>` so acknowledgment sends no automatic reply.
- Both POSTs require `X-Twilio-Signature`, verified with Twilio's official SDK using the primary TWILIO_AUTH_TOKEN, all form parameters, and the configured public API_BASE_URL plus original request path/query. This works behind cloudflared without trusting Host or forwarded headers. AccountSid must match the configured account; incoming To must match the configured sender. Invalid signature/account/sender → 403; missing credentials → 503; invalid body → 400. Verification remains required in mock mode.
- Valid callbacks return 200 after durable local enqueue in `apps/api/.cache/whatsapp-webhooks`. A worker applies updates immediately, every 5 seconds and on startup. DB failures or callbacks arriving before the send transaction commits stay queued for retry. Preserve this directory until drained across restarts/deploys. Disk enqueue failure → 503 for provider retry.
- Twilio `SM...` Message SIDs are stored in existing `messages.wa_message_id` (legacy column name, no migration). `sent`, `delivered`, `read` map directly; `undelivered`, `failed`, `canceled` map to `failed`. Accepted/queued/sending progress never puts a message back in the application send queue. Duplicate callbacks are idempotent; late events cannot downgrade read/delivered status.
- All persisted delivery updates and full error details are audited transactionally with merchant scope. Incoming metadata and whether the body was `Hi` are logged/audited for matching customer/supplier phones, without storing arbitrary customer reply text in the audit.
- Socket.IO `message:status` keeps the existing fields and adds `provider:"twilio"`, `providerMessageId`. The old `wamid` event property is a compatibility alias for the SM SID. Proposal delivery also emits `proposal:updated`. Finished/undone proposals are not reopened by late callbacks.
- `GET /health` adds `whatsapp.provider:"twilio"`; `GET /health/full` adds `whatsappProvider:"twilio"` and `whatsappDelivery` with the latest real Twilio message, status and error. Historical Meta records remain in the database/audit but do not appear as the latest Twilio delivery. `accepted` means no final callback has arrived. Health checks only read the Twilio account; they never send a message and do not establish sender/recipient delivery readiness.
- `/demo/live` displays the Twilio delivery status and refreshes on `message:status`. Existing mobile screens keep using the same proposals/reminders API and socket invalidation.

Common errors: 63015 = recipient has not joined Sandbox; 63016 = outside 24-hour window; 63007 = invalid WhatsApp sender; 20003 = invalid Twilio authentication; 21608/572005 = trial recipient verification; 572002 = the configured From number is not assigned to that verified trial messaging recipient; 63051/63120 = sender/business account locked. For newer trial accounts, finish Console → Try out WhatsApp and use the WhatsApp-enabled sender shown for that recipient, rather than a number assigned to SMS/another product. Details are saved and shown in Hinglish.

The configuration helper removes duplicate blank Twilio keys that would otherwise override populated credentials later in `.env`, preserving an unambiguous existing value and the file's line endings. `scripts/smoke-messaging-workflow.ts` exercises an isolated merchant through approval, delayed dispatch, undo, offer/supplier queues, mock payment settlement, audited signed callbacks and socket events. `--live-probe` additionally attempts one real tester message after the mock checks; it requires an allowlisted DEMO_PHONES tester, restores the original runtime flags and removes only its own test merchant. It reports provider-level delivery blocks separately from application checks.

### Approval queue and undo

Executors queue a message with `send_at = now + SEND_DELAY_SECONDS` (default 20 seconds). The dispatcher runs every 5 seconds. Undo before dispatch cancels the message; undo after submission cannot recall a delivered WhatsApp message. Real sends still go only to DEMO_PHONES; all other numbers are mock-sent. Groq drafts wording with placeholders, code fills exact facts and Paytm links, and merchant edits remain the outgoing text. Twilio HTTP 201/SM SID means accepted; delivery is determined by status callbacks.

`scripts/smoke-whatsapp.ts` uses isolated temporary DB fixtures to check statuses, duplicates, ordering, merchant scoping and incoming Hi without sending messages. `scripts/whatsapp-report.ts --check-signature` sends an empty synthetic callback to test the running endpoint without inventing a delivery event.

References: [Twilio Messages API](https://www.twilio.com/docs/messaging/api/message-resource), [request signature validation](https://www.twilio.com/docs/usage/security), [Sandbox setup](https://www.twilio.com/docs/whatsapp/sandbox).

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

Types: `udhaar_reminder`, `payment_followup`, `restock_order`, `loan_nudge` (`winback_offer` is kept in backend code/DB but hidden from `GET /proposals`).
Statuses: `pending`, `approved`, `rejected`, `sent`, `done`, `failed`, `undone`, `won_back`.
Categories (`category` returned on every card): `stock_order` · `festive_restock` · `udhaar` · `payment`.
Proposals are deduplicated per customer/vendor + type while `pending` or `sent`.

Payload per type:

| type | payload |
| --- | --- |
| `udhaar_reminder` | `{ amount, message, link_url? }` |
| `payment_followup` | `{ amount, message, customerName?, link_url?, link_id?, transaction_id? }` |
| `winback_offer` | `{ offer_amount, message }` (`offer_amount` ≤ merchant `max_offer_amount`) |
| `restock_order` | `{ items: [{ item_id, name, qty, unit?, cost?, pack_size?, unit_cost? }], supplier?, estimated_cost?, total?, festival?, orderBy?, deliver_by?, message? }` (`festival = null` → `stock_order`; `festival` set → `festive_restock`) |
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

### `GET /proposals?status=pending|history&type=&category=stock_order|festive_restock|udhaar|payment&limit=50`

```json
{ "data": { "proposals": [
  {
    "id": "f63c…",
    "type": "udhaar_reminder",
    "category": "udhaar",
    "typeLabel": "उधार रिमाइंडर",
    "title": "Mohanlal Yadav को ₹3450 की याद दिलाएँ",
    "reason": "₹3450 बकाया है, याद दिलाने का समय",
    "status": "pending",
    "createdAt": "2026-11-26T14:17:00.000Z",
    "payload": {
      "messagePreview": "नमस्ते Mohanlal Yadav, …",
      "amount": 3450,
      "customerName": "Mohanlal Yadav"
    }
  }
] } }
```

`status=history` returns all non-pending proposals (`approved`, `rejected`, `sent`, `done`, `failed`, `undone`, `won_back`). `category` filters by `stock_order` · `festive_restock` · `udhaar` · `payment`. Each card continues to include `preview`, `priority`, `createdBy`, `customer`, `supplier`, `approvedAt`, `executedAt`, `undoableUntil`, and raw `payload` fields (`messagePreview`, `items`, `total`, `vendorName`, `amount`, `customerName`, `festival` when applicable). Pending ones are sorted by `priority` desc, then newest; otherwise newest first.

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
per item → status `sent`. The message: Groq words a short Hinglish template, code fills the numbered list and the delivery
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

The supplier delivered a `sent` order: runs shared `receiveStockInTx` per line (adds delivered `qty` to `stock.current_qty`, updates `avg_cost` / `last_cost` / `cost_price`, logs `stock_purchases` with `source: "restock_received"` + `price_history`, optionally updates `sell_price`), reduces `on_order_qty −= ordered_qty` (not below 0), marks proposal `done` (`payload.received`), writes audit `restock_received`, and emits `proposal:updated` + `stock:updated` + `inventory:updated`.

Body (optional `{}` for full ordered qtys at existing `unit_cost`/`last_cost`):

```json
{ "items": [ { "itemId": "4d7a…", "qty": 13, "unitCost": 165, "newSellPrice": 195 } ] }
```

```json
{ "data": {
  "proposal": { "…card…": "…", "status": "done" },
  "stock": [ { "itemId": "4d7a…", "name": "Safed Til (1kg)", "currentQty": 16, "onOrderQty": 0 } ],
  "purchases": [ { "purchase": { "id": "…", "unitCost": 165 }, "pricing": { "oldCost": 160, "newCost": 165, "newAvgCost": 164.06 } } ]
} }
```

Errors: `404 NOT_FOUND`, `400 NOT_RESTOCK`, `400 ABOVE_MRP`, `409 ALREADY_RECEIVED`, `409 NOT_SENT` (still pending / undone / failed).

---

## Stock batches & clearance offers

Every stock-up (`POST /inventory/receive`, voice "maal aaya", restock received) gets a **batch**: code
`B-<yymmdd>-<4 letters>-<n>` (e.g. `B-261129-MAGG-1`), qty, unit cost, received date (table `stock_batches`,
filled by a DB trigger on `stock_purchases`, migration 015; undoing the purchase removes the batch).
What is still on the shelf is **FIFO** from the live stock: the oldest units sell first, so the stock is
made of the newest batches. Stock from before batch tracking is one **opening** batch (`OPEN-<4 letters>`,
`opening: true`) dated at the item's last sale (conservative), at the item's average cost.

**Clearance offer** (engine: `services/clearance/engine.ts`, unit tests): units on the shelf **≥ 30 days** get
10% off (30–44 d), 15% (45–59 d), 20% (60+ d) off the selling price (capped at MRP), rounded down to the item's
price step, **never below cost + 2%** (no offer if that leaves no discount). Only the aged units count.
Recipients (max 5): opted-in customers with a phone who bought the item, then its category, in the last 180
days; then the most regular customers (visits in 60 days). Nobody contacted in the last 2 days.
The `clearanceScan` job (11:00 IST and every scan-all) proposes; nothing is sent before approval.

### `GET /inventory/batches[?itemId=]`

```json
{ "data": { "items": [ {
  "itemId": "…", "name": "Oats (500g)", "unit": "pack", "stock": 18, "sellPrice": 185,
  "oldestAgeDays": 35, "valueAtCost": 2700,
  "batches": [ { "batchCode": "OPEN-OATS", "opening": true, "receivedAt": "2026-10-25T…", "ageDays": 35,
                 "qty": 18, "remaining": 18, "unitCost": 150, "valueAtCost": 2700 } ]
} ] } }
```

`batches` are oldest first; `remaining` = units of that batch still on the shelf.

### `GET /clearance`

```json
{ "data": {
  "rules": { "minAgeDays": 30, "tiers": [ { "minAge": 60, "pct": 20 }, { "minAge": 45, "pct": 15 }, { "minAge": 30, "pct": 10 } ], "minMarginPct": 2, "minQty": 1 },
  "candidates": [ {
    "itemId": "…", "name": "Olive Oil (1L)", "unit": "bottle", "stock": 9,
    "offer": { "agedQty": 9, "oldestAgeDays": 36, "unitCost": 720, "sellPrice": 850, "offerPrice": 765,
               "discountPct": 10, "minPrice": 735, "stockValueAtCost": 6480, "recoverAtOffer": 6885,
               "marginPerUnitAtOffer": 45, "daysToSellAtCurrentPace": null, "agedBatches": [ … ] },
    "recipients": 5, "pendingProposalId": null
  } ]
} }
```

Read-only. Sorted by cash tied up (`stockValueAtCost`).

### `POST /clearance/propose` → `201`

Body `{}` (every aged item) or `{ "itemIds": ["…"] }`. Creates one pending **`clearance_offer`** proposal per item
(an existing pending one is refreshed; an approved / sent-in-the-last-7-days one is skipped):

```json
{ "data": { "created": [ <ProposalView> ], "updated": [], "skipped": [ { "itemId": "…", "name": "…", "reason": "no aged stock" } ] } }
```

`clearance_offer` proposal: `category: "clearance"`, `typeLabel: "पुराना स्टॉक ऑफ़र"`,
title `"Oats (500g) ₹166 में — 5 ग्राहकों को ऑफ़र भेजें"`, reason `"Oats (500g): 18 pack 35 din se shelf par, ₹2,700 ka maal atka hai"`.
Payload: `item_id, name, unit, sell_price, offer_price, discount_pct, min_price, unit_cost, aged_qty, oldest_age_days,
stock_value_at_cost, recover_at_offer, margin_per_unit_at_offer, batches[], valid_days (7), recipients[{ customer_id, name, language, why: "bought_item"|"bought_category"|"regular" }], message`.
`preview.message` is the generic text (`"Namaste ji, Sharma Kirana Store mein Oats (500g) par khaas chhoot: ₹185 ki jagah sirf ₹166 (10% off), 7 din tak. Zaroor aaiye! 🙏"`);
on approve each customer gets it with their name, in their language (hi / mr / en).
Edits on approve: `message` (sent as is to everyone) and `offerPrice` (`400 OFFER_BELOW_COST` under `min_price`,
`400 OFFER_NOT_DISCOUNT` at or above `sell_price`). Approve → one queued WhatsApp per recipient (`SEND_DELAY_SECONDS`
grace) → `sent`; undo within the grace period cancels all of them ("Message roka gaya, kuch nahi bheja").
The selling price of the item is **not** changed: the customer shows the message at the counter.
`GET /proposals?category=clearance` lists them.

## Evening briefing

**Every number is computed in code** by the services the other screens use, so the briefing never disagrees with them:
sales / change / payments / pending suggestions = `GET /home/summary`, old dues = `GET /khata` rows with `daysOverdue > 15`,
restock = the restock engine (`GET /restock`). The LLM only words the spoken text (`apps/api/src/services/briefing/`).

| fact | source |
| --- | --- |
| today's sales + % vs the same weekday last week (same time of day) | home summary |
| top item | highest revenue today in `item_sales` (qty × sale price); none today → last 7 days ("इस हफ़्ते") |
| **old dues** ("पुराना उधार / Old dues", never "total due") | Σ balance of customers with `daysOverdue > 15` + their count (₹6,750 · 3 after a fresh seed: Deepak, Sunita, Mohanlal) |
| payments today, pending suggestions | home summary |
| `tomorrowAction` (first match wins) | **a)** a restock line with `orderBy` ≤ 3 days away → "Order {item} {qty} {unit}", `restock` · **b)** highest-priority pending proposal → its card title, `suggestions` · **c)** oldest overdue customer → "Remind {name} (₹{balance})", `khata` · else "All good", `home` |

Spoken text: Groq writes ≤ 4 short Hindi (Devanagari) sentences with placeholders `{{sales}} {{change}} {{topItem}} {{udhaar}} {{action}}`
that code fills in. A template with a digit, a weekday / month name, an unknown or missing placeholder (`sales`, `udhaar`, `action` are
required), more than 4 sentences or more than 360 characters is rejected → fixed template (also on LLM errors / rate limit and with
`MOCK_LLM`). The filled text stays far under Sarvam's 2,500-character limit per TTS request (bulbul:v3), so it is synthesised in one call.

**Cache:** one row per merchant + IST date in `briefings` (text + `facts` JSON). `GET /briefing/today` returns it unless `?refresh=true`;
during shop hours (07:00–22:00 IST) a row older than **30 minutes** is rebuilt automatically. Job `briefing` (21:00 IST) rebuilds it, stores
the audio and emits socket **`briefing:ready`** `{ date, tomorrowAction, audioAvailable }`.

### `GET /briefing/today?refresh=true|false`

`points` (4–5 cards): `icon` is one of `sales` · `udhaar` · `recovered` · `regulars` · `stock` · `festival`. `tomorrowAction.navigateTo`
is one of `home` · `khata` · `suggestions` · `stock` · `restock` · `regulars` · `loan`. `audioAvailable` false → speak `text` on-device.

```json
{ "data": {
  "date": "2026-11-28",
  "text": "नमस्ते, आज की बिक्री 8,450 रुपये रही, पिछले हफ़्ते इसी दिन से 12 प्रतिशत ज़्यादा। सबसे ज़्यादा कमाई Doodh से हुई। पुराना उधार 6,750 रुपये वसूलना बाकी है। कल का काम: Deepak Tiwari को 2,100 रुपये की याद दिलाएँ।",
  "points": [
    { "icon": "sales", "labelHi": "आज की बिक्री", "labelEn": "Today's sales", "value": "₹8,450 · +12%" },
    { "icon": "sales", "labelHi": "आज के पेमेंट", "labelEn": "Payments today", "value": "40" },
    { "icon": "stock", "labelHi": "आज सबसे ज़्यादा कमाई", "labelEn": "Top item today", "value": "Doodh (Milk, 500ml) · ₹1,302" },
    { "icon": "udhaar", "labelHi": "पुराना उधार (15+ दिन)", "labelEn": "Old dues (15+ days)", "value": "₹6,750 · 3 ग्राहक" },
    { "icon": "regulars", "labelHi": "AI सुझाव बाकी", "labelEn": "Pending suggestions", "value": "0" }
  ],
  "tomorrowAction": { "textHi": "Deepak Tiwari को याद दिलाएँ (₹2,100)", "textEn": "Remind Deepak Tiwari (₹2,100)", "navigateTo": "khata" },
  "audioAvailable": true
} }
```

(Demo shop after `npm run seed -- --reset`; the wording differs when Groq writes it.)

### `GET /briefing/today/audio`

Sarvam TTS (`bulbul:v3`, hi-IN) of today's `text`. Made once per text, stored in the private Supabase Storage bucket **`briefings`**
(created automatically; `briefings.audio_url = "supabase://briefings/<merchant>/<file>.mp3"`), fallback `apps/api/.cache/briefings/` (gitignored).
Later calls return the stored file (`cached: true`). A rebuilt briefing with different text gets new audio.

```json
{ "data": { "audioBase64": "<base64 mp3>", "mimeType": "audio/mpeg", "cached": false } }
```

`MOCK_VOICE=true` → `{ "audioBase64": null, "mimeType": null, "cached": false }`: speak `text` on-device. Error: `502 TTS_FAILED`.

---

## Loan readiness

A **transparent scorecard** (`apps/api/src/services/loanScore/`, pure + unit-tested), no LLM. Each factor earns points from fixed bands;
**score = sum of the points**. Computed from **SUCCESS payments** per IST day and the khata's overdue udhaar. Saved to `loan_scores`
(features, points, what-if) and reused for **1 hour** (`?refresh=true` recomputes).

| factor (max) | feature | points (first band that matches) |
| --- | --- | --- |
| Monthly UPI income (25) | `avgMonthlyIncome` = mean of the last 6 full months | ≥ ₹3,00,000 → 25 · ≥ 2,00,000 → 20 · ≥ 1,00,000 → 15 · ≥ 50,000 → 10 · ≥ 20,000 → 5 |
| Steady sales (25) | `steadiness` = 1 − coefficient of variation of the last 26 weekly totals, clamped 0–1 | ≥ 0.9 → 25 · ≥ 0.8 → 20 · ≥ 0.7 → 15 · ≥ 0.55 → 10 · ≥ 0.4 → 5 |
| Sales growth (15) | last 3 full months vs the 3 before, % | ≥ 10 → 15 · ≥ 5 → 12 · ≥ 0 → 9 · ≥ −5 → 6 · ≥ −15 → 3 |
| Active days (20) | share of the last 90 days with ≥ 1 payment | ≥ 95% → 20 · ≥ 85% → 16 · ≥ 70% → 12 · ≥ 50% → 8 · ≥ 30% → 4 |
| Old udhaar (15) | `udhaarRisk` = overdue udhaar (`daysOverdue > 15`) ÷ avgMonthlyIncome; less risk = more points | ≤ 1% → 15 · ≤ 3% → 12 · ≤ 5% → 9 · ≤ 10% → 6 · ≤ 20% → 3 |

- `label`: ≥ 75 `Excellent` ("बहुत अच्छा", Bahut accha) · 60–74 `Good` ("अच्छा") · 45–59 `Fair` ("ठीक") · < 45 `Weak` ("सुधार चाहिए").
- Factor `level` by share of its max points: ≥ 75% `high` · ≥ 40% `medium` · else `low`. `explanation` is plain Hinglish and ends with the
  points, e.g. "6 mahine se UPI bikri steady hai (20/25 ank)".
- `eligibleAmount` = avgMonthlyIncome × score/100 × 0.8, rounded **down** to ₹5,000, capped at ₹5,00,000.
  **Disclaimer (show it under the amount): "Indicative estimate, not a loan offer."**
- `tip` (what-if): starting with the weakest factor (lowest share of its max points; ties → udhaar, active days, steadiness, growth, income),
  one realistic improvement is applied (collect all overdue udhaar · steadiness +10 points · active days +10% · growth +5% · income +10%) and
  the **scorecard is re-run**; the first one that raises the score becomes the tip, with the exact re-computed gain.
- `monthlyIncome` = last **12** IST calendar months of Paytm collections, oldest first; the current month is month-to-date.

**Fairness:** only the shop's own cash-flow data (its payments and khata dues) is used. No name, gender, religion, caste, location, phone
number or any other personal attribute goes into the score.

### `GET /loan-score?refresh=true|false`

```json
{ "data": {
  "score": 87, "label": "Excellent", "labelHi": "बहुत अच्छा", "eligibleAmount": 195000,
  "factors": [
    { "name": "Monthly UPI income", "nameHi": "महीने की UPI आमदनी", "value": "₹2,86,281/mahina", "level": "high", "explanation": "Pichhle 6 mahine mein ausat ₹2,86,281 mahina Paytm/UPI par aaya (20/25 ank)" },
    { "name": "Steady sales", "nameHi": "स्थिर बिक्री", "value": "81%", "level": "high", "explanation": "6 mahine se UPI bikri steady hai (20/25 ank)" },
    { "name": "Sales growth", "nameHi": "बिक्री में बढ़त", "value": "+11.9%", "level": "high", "explanation": "Pichhle 3 mahine ki bikri usse pehle ke 3 mahine se 11.9% zyada (15/15 ank)" },
    { "name": "Active days", "nameHi": "रोज़ का कारोबार", "value": "90/90 din", "level": "high", "explanation": "Pichhle 90 mein se 90 din payment aaya (20/20 ank)" },
    { "name": "Old udhaar", "nameHi": "पुराना उधार", "value": "₹6,750 (2% aamdani)", "level": "high", "explanation": "₹6,750 udhaar 15 din se purana hai, mahine ki aamdani ka 2% (12/15 ank)" }
  ],
  "monthlyIncome": [ { "month": "2025-12", "amount": 291840 }, "…", { "month": "2026-11", "amount": 262310 } ],
  "tip": "₹6,750 purana udhaar vasool karein — score +3 ho sakta hai."
} }
```

(Demo shop after a fresh seed; `monthlyIncome` amounts abbreviated.)

---

## Detection jobs + dev tools

Jobs only **propose** (pending); nothing is sent until the merchant approves. node-cron, Asia/Kolkata, every merchant.

| job | when | does |
| --- | --- | --- |
| `restockScan` | daily 09:00 + 15 min `scan-all` | regular low stock → ONE pending/sent `restock_order` per vendor (`payload.festival = null`, category `stock_order`); festival engine lines → ONE pending/sent `restock_order` per vendor (`payload.festival` set, category `festive_restock`). |
| `udhaarScan` | daily 10:00 + 15 min `scan-all` | balance > 0, `daysOverdue` > 15, opted in with a phone, not contacted in 7 days, no pending / recently sent reminder → `udhaar_reminder`. Priority = balance × daysOverdue. Reason "₹1,200 baaki, 18 din se" (+ " — sabse purana" only for the shop's oldest due); `payload.reasonEn` in English. |
| `paymentScan` | 15 min `scan-all` | unpaid payment links > 24 h or recent `FAILED` transactions → `payment_followup` (deduped while pending/sent). |
| `scan-all` | every 15 min (`*/15 * * * *`) | runs `restockScan`, `udhaarScan`, and `paymentScan` across all merchants. Also `POST /dev/jobs/scan-all/run`. |
| `regularsScan` | daily 18:00 | rows from `lapsed_regulars()` → `winback_offer` (code kept; hidden from `GET /proposals`). |
| `briefing` | daily 21:00 | not a detection job: rebuilds today's [evening briefing](#evening-briefing) + its audio, emits `briefing:ready`. Proposes nothing. |

Dev routes: mounted when `NODE_ENV != production`, or in production only with `DEMO_MODE=true` (else `404`). **Every
`/dev/*` request needs header `x-admin-token: <DEV_ADMIN_TOKEN>`**: missing/wrong → `401 ADMIN_TOKEN_REQUIRED`,
`DEV_ADMIN_TOKEN` not set in apps/api/.env → `503 DEV_ADMIN_TOKEN_MISSING` (`npm run demo:prepare` creates one; the API
hot-reloads it). Response shapes are unchanged.

### `GET /dev/mode` · `POST /dev/mode` (panic switches)

Flip the mock flags at runtime, no restart. Overrides live in memory until the API restarts; then `.env` applies again.
Body (all optional, unknown keys → `400`): `{ "mockPaytm"?: true, "mockWhatsapp"?: true, "mockVoice"?: false, "mockLlm"?: true }`.
`GET` returns the same shape without `changed`. CLI: `npm run mode -- paytm=mock` (`whatsapp=`, `voice=`, `llm=`, `reset`).

```json
{ "data": {
  "flags":   { "mockPaytm": true,  "mockWhatsapp": true, "mockVoice": false, "mockLlm": false },
  "envFile": { "mockPaytm": false, "mockWhatsapp": true, "mockVoice": false, "mockLlm": false },
  "overridden": ["mockPaytm"], "changed": ["mockPaytm"],
  "note": "Overrides live in memory until the API restarts; then apps/api/.env applies again."
} }
```

### `POST /dev/jobs/:name/run` (`restockScan` | `udhaarScan` | `regularsScan` | `briefing`)

Runs the job now for this merchant.

```json
{ "data": { "job": "udhaarScan", "created": 3, "proposalIds": ["…", "…", "…"],
            "customers": ["Deepak Tiwari", "Mohanlal Yadav", "Sunita Devi"], "skipped": [] } }
```

`regularsScan` returns `skipped` as a number (customers that already had an active offer). `restockScan` returns
`{ job, created, updated, proposalIds, festival: { name, orderBy, due } | null, lowStock: ["Sunflower Oil (1L)"] }`. `briefing` returns
`{ job, date, text, tomorrowAction, audio: "stored" | "none" | "failed" }`. Error: `404 UNKNOWN_JOB`.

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
Actions: `proposal_created`, `proposal_approved`, `proposal_rejected`, `proposal_executed`, `proposal_execution_failed`, `proposal_undone`, `khata_entry_created`, `khata_entry_undone`, `customer_created`, `proposal_won_back`, `message_queued`, `message_sent`, `message_failed`, `message_cancelled`, `payment_link_created`, `payment_link_cancelled`, `payment_received`, `briefing_generated`, `briefing_audio_saved`, `loan_score_computed`. (`proposal_created` has actor `merchant` when the merchant tapped "Yaad dilao".)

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

Flow: audio → Sarvam STT (`saaras:v4`, mode `codemix`) → intent (Groq `generateJson`, raced against a rule
parser) → existing services (**read-only**) → reply template (hi / mr / en) → Sarvam TTS (`bulbul:v3`, MP3).
Upload types are normalised first (Expo's `audio/m4a` → `audio/x-m4a`, which Sarvam accepts; `application/octet-stream` → guessed from the file name). Formats Sarvam doesn't list (e.g. CAF) are converted with ffmpeg to 16 kHz mono WAV before upload, and if Sarvam still rejects a file (400) it is converted and retried once (`sttConverted: true`). Max 30 s of audio, 5 MB upload.

Latency: STT timeout 6 s, Groq 4 s (2 s when the rules already matched), TTS 2.5 s inside /voice/command (slower → no audio, `ttsError` set, speak `replyText` on-device) and 5 s for /voice/tts. Fixed replies are pre-generated at startup (TTS cache); replies whose speech is over 90 characters get no server audio (`ttsSkipped: "too_long"`, speak `replyText` on-device). Measured on the demo data: average 2.0 s, max 2.9 s per command.

Intent sources: Groq answers when it is fast. If the rule parser already recognised the phrase, Groq gets at most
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
| `briefing` | `navigate` | The first 2 sentences of today's briefing `text` (Hindi; the cached briefing, else the fixed template without Groq so the reply stays fast). Fallback "Aaj ka hisaab khol raha hoon." | `briefing` |
| `inventory_cash_sale` | `inventory_cash_sale` (`draft: { items: [{ itemId, name, qty, unit, lineTotal }], amount }`, `save`) | `"2 kilo Safed Til aur 1 pouch Sunflower Oil ₹455 cash mein likhun?"` | — |
| `stock_query` | `stock_query` (`items: [{ itemId, name, stock, unit, status }]`) | `"Safed Til abhi 3 kg bacha hai."` | — |
| `stock_adjust` | `stock_adjust_draft` (`item: { itemId, name, currentStock, targetStock, delta, unit }`, `save`) | `"Safed Til ka stock 20 kg karun? (abhi 3 kg hai)"` | — |
| `price_update` | `draft` (`draft.type: "price_update"`, `preview: { itemId, itemName, unit, oldSellPrice, newSellPrice, mrp, cost, marginPct }`, editable `newSellPrice`, warning if below cost) · `needs_input` (`missing: "item" \| "amount"`) · `blocked` (above MRP) | `"Maggi Noodles (70g) ka rate ₹14 se ₹13/packet karun?"`. Saved only on "haan" / draft confirm (`updateItemSellPrice`, audit + price_history); "wapas karo" restores the old rate. Also relative: "tel ka bhav 10 rupaye badha do". | — |
| `udhaar_reminder` | `reminder_draft` (`customer: { customerId, name }`, `balance`, `daysOverdue`, `candidates`); no dues → `khata_balance`; no phone → `unknown` | `"Vedant Patil ko ₹450 ka WhatsApp reminder bhejun?"` (the app sends with `POST /khata/:customerId/remind` after "haan") | — |
| `ask` | `ask` (`answer`, `sources: [{ type, title }]`) | Concise shop-data grounded answer | — |
| `unknown` | `unknown` | "Maaf kijiye, samajh nahi aaya. Dobara boliye." | — |

**Conversation context.** Send the `sessionId` from the previous response with every command (the session
lives 10 min after the last command). The server keeps the last 6 turns (`agent_sessions.history`, migration 014)
and gives the LLM: recent turns, the item / customer being talked about, the open draft or question, offered
suggestions, `context.screen`, and shop items / customers matching the words spoken. So follow-ups work:
"Maggi ka rate kya hai" → "isko 13 kar do" → "nahi 13.50" (corrects the same draft) → "haan" → "wapas karo";
"Deepak ka kitna baaki hai" → "usko reminder bhej do" (Deepak only; "sabko" still means everyone).
When Groq is slow or out, the rule parser fills "isko / uska" and short follow-ups ("15 kar do") from the same history.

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

---

## Merchant

### `GET /merchant`

```json
{ "data": { "id": "aa396511-…", "shopName": "Sharma Kirana Store", "ownerName": "Ramesh Sharma", "phone": "919876543210", "language": "hi" } }
```

### `PATCH /merchant`

Body (all optional, validated): `{ "shopName"?: "…", "ownerName"?: "…", "phone"?: "…" | null, "language"?: "hi" | "mr" | "en" }`.
Returns updated `{ id, shopName, ownerName, phone, language }`.

---

## Dashboard & Summary

### `GET /dashboard/today`

Today's sales = UPI + cash (`transactions.status = 'SUCCESS'`, not undone).

```json
{ "data": {
  "sales": { "total": 8450, "upi": 8450, "cash": 0, "count": 40, "changePct": 12 },
  "inventory": { "items": 16, "low": 4, "dead": 2, "lowItems": [ { "id": "…", "name": "Safed Til (1kg)", "stock": 3, "unit": "kg" } ] },
  "vendors": { "count": 2 },
  "khata": { "totalDue": 14050, "overdueCount": 3 }
} }
```

### `GET /summary/today[?refresh=true]`

RAG-backed daily summary (`summarize today's sales, best items, dues to collect, one action for tomorrow`), cached for 30 minutes (`briefings` table). Also runs automatically at 19:00 `Asia/Kolkata` CRON (saves to `briefings`, emits `summary:ready`, and sends WhatsApp text to `merchants.phone` when allowlisted).

```json
{ "data": {
  "date": "2026-11-29",
  "text": "नमस्ते, आज की बिक्री 8,450 रुपये रही…",
  "points": [ { "labelHi": "आज की बिक्री", "labelEn": "Today's sales", "value": "₹8,450 · +12%" } ],
  "generatedAt": "2026-11-29T05:30:00.000Z"
} }
```

### `GET /summary/today/audio`

Returns `{ "data": { "audioBase64": "<base64 mp3>", "mimeType": "audio/mpeg" } }` synthesized with ElevenLabs rich model (fallback Sarvam).

---

## Vendors

### `GET /vendors`

```json
{ "data": { "vendors": [
  { "id": "eeae…", "name": "Gupta Traders", "phone": "919800000001", "language": "hi", "leadDays": 2, "itemCount": 8 }
] } }
```

### `POST /vendors` → `201`

Body: `{ "name": "Gupta Traders", "phone"?: "9876543210", "language"?: "hi"|"mr"|"en", "leadDays"?: 2 }`.
Returns `{ id, name, phone, language, leadDays, itemCount }`.

### `PATCH /vendors/:id`

Body (all optional): `{ "name"?, "phone"?, "language"?, "leadDays"? }`.
Returns `{ id, name, phone, language, leadDays, itemCount }`.

### `DELETE /vendors/:id`

Soft-deletes (`archived = true`) when the vendor has linked items/orders, else deletes the row.
Returns `{ "data": { "deleted": true, "soft": true } }`.

---

## Inventory & Cash Sales

### `GET /inventory?search=&filter=all|low|dead&category=`

- `low` = `stock < dailyAvg × (vendor leadDays + 3)` (vendor `leadDays` defaults to 2 if unlinked)
- `dead` = 0 sales in the last 30 days
- Includes weighted `avgCost`, `lastCost`, `mrp`, `priceRoundTo`, `marginPct`, `costTrend` (`"up" | "down" | "flat"`), and `costChangePct` from the latest non-undone purchase.
- Excludes archived items.

```json
{ "data": {
  "items": [
    { "id": "3203…", "name": "Safed Til (1kg)", "category": "til", "unit": "kg", "packSize": 1,
      "costPrice": 160, "avgCost": 160, "lastCost": 160, "sellPrice": 190, "mrp": null, "priceRoundTo": 1,
      "marginPct": 15.8, "costTrend": "flat", "costChangePct": null,
      "vendorId": "eeae…", "vendorName": "Gupta Traders",
      "stock": 3, "status": "low", "dailyAvg": 0.5 }
  ],
  "categories": ["eggs", "gud", "oil", "til"]
} }
```

### `POST /inventory/items` → `201`

Body: `{ "name", "category", "unit"?: "kg", "packSize"?: 1, "costPrice"?: number|null, "sellPrice"?: number|null, "mrp"?: number|null, "priceRoundTo"?: 1, "vendorId"?: uuid|null, "stock"?: 0 }`.
Returns full `InventoryItemView` (initializes `avgCost`/`lastCost` from `costPrice`). Rejects `sellPrice > mrp` (`400 ABOVE_MRP`). Emits `inventory:updated`.

### `PATCH /inventory/items/:id`

Body (all optional): `{ "name"?, "category"?, "unit"?, "packSize"?, "costPrice"?, "sellPrice"?, "mrp"?, "priceRoundTo"?, "vendorId"? }`.
Records `price_history` on manual cost/sell edits. Rejects `sellPrice > mrp` (`400 ABOVE_MRP`). Returns item. Emits `inventory:updated`.

### `DELETE /inventory/items/:id`

Soft-deletes (`archived = true`). Returns `{ "data": { "deleted": true } }`. Emits `inventory:updated`.

### `POST /inventory/adjust`

Body: `{ "itemId": "<uuid>", "delta": 10, "reason": "restock" | "correction" }`.
Returns updated item. Emits `inventory:updated`.

### `POST /inventory/receive/preview`

Pure deterministic pricing preview (no DB write). Used by voice drafts and receive modals.

Body: `{ "itemId": "<uuid>", "qty": 10, "unitCost"?: 54, "vendorId"?: uuid|null, "newSellPrice"?: 65 }`.

```json
{ "data": {
  "item": { "…InventoryItemView…": "…" },
  "qty": 10,
  "unitCost": 54,
  "totalCost": 540,
  "pricing": {
    "oldCost": 48,
    "newCost": 54,
    "changePct": 12.5,
    "oldAvgCost": 48,
    "newAvgCost": 52,
    "oldSellPrice": 60,
    "oldMarginPct": 20,
    "newMarginPct": 13.3,
    "suggestedSellPrice": 65,
    "suggestedMarginPct": 20,
    "capped": false,
    "mrp": null,
    "roundTo": 1,
    "flags": { "bigJump": false, "marginDrop": true, "priceDown": false }
  }
} }
```

### `POST /inventory/receive` → `201`

Receives stock at purchase cost: inserts `stock_purchases` (with rollback snapshots), adds `qty` to `stock.current_qty`, updates `items.{avg_cost, last_cost, cost_price}` (and `sell_price` if `newSellPrice` given), writes `price_history` + `audit_log`, emits `inventory:updated`, and schedules RAG reindex. Past `item_sales.unit_price` rows remain immutable.

Body: `{ "itemId": "<uuid>", "qty": 10, "unitCost"?: 54, "vendorId"?: uuid|null, "newSellPrice"?: 65 }`.
Returns `{ "data": { "item", "purchase", "pricing" } }`. Errors: `404`, `400 UNIT_COST_REQUIRED`, `400 ABOVE_MRP`, `400 VENDOR_NOT_FOUND`.

### `POST /inventory/receive/:purchaseId/undo`

Allowed within **10 minutes**. Subtracts `qty` (blocks with `400 INSUFFICIENT_STOCK` if already sold), restores `avg_cost`, `last_cost`, `cost_price`, and `sell_price` (when set by this receive), deletes linked `price_history` rows, marks `stock_purchases.undone = true`, writes `audit_log`, emits `inventory:updated`, and schedules RAG reindex.
Returns `{ "data": { "undone": true, "item" } }`. Errors: `404`, `409 ALREADY_UNDONE`, `409 UNDO_WINDOW_EXPIRED`.

### `PATCH /inventory/items/:id/sell-price`

Updates `items.sell_price` directly (enforcing `sellPrice <= mrp` when `mrp` is set), logs `price_history` (`field: "sell"`) + `audit_log`, emits `inventory:updated`, and schedules RAG reindex.
Body: `{ "sellPrice": 65, "reason"?: "manual_item_detail" }`. Returns updated `InventoryItemView`.

### `GET /inventory/items/:id/price-history`

Returns `{ "data": { "item", "history": PriceHistoryEntry[], "purchases": StockPurchaseView[] } }` (chronological price change log + non-undone purchases).

### `POST /inventory/cash-sale` → `201`

Body: `{ "items": [ { "itemId": "<uuid>", "qty": 2 } ] }`.
Runs in one DB transaction: inserts one `transactions` row (`source: "cash"`, `amount = sum(sell_price × qty)`), inserts `item_sales` rows, decrements `stock.current_qty`, writes `audit_log`, emits `inventory:updated`.

```json
{ "data": {
  "saleId": "9a1c…",
  "amount": 380,
  "items": [ { "itemId": "3203…", "name": "Safed Til (1kg)", "qty": 2, "unit": "kg", "lineTotal": 380, "newStock": 1 } ]
} }
```

### `POST /inventory/cash-sale/:saleId/undo`

Allowed within **10 minutes**. Reverses the transaction (`undone = true`), deletes its `item_sales` rows, restores `stock.current_qty`, writes `audit_log`, emits `inventory:updated`.

```json
{ "data": { "undone": true } }
```

---

## Assistant

### `POST /assistant/ask`

Retrieves top-8 merchant-scoped `rag_documents` by keyword search (Devanagari questions also search their Latin transliteration; embeddings are off because Groq has no embeddings API, so pgvector `match_rag_documents` is unused), injects a fresh SQL exact-facts block, and answers in short Devanagari Hindi with optional ElevenLabs audio (`voice/command` `"ask"` and `"sales_query"` share this pipeline).

Body: `{ "question": "Aaj kitna udhaar baaki hai?" }`.

```json
{ "data": {
  "answer": "अभी कुल ₹14,050 उधार 10 ग्राहकों पर बाकी है…",
  "audioBase64": "<base64 mp3>",
  "sources": [ { "type": "khata_summary", "title": "Khata & Udhaar Summary" } ]
} }
```
