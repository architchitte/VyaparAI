/**
 * Wrapper around the official "paytmchecksum" package (v1.5.1, read from node_modules):
 *  - generateSignature(stringOrParams, key) → Promise<string>
 *  - verifySignature(stringOrParams, key, checksum) → boolean (sync; deletes CHECKSUMHASH from
 *    the object it is given, so we always pass a copy)
 *  - params objects are signed as their values sorted by key and joined with "|", so every value
 *    must be a string; JSON request bodies are signed as the exact string that is sent.
 * The merchant key never leaves the server.
 */
import { merchantKey } from "./config";

// The package ships no types; this is its real API (see PaytmChecksum.js).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PaytmChecksum = require("paytmchecksum") as {
  generateSignature(params: string | Record<string, string>, key: string): Promise<string>;
  verifySignature(params: string | Record<string, string>, key: string, checksum: string): boolean;
};

/** Signature for a JSON request: pass the exact body string you will send. */
export function signBody(bodyJson: string): Promise<string> {
  return PaytmChecksum.generateSignature(bodyJson, merchantKey());
}

/** CHECKSUMHASH for key/value params (what Paytm puts in webhooks). */
export function signParams(params: Record<string, string>): Promise<string> {
  const { CHECKSUMHASH: _ignored, ...rest } = params;
  return PaytmChecksum.generateSignature(rest, merchantKey());
}

/** Verify a webhook's CHECKSUMHASH over all its other fields. Never throws. */
export function verifyChecksum(payload: Record<string, unknown>): boolean {
  const checksum = payload.CHECKSUMHASH;
  if (typeof checksum !== "string" || checksum.length < 16) return false;
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (k === "CHECKSUMHASH") continue;
    params[k] = v === null || v === undefined ? "" : String(v);
  }
  // The library logs (and swallows) AES errors for garbage input; silence that one call.
  const log = console.log;
  console.log = () => {};
  try {
    return PaytmChecksum.verifySignature(params, merchantKey(), checksum) === true;
  } catch {
    return false;
  } finally {
    console.log = log;
  }
}
