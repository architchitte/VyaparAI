import { ApiError } from "@/api/types";

const RAW_CODES = new Set(["NETWORK_ERROR", "TIMEOUT", "INTERNAL", "INTERNAL_ERROR", "PARSE_ERROR", "BAD_RESPONSE"]);

/**
 * Message safe to show the merchant. Business errors from the API (409 PROPOSAL_NOT_PENDING,
 * 400 INVALID_QTY, "Message pehle hi chala gaya", …) carry readable text; network failures,
 * 5xx and JS exceptions get the screen's own fallback instead of a stack-ish raw message.
 */
export function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (RAW_CODES.has(err.code) || (err.status >= 500 && err.code !== "EXECUTION_FAILED") || err.status === 0) return fallback;
    if (/^Request failed \(\d+\)$/.test(err.message)) return fallback;
    return err.message || fallback;
  }
  return fallback;
}
