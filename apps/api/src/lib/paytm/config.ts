/**
 * Paytm Payments hosts, keyed by PAYTM_ENV. From the current docs (paytmpayments.com/docs, read for Task 5):
 *   Payment Links  (staging) https://securestage.paytmpayments.com      /link/create, /link/fetchTransaction
 *   Txn Status v3  (staging) https://securegw-stage.paytmpayments.in    /v3/order/status   ← different host!
 * The production hosts were not shown on the pages we could read, so production REQUIRES
 * PAYTM_LINK_HOST and PAYTM_STATUS_HOST to be set explicitly (no guessing).
 */
import { env } from "../env";

type Hosts = { linkHost: string; statusHost: string };

const DOCUMENTED: Record<"staging", Hosts> = {
  staging: {
    linkHost: "https://securestage.paytmpayments.com",
    statusHost: "https://securegw-stage.paytmpayments.in",
  },
};

export function paytmHosts(): Hosts {
  if (env.PAYTM_ENV === "staging") {
    return {
      linkHost: env.PAYTM_LINK_HOST ?? DOCUMENTED.staging.linkHost,
      statusHost: env.PAYTM_STATUS_HOST ?? DOCUMENTED.staging.statusHost,
    };
  }
  if (!env.PAYTM_LINK_HOST || !env.PAYTM_STATUS_HOST) {
    throw new Error("PAYTM_ENV=production: set PAYTM_LINK_HOST and PAYTM_STATUS_HOST from your Paytm dashboard/docs");
  }
  return { linkHost: env.PAYTM_LINK_HOST, statusHost: env.PAYTM_STATUS_HOST };
}

/** Used only in MOCK_PAYTM mode: the official checksum library needs a 16-byte AES key. */
export const MOCK_MERCHANT_KEY = "VyaparAIMockKey1";
export const MOCK_MID = "VYAPARAIMOCK00000001";

export function merchantKey(): string {
  if (env.MOCK_PAYTM) return MOCK_MERCHANT_KEY;
  if (!env.PAYTM_KEY) throw new Error("PAYTM_KEY is not set (or use MOCK_PAYTM=true)");
  if (Buffer.byteLength(env.PAYTM_KEY) !== 16) {
    // Paytm keys often contain "#", which dotenv treats as a comment unless the value is quoted.
    throw new Error(`PAYTM_KEY must be 16 characters but ${Buffer.byteLength(env.PAYTM_KEY)} were read. If it contains '#', quote it in .env: PAYTM_KEY='…'`);
  }
  return env.PAYTM_KEY;
}

export function merchantMid(): string {
  if (env.MOCK_PAYTM) return env.PAYTM_MID ?? MOCK_MID;
  if (!env.PAYTM_MID) throw new Error("PAYTM_MID is not set (or use MOCK_PAYTM=true)");
  return env.PAYTM_MID;
}
