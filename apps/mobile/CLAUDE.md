# VyaparAI mobile: project memory

Owner: **PraDy** (took over mobile from Harshvardhan). Read this and the root `CLAUDE.md` before every task. Read `AGENTS.md` before touching Expo APIs (use the SDK's versioned docs).

## Product
- Voice-first AI copilot for small Indian kirana shops on Paytm (Paytm Build for India AI Hackathon, Track 1: Merchant Growth AI; team "sudo rm -rf").
- Demo shop: **Sharma Kirana Store**, owner **Ramesh Sharma**, Mumbai.
- Features: voice khata (udhaar ledger), "Paisa aaya kya?" payment check, udhaar reminders with Paytm links, Regulars Radar (lapsed regulars → win-back offer), festival-aware restock, evening voice briefing, loan readiness score.
- Safety rule: the AI only **proposes**. Anything that spends money or messages a customer needs the merchant's tap (Suggestions → approve). Every executed action is in the audit log and can be undone for 10 minutes. The app never fakes an execution locally.

## Stack
- Expo + React Native + TypeScript, expo-router. Routes in `src/app/`; tabs in `src/app/(tabs)/` (Home, Speak placeholder, Dashboard). Voice session store + cards in `src/voice/` (`useVoiceAgent`).
- API client `src/api/client.ts`, types `src/api/types.ts`, env `src/config/env.ts`, theme `src/theme/tokens.ts`.
- Real-time: `socket.io-client` in `src/context/AppContext.tsx`.
- UI is based on the Stitch HTML exports in `/design` (read-only, owned by backend).

## Design rules
- Colours: primary teal **#0F766E**, accent saffron **#F59E0B**, **green** = money in, **red** = warnings / overdue.
- Fonts: **Inter** (Latin, numbers) + **Noto Sans Devanagari** (Hindi).
- Bilingual labels: Devanagari primary + a small English label under / beside it. **No romanized duplicate line** (not "उधार / Udhaar / Udhaar").
- Home and Dashboard use `AppTopBar` ("VyaparAI" wordmark, long-press → /dev; Suggestions icon with pending badge). The greeting ("नमस्ते रमेश जी") appears only on Dashboard.
- Sub-screens: back arrow + title, **no bottom nav**.
- Bottom nav (3): **Home** (voice agent), **Speak** (raised round teal mic: starts listening on Home), **Dashboard**. Khata, Suggestions, Inventory, Vendors, Profile, Restock, Payment check, Customer are stack routes.
- Money: `₹8,450` (en-IN grouping). Times in Asia/Kolkata.

## Fixes from the design review (keep them fixed)
- Customer names must match backend data (Deepak Tiwari, Sunita Devi, Mohanlal Yadav, Suresh Patil, Kavita Joshi, Mehta ji, Priya Nair, …). Never invent names; mock data copies the seed (root `CLAUDE.md` → Demo data).
- Restock card button says **"Review order"**.
- An approved suggestion card changes to a **"Sent"** state (with Undo while `undoableUntil` is in the future); it does not just disappear.
- The snackbar (undo / toast) sits **above the mic** button, never under it.

## API contract
- **`docs/api.md` is the contract.** Code against it; don't read backend source to guess shapes.
- Responses are `{ data }` or `{ error: { code, message } }`. Stub endpoints (regulars, restock, briefing, loan score, reminders) also return `meta: { stub: true }`: same final shape, fixture data. Their fixture ids are placeholders, not database rows.
- Need a new field or endpoint? Ask PraDy (backend) to add it to `docs/api.md` first. Don't edit `docs/api.md` yourself.
- Socket.IO: same URL as the API, `transports: ["websocket", "polling"]`, `query: { merchantId }`; events `payment:new`, `payment:failed`, `payment:pending`, `proposal:updated`, `khata:updated`. Refetch on reconnect.

## Env vars (`apps/mobile/.env`, copy from `.env.example`)
- `EXPO_PUBLIC_API_BASE_URL`: API URL. Phone on Wi-Fi: the LAN URL the API prints (e.g. `http://192.168.1.10:4000`); Android emulator `http://10.0.2.2:4000`; or the cloudflared `https://….trycloudflare.com` URL.
- `EXPO_PUBLIC_USE_MOCK_API`: `true` = use built-in mock data, never call the API.
- `EXPO_PUBLIC_MERCHANT_ID`: sent as `x-merchant-id`; empty = the API's demo shop.
- Only `EXPO_PUBLIC_*` vars reach the app, and all of them end up in the bundle: **never** put backend keys (Supabase service role, Paytm, WhatsApp, Gemini, Sarvam) here.

## Team & ownership (both developers work on `main` at the same time)
- **PraDy (backend):** `apps/api/`, `supabase/`, `scripts/`, `docs/api.md`, root `package.json`, root `CLAUDE.md`, `.gitignore`, `.env.example` files, `design/` (read-only for others).
- **PraDy (mobile too):** `apps/mobile/` (incl. this file and `apps/mobile/package-lock.json`), `docs/mobile.md`.
- Nobody edits the other person's files. Need a change there? Ask the owner.
- Install mobile deps only inside the app: `npm --prefix apps/mobile install <pkg>` (never at the root: the root has no dependencies and no lockfile).

## Git rules
- Commit **only your own folders**, never `git add .` / `git add -A`.
- Commit prefix `mobile:` (backend uses `api:`).
- Pull with rebase before every push.

```powershell
git config pull.rebase true        # once
git config rebase.autoStash true   # once
git add apps/mobile docs/mobile.md
git commit -m "mobile: ..."
git pull --rebase origin main
git push origin main
```
