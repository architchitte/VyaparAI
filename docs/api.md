# VyaparAI API

Base URL: `http://localhost:4000` (on a phone: the LAN URL the API prints at startup, e.g. `http://192.168.1.10:4000`).
The server listens on `0.0.0.0` with CORS enabled.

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

`200` when the database answers, `503` otherwise.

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
  "config": { "supabase": true, "llm": "live", "voice": "live", "paytm": "mock", "whatsapp": "mock" }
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

### Real-time (Socket.IO, same port)

```js
import { io } from "socket.io-client";
const socket = io(API_BASE_URL, { query: { merchantId } }); // joins room merchant:<id> (default DEMO_MERCHANT_ID)
socket.on("payment:new", (e) => …);
```

| event | payload |
| --- | --- |
| `payment:new` | `{ transaction: <payment as in /transactions>, displayName, minutesAgo, verified: true, purpose }` |
| `payment:failed` / `payment:pending` | same shape |
| `khata:updated` | `{ customerId, customerName?, balance, entryId, source?: "auto" \| "voice" \| "manual", undone?: true }` (also after POST /khata/entries and undo) |
| `proposal:updated` | `{ proposalId, status }` (e.g. `won_back` after an offer link is paid) |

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

`lastReminderAt` = latest executed `udhaar_reminder` proposal for that customer (or `null`).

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
| `restock_order` | `{ items: [{ item_id, name, qty, unit?, cost? }], supplier?, estimated_cost?, message? }` |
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

All edits optional; unknown fields → `400`. `offerAmount` only on `winback_offer` and ≤ `max_offer_amount` (the ₹ amount in the message is updated too, unless you send a new message). `items` only on `restock_order`: qty `0` removes a line, costs are recalculated.

```json
{ "data": {
  "proposal": { "…card…": "…", "status": "sent", "approvedAt": "…", "executedAt": "…", "undoableUntil": "…" },
  "execution": { "status": "sent", "details": { "stub": true, "channel": "whatsapp", "offer_amount": 15 } }
} }
```

Errors: `409 PROPOSAL_NOT_PENDING`, `400 OFFER_TOO_HIGH`, `400 EDIT_NOT_ALLOWED`, `400 UNKNOWN_ITEM`, `400 EMPTY_ORDER`, `502 EXECUTION_FAILED` (proposal is then `failed`).

### `POST /proposals/:id/reject`

```json
{ "reason": "Ye roz aate hain" }
```

→ `{ "data": <card with status "rejected"> }`. Error: `409 PROPOSAL_NOT_PENDING`.

### `POST /proposals/:id/undo`

Only for `sent` / `done`, within 10 minutes of execution. Calls the executor's `undo()`.

```json
{ "data": { "proposal": { "…": "…", "status": "undone" }, "undo": { "details": { "stub": true, "cancelled": "whatsapp_message" } } } }
```

Errors: `409 ALREADY_UNDONE`, `409 NOT_UNDOABLE`, `409 UNDO_WINDOW_EXPIRED`.

### `POST /dev/proposals/test` (only when `NODE_ENV != production`) → `201`

Creates a pending test `winback_offer` (no customer, `payload.test = true`). Body optional: `{ "offerAmount": 10 }`.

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
Actions: `proposal_created`, `proposal_approved`, `proposal_rejected`, `proposal_executed`, `proposal_execution_failed`, `proposal_undone`, `khata_entry_created`, `khata_entry_undone`, `customer_created`.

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
| `restock_query` | `navigate` | "Kal ke liye mangwane ki list khol raha hoon." | `restock` |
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
