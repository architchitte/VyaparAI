import os from "node:os";
import { env } from "./env";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

function lanIp(): string | undefined {
  return Object.values(os.networkInterfaces())
    .flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
}

/** API_BASE_URL without a trailing slash (default http://localhost:PORT). */
export function apiBaseUrl(): string {
  return (env.API_BASE_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, "");
}

/** True when API_BASE_URL is only reachable from this machine. */
export function isLocalBaseUrl(): boolean {
  return LOCAL_HOSTS.has(new URL(apiBaseUrl()).hostname);
}

/**
 * URL a phone can open: API_BASE_URL, but with localhost swapped for this PC's Wi-Fi IP
 * (used for mock cashier links and QR codes).
 */
export function phoneReachableBaseUrl(): string {
  const url = new URL(apiBaseUrl());
  if (LOCAL_HOSTS.has(url.hostname)) {
    const ip = lanIp();
    if (ip) url.hostname = ip;
  }
  return url.toString().replace(/\/+$/, "");
}

/** How this process reaches itself (mock Paytm → our own webhook). */
export function selfBaseUrl(): string {
  return `http://127.0.0.1:${env.PORT}`;
}
