# Optional: a stable URL on Render

A cloudflared quick tunnel (`npm run tunnel`) gets a new URL on every start. To get one URL that survives a
laptop restart, deploy `apps/api` to Render. **Not deployed yet; only do this when we decide to.**

> Free Render services **sleep after ~15 minutes without traffic**, and the first request then takes up to a minute.
> Open `https://<service>.onrender.com/health` a few minutes before judging, and keep `/demo/live` open (it polls
> `/health/full` every 30 s, which keeps the service awake).

## 1. Create the service

Render dashboard → **New → Web Service** → connect the GitHub repo.

| Setting | Value |
| --- | --- |
| Root directory | `apps/api` |
| Runtime | Node (20 or newer) |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm start` (runs `node dist/index.js` with `NODE_ENV=production`) |
| Health check path | `/health` |
| Instance | Free is fine for the demo (see the sleep note above) |

`--include=dev` is needed because TypeScript is a devDependency.

**ffmpeg:** `ffmpeg-static` downloads a Linux ffmpeg binary during `npm ci` (its postinstall). No apt package is needed.
If the build log shows that download failing, re-run the deploy (the binary comes from GitHub releases). Without
ffmpeg only unusual audio formats fail; m4a / wav / mp3 recordings go to Sarvam directly.

Render sets `PORT` itself; our env schema reads it.

## 2. Environment variables

Render → service → **Environment**. Copy from your local `apps/api/.env` (never commit them):

| Key | Value |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` | as local |
| `DATABASE_URL` | session pooler URL, as local. Each instance opens 5 connections; the pooler allows 15 in total, so **stop the local API** while the Render one is the demo API |
| `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_FALLBACK_MODEL`, `LLM_THINKING`, `LLM_MAX_PER_MINUTE` | as local |
| `SARVAM_API_KEY` | as local |
| `PAYTM_MID`, `PAYTM_KEY`, `PAYTM_ENV=staging` | as local. Paste `PAYTM_KEY` **without** quotes in the Render UI (the quotes are only a dotenv thing) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `DEMO_PHONES`, `SEND_DELAY_SECONDS` | as local |
| `MOCK_PAYTM`, `MOCK_WHATSAPP`, `MOCK_VOICE`, `MOCK_LLM` | as local (panic switches still work at runtime) |
| `DEMO_MERCHANT_ID` | as local (seeding stays a local script) |
| `DEV_ADMIN_TOKEN` | a long random value (same as local is fine) |
| `DEMO_MODE` | `true`: keeps `/dev/*` (panic switches, jobs) available although `NODE_ENV=production` |
| `API_BASE_URL` | `https://<service>.onrender.com` |
| `TZ` | `Asia/Kolkata` |

## 3. After the first deploy

1. `curl.exe https://<service>.onrender.com/health` → `"status": "ok"`.
2. `curl.exe https://<service>.onrender.com/health/full` → every service green (or `mock`).
3. Paytm webhook: our links send `statusCallbackUrl = API_BASE_URL + /paytm/webhook/link`, so new links use the
   Render URL automatically. If a webhook URL is also configured in the Paytm dashboard, change it to
   `https://<service>.onrender.com/paytm/webhook/link`.
4. App: Harshvardhan puts the Render URL in the app's `/dev` screen (or `EXPO_PUBLIC_API_BASE_URL`).
5. Projector: `https://<service>.onrender.com/demo/live`.
6. Smoke tests against Render (data must be freshly seeded locally first: `npm run seed -- --reset`):
   `npm run smoke -- https://<service>.onrender.com`. `smoke:all` / `demo:prepare` always target localhost.

## Notes

- Jobs (node-cron) run inside the web process: a sleeping free instance misses them. Run them by hand with
  `POST /dev/jobs/:name/run` (header `x-admin-token`).
- The mock Paytm store and the TTS cache are in memory: they reset on every deploy / wake-up.
- Logs (Render → Logs) go through the same redaction as locally: no keys, phones masked.
