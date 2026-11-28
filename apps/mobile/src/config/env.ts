import Constants from "expo-constants";

type Extra = { apiBaseUrl?: string };

const extra = (Constants.expoConfig?.extra ?? {}) as Extra;

/** Base URL of the VyaparAI API. EXPO_PUBLIC_API_BASE_URL (.env) wins over app.json extra. */
export const API_BASE_URL: string = (
  process.env.EXPO_PUBLIC_API_BASE_URL ??
  extra.apiBaseUrl ??
  "http://localhost:4000"
).replace(/\/+$/, "");

/** Optional fixed "today" for demos (YYYY-MM-DD, Asia/Kolkata). */
export const DEMO_DATE: string | undefined = process.env.EXPO_PUBLIC_DEMO_DATE || undefined;
