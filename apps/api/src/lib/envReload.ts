/**
 * Hot reload of a few .env keys without restarting the API:
 *   API_BASE_URL     `npm run tunnel` writes a new cloudflared URL (Paytm webhook + links use it)
 *   DEV_ADMIN_TOKEN  `npm run demo:prepare` creates one if it is missing
 * Everything else (keys, MOCK_* flags) still needs a restart; use POST /dev/mode for the flags.
 */
import fs from "node:fs";
import dotenv from "dotenv";
import { z } from "zod";
import { env, ENV_FILE } from "./env";

const POLL_MS = 2000;

function reload(): void {
  let parsed: Record<string, string>;
  try {
    parsed = dotenv.parse(fs.readFileSync(ENV_FILE));
  } catch {
    return; // file missing or mid-write: try again on the next change
  }

  const url = parsed.API_BASE_URL?.trim() || undefined;
  if (url !== env.API_BASE_URL) {
    if (url && !z.url().safeParse(url).success) {
      console.warn(`[env] ignored API_BASE_URL change: not a URL`);
    } else {
      env.API_BASE_URL = url;
      console.log(`[env] API_BASE_URL → ${url ?? "(default localhost)"} (hot-reloaded, no restart needed)`);
    }
  }

  const token = parsed.DEV_ADMIN_TOKEN?.trim() || undefined;
  if (token !== env.DEV_ADMIN_TOKEN) {
    env.DEV_ADMIN_TOKEN = token;
    console.log(`[env] DEV_ADMIN_TOKEN ${token ? "updated" : "removed"} (hot-reloaded)`);
  }

  const merchantId = parsed.DEMO_MERCHANT_ID?.trim() || undefined;
  if (merchantId && merchantId !== env.DEMO_MERCHANT_ID && z.uuid().safeParse(merchantId).success) {
    env.DEMO_MERCHANT_ID = merchantId;
    console.log(`[env] DEMO_MERCHANT_ID → ${merchantId} (hot-reloaded)`);
  }
  for (const key of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM",
    "TWILIO_WHATSAPP_CONTENT_SID", "TWILIO_WHATSAPP_CONTENT_VARIABLES", "DEMO_PHONES"] as const) {
    const value = parsed[key]?.trim() || undefined;
    if (value !== env[key]) {
      env[key] = value;
      console.log(`[env] ${key} ${value ? "updated" : "removed"} (hot-reloaded)`);
    }
  }
}

export function watchEnvFile(): void {
  if (!fs.existsSync(ENV_FILE)) return;
  // watchFile polls, which works the same on Windows, macOS and network drives.
  fs.watchFile(ENV_FILE, { interval: POLL_MS }, (curr, prev) => {
    if (curr.mtimeMs !== prev.mtimeMs) reload();
  }).unref();
}
