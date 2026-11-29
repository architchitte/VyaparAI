import Constants from "expo-constants";
import { Platform } from "react-native";

type Extra = { apiBaseUrl?: string };

const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
const API_PORT = 4000;

const clean = (v: string | undefined | null): string | null => {
  const s = v?.trim().replace(/\/+$/, "");
  return s ? s : null;
};
const isLocalhost = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url);

/**
 * Same machine as the Expo dev server, API port: "172.20.10.4:8081" → "http://172.20.10.4:4000".
 * Lets a phone on Wi-Fi / hotspot find the API without editing .env when the PC's IP changes.
 */
function apiFromDevServer(): string | null {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.location?.hostname) {
    return `http://${window.location.hostname}:${API_PORT}`;
  }
  const hostUri = Constants.expoConfig?.hostUri ?? null; // e.g. "172.20.10.4:8081"
  const host = hostUri?.split(":")[0];
  return host ? `http://${host}:${API_PORT}` : null;
}

/**
 * Base URL of the VyaparAI API. Order: EXPO_PUBLIC_API_BASE_URL (.env, empty = unset) →
 * app.json extra (unless it is localhost) → the dev server's host on port 4000 → localhost:4000.
 * Must be an http(s) URL of the API, never the Expo dev server (exp://…:8081).
 */
export const API_BASE_URL: string = (() => {
  const fromEnv = clean(process.env.EXPO_PUBLIC_API_BASE_URL);
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) return fromEnv;
  const fromExtra = clean(extra.apiBaseUrl);
  if (fromExtra && !isLocalhost(fromExtra)) return fromExtra;
  return apiFromDevServer() ?? fromExtra ?? `http://localhost:${API_PORT}`;
})();

/** Optional fixed "today" for demos (YYYY-MM-DD, Asia/Kolkata). */
export const DEMO_DATE: string | undefined = process.env.EXPO_PUBLIC_DEMO_DATE || undefined;

/** Public bundle flags. Never place backend credentials in EXPO_PUBLIC_* values. */
export const USE_MOCK_API = process.env.EXPO_PUBLIC_USE_MOCK_API === "true";
export const MERCHANT_ID = process.env.EXPO_PUBLIC_MERCHANT_ID?.trim() || null;
