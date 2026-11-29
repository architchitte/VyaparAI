# VyaparAI mobile app

The Expo SDK 58 app lives in `apps/mobile`. It opens in Expo Go on a phone and uses the API documented in [api.md](api.md). Navigation (U-A): three tabs, **Home** (voice agent), **Speak** (raised mic, starts listening on Home) and **Dashboard** (sales, live payments, quick links). Khata, Suggestions, Inventory, Item Detail (`/item/[id]`), Vendors, Profile, Restock, Payment check and Customer ledger are stack routes with a back arrow.

## Home voice agent (U-A)

- `src/voice/VoiceAgentProvider.tsx`: one shared voice session (`useVoiceAgent`: status idle / listening / thinking / speaking, mic level, results feed, snackbar). Recording + `POST /voice/command` logic moved here from the old Speak screen.
- `AgentOrb` (react-native-reanimated + react-native-svg): breathes when idle, scales with mic metering, rotating gradient ring while thinking, pulses while the reply plays.
- Feed cards (newest first): user bubble, AI reply (replay), khata draft (confirm / edit / cancel + undo snackbar), payment check, cash-sale draft (`inventory_cash_sale` → editable qty → `POST /inventory/cash-sale` → Undo → `POST /inventory/cash-sale/:saleId/undo`), stock-receive draft (`stock_receive` → purchase cost arrow + `%`, weighted avg cost, old→new margin, bigJump warning, toggle `"Selling rate badlo ₹…" / "Purana ₹… rakho"`, editable qty/rate/sell price → `POST /inventory/receive` → Undo → `POST /inventory/receive/:purchaseId/undo`), summary, live payment (socket `payment:new`, soundbox voice "{amount} rupaye aaye"). `stock_query` / `ask` show the reply text + audio.
- Quick chips send text: "Aaj ki bikri", "₹500 aaya kya?", "Stock update", "Udhaar likho".
- Voice yes/no for drafts: while a khata or cash-sale draft waits, a short spoken or typed reply confirms or cancels the newest one (`src/voice/confirmPhrases.ts`: "haan", "save karo", "theek hai", "ho", "barobar", "हाँ सेव करो" / "nahi", "cancel", "save mat karo", "nako", "रद्द करो"). It only counts when every word is a yes/no word or filler and there is no number, so "haan 200 aur likho" or "kaun customer nahi aa raha" stay new commands. Typed replies never reach the API; spoken ones use the STT transcript from `/voice/command`. Not while saving, editing or picking a customer.
- Voice udhaar reminder: "Vedant ko reminder bhejo" / "Deepak ko yaad dilao" / "Vedantla aathvan kara" → `ReminderDraftCard` (name, ₹ due) → **हाँ, भेजो** or a spoken "haan, bhejo" → `POST /khata/:customerId/remind` → "भेजा ✓" + Undo while the WhatsApp waits (20 s). Every tap / "haan" sends a fresh reminder (no 7-day block for manual sends).

## Run on Windows PowerShell

```powershell
cd apps/mobile
Copy-Item .env.example .env
# Edit .env: set EXPO_PUBLIC_API_BASE_URL to the API's Wi-Fi address for a physical phone.
npx expo start
```

Scan the QR code with Expo Go. The API must listen on `0.0.0.0:4000`, and the phone and computer must be on the same Wi-Fi network. `localhost` in a phone app means the phone itself, so use the PC's Wi-Fi IPv4 address, for example `http://172.20.10.4:4000`. On an Android emulator, use `http://10.0.2.2:4000`. For a phone on another network, use `npx expo start --tunnel` for the Expo development server and set `EXPO_PUBLIC_API_BASE_URL` to a reachable API tunnel URL such as the cloudflared HTTPS URL. Restart Expo after changing `.env`.

Install dependencies **only inside `apps/mobile`**. For Expo packages, run `npx expo install <package>` while in that directory. Never run `npm install` at the repository root.

```powershell
npm run typecheck
npm run lint
npx expo install --check
npx expo-doctor
```

## Public environment variables

| Variable | Purpose |
| --- | --- |
| `EXPO_PUBLIC_API_BASE_URL` | REST and Socket.IO URL, including scheme and port. Set to the PC LAN URL for a physical phone. |
| `EXPO_PUBLIC_MERCHANT_ID` | Optional UUID passed in `x-merchant-id`. Empty uses the API's demo merchant. |
| `EXPO_PUBLIC_DEMO_DATE` | Optional `YYYY-MM-DD` demo date in Asia/Kolkata. |

All `EXPO_PUBLIC_*` values are visible in the app bundle. Do not put backend keys here. The app has no built-in mock data and no offline fallback: every screen shows live API data, and a network or server failure shows the screen's error / retry state. `EXPO_PUBLIC_API_BASE_URL` must be an `http(s)://` API URL; left empty, the app uses the Expo dev server's host on port 4000.

## Structure

| Path | Contents |
| --- | --- |
| `src/app/(tabs)/` | Home, Khata, Speak, Suggestions, Stock tabs and custom raised microphone bar. |
| `src/app/` | Full-screen voice, payment check, customer ledger, regulars, restock, briefing, loan, audit and hidden dev routes. |
| `src/api/client.ts`, `endpoints.ts`, `types.ts` | Fetch transport, typed endpoint functions, API contract shapes. |
| `src/api/hooks/`, `live.ts` | React Query hooks and Socket.IO cache invalidation. |
| `src/components/` | Shared visual elements and retained editorial screen components. |
| `src/i18n/`, `src/theme/` | Hindi/English dictionary and language context, colors, spacing, radii, typography. |
| `src/context/` | App state and single live-event hook connection. |

The shared foundation components are `Card`, `PrimaryButton`, `SecondaryButton`, `TextLink`, `BilingualLabel`, `Amount`, `Chip`/`Tag`, `Avatar`, `Snackbar`, `Skeleton`, `EmptyState`, `ErrorState`, and `ScreenHeader`. Cards use a 16px radius; primary actions are teal. Hindi is the default and the language toggle is in the Home header. Devanagari labels show a smaller English translation underneath. Money uses Indian grouping, such as `₹14,250`.

Sub-screens follow merchant-control safeguards: `/inventory` displays live store inventory (sell rate, weighted avg cost, margin%, recent cost trend `↑`/`↓` pill, MRP) with `+ Stock aaya` (`ReceiveStockModal` with live weighted avg + margin preview and 10-min undo) and tap-through to `/item/[id]` (mini SVG cost & sell price charts, purchase history with undo, `Rate badlo` modal), `/regulars` submits draft win-back suggestions for approval on the Suggestions tab, `/restock` separates Festive & Smart restock from All Database items and includes Sent Orders `Mark Received` with editable delivered qty & actual unit cost preview before posting to `POST /restock/:proposalId/received`, `/briefing` plays today's cached summary audio with on-device speech fallback and links to tomorrow's action, and `/loan` displays an indicative readiness score with the required `"Indicative estimate, not a loan offer."` notice.

## Demo-day diagnostics

Long-press the Home greeting/title to open `/dev`. It shows the configured API URL, Socket.IO status, `/health`, and a list of endpoint calls. Enter input as JSON with `params`, `query`, or `body`, for example `{"query":{"amount":50,"minutes":10}}`. Tap **Check** for `/health`, then tap a single endpoint to see its response JSON. Write actions are marked and require an additional confirmation. They may create ledger entries, proposals, payment links, or queue messages, so use test data.

The five tab routes and `/voice`, `/payment-check`, `/customer/[id]`, `/regulars`, `/restock`, `/briefing`, `/loan`, and `/dev` can be checked in Expo Go. A successful local Expo web render or export checks packaging but does not establish that the app opened on a particular phone; verify that on the device by scanning the QR code.

## Suggestions + 7 PM summary (U-C)

- `/suggestions`: one scrollable chip row **सभी · 📦 स्टॉक ऑर्डर · 🪔 त्योहार स्टॉक · 💰 उधार · ⚠️ पेमेंट नहीं आया** (category = `proposal.category`, else derived: `restock_order` with `payload.festival` → festive, else stock order; `udhaar_reminder` → udhaar; `payment_followup` → payment; win-back offers show under All) and **Pending | History** segments. `?filter=udhaar|restock|stock_order|festive_restock|payment` preselects a chip.
- Stock / festive cards: vendor, item count, total, reason (festive shows the festival tag) → **Review order** opens an in-screen order sheet with `pack_size` qty steppers (0 removes a line) → approve sends `edits.items: [{ itemId, qty }]`.
- Udhaar / payment cards: customer · amount, reason, WhatsApp preview → Approve / Edit (message) / Reject (optional reason).
- After approve the card stays in Pending as **भेजा ✓** with Undo while `undoableUntil` is in the future (10 min); the top-bar badge follows socket `proposal:updated`. Haptics on approve, light haptic on each stepper tap. API errors are shown through `utils/errors.ts` (`friendlyError`): business messages from the API pass through, network / 5xx fall back to a screen string.
- 7 PM summary: socket `summary:ready { text }` (or opening the app after 19:00 IST when today's `GET /briefing/today` exists and wasn't seen: `AsyncStorage` `vyaparai:summary_seen_date`) puts one highlighted saffron summary card at the top of the Home feed with a **सुनें** play button (`GET /briefing/today/audio`, on-device speech fallback) and shows the in-app banner **"आज का हिसाब तैयार है"** (tap to dismiss).

Inside `/dev` (long-press the Home title), you can toggle **Soundbox voice** and update the **API Base URL** at runtime without rebuilding.

## Demo flow

Walk through this end-to-end sequence on the phone before judging:

a. **Home** shows `₹8,450` today's sales and **Live payments** (screen stays awake via `expo-keep-awake`).  
b. **Live payment arrives** via Socket.IO `payment:new` (green highlight animation + Soundbox voice speaks `"₹... रुपये आए"`).  
c. **Speak → Khata**: tap the center mic and say `"Suresh ka 200 udhaar likh do"` → confirm customer & amount → save (haptic feedback + undo snackbar above mic).  
d. **Speak → Payment check**: say `"500 aaya kya"` → opens `/payment-check` showing `"नहीं आया / Not received"`, `"सामान मत देना"`, and fake-screenshot warning.  
e. **Suggestions**: open Suggestions → 💰 उधार → approve Sunita's udhaar reminder → card switches to **भेजा ✓** (with 10-min undo). Then 📦 / 🪔 → **Review order** → change a qty → approve.  
f. **Regulars**: open Regulars Radar → select Mehta ji (`new`) → tap send offer → switches to Suggestions → approve win-back offer.  
g. **Restock**: open Restock → adjust तिल / `til` quantity with `packSize` stepper → check cash bar → approve WhatsApp order (`"ऑर्डर भेजा ✓"`).  
h. **Evening summary**: after 19:00 IST (or `summary:ready`) Home shows the banner + summary card → tap **सुनें**. `/briefing` has the full version.  
i. **Loan Score**: open `/loan` → check score gauge, factors, 12-month bars, indicative disclaimer, and tap loan offers preview.

## Android preview APK (EAS backup)

If Expo Go is unavailable during judging, build a standalone Android APK using the `preview` profile in `apps/mobile/eas.json`:

```powershell
cd apps/mobile
npx eas-cli login
npx eas-cli build -p android --profile preview
```

Install the generated `.apk` directly on the Android demo phone. Use `/dev` inside the installed APK to switch the **API Base URL** if Wi-Fi/tunnel drops.
