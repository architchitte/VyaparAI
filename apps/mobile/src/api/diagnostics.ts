import { ApiError } from "./types";
import { request } from "./client";

export type DiagnosticEndpoint = {
  id: string; label: string; method: "GET" | "POST"; path: string;
  requiresInput?: boolean; mutates?: boolean; responseKind?: "json" | "text" | "bare";
};

/** Explicit calls only; the dev screen must never run write operations in a batch. */
export const diagnosticEndpoints: DiagnosticEndpoint[] = [
  { id: "health", label: "Health", method: "GET", path: "/health" },
  { id: "llmTest", label: "LLM test", method: "GET", path: "/llm/test" },
  { id: "home", label: "Home summary", method: "GET", path: "/home/summary" },
  { id: "transactions", label: "Transactions", method: "GET", path: "/transactions" },
  { id: "paymentCheck", label: "Check payment", method: "GET", path: "/payments/check", requiresInput: true },
  { id: "paymentLink", label: "Create payment link", method: "POST", path: "/payments/links", requiresInput: true, mutates: true },
  { id: "demoLink", label: "Create demo link", method: "POST", path: "/payments/demo-link", requiresInput: true, mutates: true },
  { id: "webhook", label: "Paytm webhook", method: "POST", path: "/paytm/webhook/link", requiresInput: true, mutates: true },
  { id: "cashier", label: "Mock cashier HTML", method: "GET", path: "/mock-paytm/pay/:linkId", requiresInput: true, responseKind: "text" },
  { id: "cashierComplete", label: "Mock cashier complete", method: "POST", path: "/mock-paytm/pay/:linkId/complete", requiresInput: true, mutates: true, responseKind: "bare" },
  { id: "demoLive", label: "Demo live HTML", method: "GET", path: "/demo/live", responseKind: "text" },
  { id: "khata", label: "Khata", method: "GET", path: "/khata" },
  { id: "customerKhata", label: "Customer khata", method: "GET", path: "/khata/:customerId", requiresInput: true },
  { id: "khataEntry", label: "Add khata entry", method: "POST", path: "/khata/entries", requiresInput: true, mutates: true },
  { id: "undoKhata", label: "Undo khata entry", method: "POST", path: "/khata/entries/:id/undo", requiresInput: true, mutates: true },
  { id: "remindCustomer", label: "Remind customer", method: "POST", path: "/khata/:customerId/remind", requiresInput: true, mutates: true },
  { id: "remindAll", label: "Remind all", method: "POST", path: "/khata/remind-all", requiresInput: true, mutates: true },
  { id: "customerSearch", label: "Search customers", method: "GET", path: "/customers/search", requiresInput: true },
  { id: "createCustomer", label: "Create customer", method: "POST", path: "/customers", requiresInput: true, mutates: true },
  { id: "proposals", label: "Proposals", method: "GET", path: "/proposals" },
  { id: "proposal", label: "Proposal detail", method: "GET", path: "/proposals/:id", requiresInput: true },
  { id: "approveProposal", label: "Approve proposal", method: "POST", path: "/proposals/:id/approve", requiresInput: true, mutates: true },
  { id: "rejectProposal", label: "Reject proposal", method: "POST", path: "/proposals/:id/reject", requiresInput: true, mutates: true },
  { id: "undoProposal", label: "Undo proposal", method: "POST", path: "/proposals/:id/undo", requiresInput: true, mutates: true },
  { id: "regulars", label: "Regulars", method: "GET", path: "/regulars" },
  { id: "proposeRegulars", label: "Propose regulars", method: "POST", path: "/regulars/propose", requiresInput: true, mutates: true },
  { id: "restock", label: "Restock", method: "GET", path: "/restock" },
  { id: "proposeRestock", label: "Propose restock", method: "POST", path: "/restock/propose", requiresInput: true, mutates: true },
  { id: "restockReceived", label: "Restock received", method: "POST", path: "/restock/:proposalId/received", requiresInput: true, mutates: true },
  { id: "briefing", label: "Briefing", method: "GET", path: "/briefing/today" },
  { id: "briefingAudio", label: "Briefing audio", method: "GET", path: "/briefing/today/audio" },
  { id: "loan", label: "Loan score", method: "GET", path: "/loan-score" },
  { id: "devJob", label: "Run dev job", method: "POST", path: "/dev/jobs/:name/run", requiresInput: true, mutates: true },
  { id: "simulateVisit", label: "Simulate visit", method: "POST", path: "/dev/simulate-visit", requiresInput: true, mutates: true },
  { id: "dispatch", label: "Dispatch messages", method: "POST", path: "/dev/messages/dispatch", requiresInput: true, mutates: true },
  { id: "testProposal", label: "Test proposal", method: "POST", path: "/dev/proposals/test", requiresInput: true, mutates: true },
  { id: "audit", label: "Audit", method: "GET", path: "/audit" },
  { id: "stock", label: "Stock", method: "GET", path: "/stock" },
  { id: "voice", label: "Voice command", method: "POST", path: "/voice/command", requiresInput: true },
  { id: "tts", label: "TTS", method: "POST", path: "/voice/tts", requiresInput: true },
];

/** Input JSON: {"params":{"id":"..."},"query":{"limit":20},"body":{...}}. */
export async function runDiagnosticEndpoint(id: string, input?: string): Promise<unknown> {
  const endpoint = diagnosticEndpoints.find((entry) => entry.id === id);
  if (!endpoint) throw new ApiError(0, "UNKNOWN_ENDPOINT", `Unknown diagnostic endpoint ${id}`);
  if (endpoint.requiresInput && !input?.trim()) throw new ApiError(0, "INPUT_REQUIRED", "Enter JSON input for this endpoint");
  let parsed: { params?: Record<string, string>; query?: Record<string, string | number | boolean>; body?: unknown } = {};
  try { parsed = input?.trim() ? JSON.parse(input) as typeof parsed : {}; }
  catch { throw new ApiError(0, "INVALID_INPUT", "Input must be valid JSON"); }
  if (parsed === null || typeof parsed !== "object") throw new ApiError(0, "INVALID_INPUT", "Input must be a JSON object");
  let path = endpoint.path.replace(/:([A-Za-z]+)/g, (_match, key: string) => {
    const value = parsed.params?.[key];
    if (!value) throw new ApiError(0, "INPUT_REQUIRED", `Missing params.${key}`);
    return encodeURIComponent(value);
  });
  const query = new URLSearchParams();
  Object.entries(parsed.query ?? {}).forEach(([key, value]) => query.set(key, String(value)));
  if (query.size) path += `?${query.toString()}`;
  const body = endpoint.method === "POST" ? JSON.stringify(parsed.body ?? {}) : undefined;
  return request<unknown>(path, endpoint.method === "POST" ? { method: "POST", body } : undefined, endpoint.responseKind);
}
