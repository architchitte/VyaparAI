/**
 * Paytm facade: MOCK_PAYTM=true → mock.ts, false → real.ts (STAGING via PAYTM_ENV). Same signatures.
 * Everything Paytm-related goes through here; the merchant key stays on the server.
 */
import { env } from "../env";
import * as mock from "./mock";
import * as real from "./real";
import { paytmHosts } from "./config";
import type { CreateLinkInput, CreatedLink, TxnStatus } from "./types";

export { verifyChecksum } from "./checksum";
export * from "./types";

export function createPaymentLink(input: CreateLinkInput): Promise<CreatedLink> {
  return env.MOCK_PAYTM ? mock.createPaymentLink(input) : real.createPaymentLink(input);
}

/** Expire a link with the provider that issued it (a "mock" link stays mock even if MOCK_PAYTM changed). */
export function expirePaymentLink(linkId: string, provider: "paytm" | "mock"): Promise<void> {
  return provider === "mock" ? mock.expirePaymentLink(linkId) : real.expirePaymentLink(linkId);
}

export function getTransactionStatus(orderId: string): Promise<TxnStatus> {
  return env.MOCK_PAYTM ? mock.getTransactionStatus(orderId) : real.getTransactionStatus(orderId);
}

/**
 * Lightweight live check for GET /health/full: both Paytm hosts answer over HTTPS. It proves
 * reachability only, not that the MID can create links. No order is created; the key is never sent.
 */
export async function pingPaytm(timeoutMs = 4000): Promise<{ ok: boolean; mode: "mock" | "real"; detail: string; latencyMs: number | null }> {
  if (env.MOCK_PAYTM) return { ok: true, mode: "mock", detail: "MOCK_PAYTM on (test cashier, signed mock webhooks)", latencyMs: null };
  if (!env.PAYTM_MID || !env.PAYTM_KEY) return { ok: false, mode: "real", detail: "PAYTM_MID / PAYTM_KEY not set", latencyMs: null };
  const started = Date.now();
  try {
    const { linkHost, statusHost } = paytmHosts();
    const results = await Promise.all([linkHost, statusHost].map((host) =>
      fetch(host, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) }).then((r) => r.status, () => 0)));
    const latencyMs = Date.now() - started;
    // Any HTTP answer counts (the gateway roots reply 404/503 even when the APIs work); 0 = network failure.
    const down = results.filter((s) => s === 0).length;
    if (down) return { ok: false, mode: "real", detail: `${env.PAYTM_ENV}: ${down} of 2 hosts unreachable`, latencyMs };
    return { ok: true, mode: "real", detail: `${env.PAYTM_ENV} hosts reachable (HTTP ${results.join("/")})`, latencyMs };
  } catch (err) {
    return { ok: false, mode: "real", detail: err instanceof Error ? err.message : String(err), latencyMs: null };
  }
}
