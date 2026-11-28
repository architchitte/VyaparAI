# VyaparAI mobile app

The Expo SDK 58 app lives in `apps/mobile`. It opens in Expo Go on a phone and uses the API documented in [api.md](api.md). The Home greeting appears only on Home; the other tabs have titles. The centre microphone opens the full-screen voice flow.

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
| `EXPO_PUBLIC_USE_MOCK_API` | `true` serves built-in fixtures without API requests or socket connection. |
| `EXPO_PUBLIC_MERCHANT_ID` | Optional UUID passed in `x-merchant-id`. Empty uses the API's demo merchant. |
| `EXPO_PUBLIC_DEMO_DATE` | Optional `YYYY-MM-DD` demo date in Asia/Kolkata. |

All `EXPO_PUBLIC_*` values are visible in the app bundle. Do not put backend keys here. When a network failure causes fixture fallback, a small **Demo data** banner stays visible. HTTP validation or server errors still appear as errors. A fixture response never proves that an action reached the backend.

## Structure

| Path | Contents |
| --- | --- |
| `src/app/(tabs)/` | Home, Khata, Speak, Suggestions, Stock tabs and custom raised microphone bar. |
| `src/app/` | Full-screen voice, payment check, customer ledger, regulars, restock, briefing, loan, audit and hidden dev routes. |
| `src/api/client.ts`, `endpoints.ts`, `types.ts` | Fetch transport, typed endpoint functions, API contract shapes. |
| `src/api/fixtures/`, `hooks/`, `live.ts` | Demo data, React Query hooks, and Socket.IO cache invalidation. |
| `src/components/` | Shared visual elements and retained editorial screen components. |
| `src/i18n/`, `src/theme/` | Hindi/English dictionary and language context, colors, spacing, radii, typography. |
| `src/context/` | App state and single live-event hook connection. |

The shared foundation components are `Card`, `PrimaryButton`, `SecondaryButton`, `TextLink`, `BilingualLabel`, `Amount`, `Chip`/`Tag`, `Avatar`, `Snackbar`, `Skeleton`, `EmptyState`, `ErrorState`, and `ScreenHeader`. Cards use a 16px radius; primary actions are teal. Hindi is the default and the language toggle is in the Home header. Devanagari labels show a smaller English translation underneath. Money uses Indian grouping, such as `₹14,250`.

Sub-screens follow merchant-control safeguards: `/regulars` submits draft win-back suggestions for approval on the Suggestions tab, `/restock` groups items by supplier with `packSize` steppers and cash checks before WhatsApp order approval, `/briefing` plays today's cached summary audio with on-device speech fallback and links to tomorrow's action, and `/loan` displays an indicative readiness score with the required `"Indicative estimate, not a loan offer."` notice.

## Demo-day diagnostics

Long-press the Home greeting/title to open `/dev`. It shows the configured API URL, mock/demo state, Socket.IO status, `/health`, and a list of endpoint calls. Enter input as JSON with `params`, `query`, or `body`, for example `{"query":{"amount":50,"minutes":10}}`. Tap **Check** for `/health`, then tap a single endpoint to see its response JSON and demo provenance. Write actions are marked and require an additional confirmation when using the live API. They may create ledger entries, proposals, payment links, or queue messages, so use test data.

The five tab routes and `/voice`, `/payment-check`, `/customer/[id]`, `/regulars`, `/restock`, `/briefing`, `/loan`, and `/dev` can be checked in Expo Go. A successful local Expo web render or export checks packaging but does not establish that the app opened on a particular phone; verify that on the device by scanning the QR code.
