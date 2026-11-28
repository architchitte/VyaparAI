/**
 * Paytm facade: MOCK_PAYTM=true → mock.ts, false → real.ts (STAGING via PAYTM_ENV). Same signatures.
 * Everything Paytm-related goes through here; the merchant key stays on the server.
 */
import { env } from "../env";
import * as mock from "./mock";
import * as real from "./real";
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
