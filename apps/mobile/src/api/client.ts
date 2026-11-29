import { Platform } from "react-native";
import { API_BASE_URL, MERCHANT_ID } from "@/config/env";
import {
  ApiError,
  type AppLanguage,
  type AuditEntry,
  type CreateKhataEntryResult,
  type CustomerCandidate,
  type CustomerKhataDetail,
  type HealthResponse,
  type HomeSummary,
  type KhataEntryView,
  type KhataOverview,
  type PaymentCheckResponse,
  type PaymentLinkResponse,
  type PaymentView,
  type ProposalEdits,
  type ProposalStatus,
  type ProposalType,
  type ProposalView,
  type StockResponse,
  type TtsResponse,
  type VoiceCommandResponse,
  type ItemPriceHistoryResponse,
  type ReceivePreviewResponse,
  type ReceivedLineBody,
  type ReceiveStockBody,
  type ReceiveStockResponse,
  type RegularsResponse,
  type RestockResponse,
  type BriefingResponse,
  type BriefingAudioResponse,
  type LoanScoreResponse,
  type ReminderResult,
  type RemindAllResult,
  type ProposalIdsResponse,
  type RestockReceivedResult,
  type DevJobName,
  type DevJobResult,
  type LlmTestResponse,
  type PaytmWebhookBody,
  type PaytmWebhookResult,
  type MockCashierResult,
  type SimulateVisitResult,
  type DispatchMessagesResult,
  type CreateCustomerResult,
  type CashSaleBody,
  type CashSaleResult,
  type CashSaleUndoResult,
  type VendorsResponse,
  type DashboardToday,
  type SummaryToday,
  type SummaryAudio,
  type InventoryResponse,
  type InventoryFilter,
  type InventoryItem,
  type InventoryItemBody,
  type InventoryAdjustBody,
  type Vendor,
  type VendorBody,
  type DeleteResult,
  type Merchant,
  type MerchantBody,
  type VoiceRequestContext,
  type ConfirmDraftResponse,
  type CancelDraftResponse,
  type UndoLastResponse,
} from "./types";

let baseUrlOverride: string | null = null;
let merchantIdOverride: string | null = null;
export function getApiBaseUrl(): string {
  return (baseUrlOverride ?? API_BASE_URL).replace(/\/+$/, "");
}

export function setApiBaseUrlOverride(url: string | null): void {
  const cleaned = url?.trim().replace(/\/+$/, "");
  // Only http(s) API URLs; a blank or exp://…:8081 (Expo dev server) value falls back to API_BASE_URL.
  baseUrlOverride = cleaned && /^https?:\/\/[^/]+/i.test(cleaned) ? cleaned : null;
}

export function setMerchantIdOverride(id: string | null): void {
  merchantIdOverride = id?.trim() || null;
}

export function getMerchantId(): string | null { return merchantIdOverride ?? MERCHANT_ID; }

export async function request<T>(path: string, init?: RequestInit, responseKind: "json" | "text" | "bare" = "json"): Promise<T> {
  const headers = new Headers(init?.headers);
  const merchantId = getMerchantId();
  if (merchantId && !path.startsWith("/health") && !path.startsWith("/llm/test") && !path.startsWith("/demo/live") && !path.startsWith("/paytm/webhook/link")) {
    headers.set("x-merchant-id", merchantId);
  }
  if (init?.body && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let res: Response;
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), 12_000);
  const parentAbort = () => timeoutController.abort();
  init?.signal?.addEventListener("abort", parentAbort, { once: true });
  if (init?.signal?.aborted) timeoutController.abort();
  let text: string;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, { ...init, headers, signal: timeoutController.signal });
    text = await res.text();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    throw new ApiError(0, timeoutController.signal.aborted ? "TIMEOUT" : "NETWORK_ERROR", `API unreachable (${getApiBaseUrl()}): ${msg}`);
  } finally {
    clearTimeout(timer);
    init?.signal?.removeEventListener("abort", parentAbort);
  }

  if (responseKind === "text") {
    if (!res.ok) throw new ApiError(res.status, "HTTP_ERROR", `Request failed (${res.status})`);
    return text as T;
  }
  let json: { data?: T; meta?: { stub?: boolean }; error?: { code?: string; message?: string; details?: unknown } };
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(res.status, "INVALID_RESPONSE", `Invalid JSON from server (HTTP ${res.status})`);
  }
  if (!json || typeof json !== "object" || Array.isArray(json))
    throw new ApiError(res.status, "INVALID_RESPONSE", `Invalid response envelope (HTTP ${res.status})`);

  if (!res.ok || json.error) {
    throw new ApiError(
      res.status,
      json.error?.code ?? "HTTP_ERROR",
      json.error?.message ?? `Request failed (${res.status})`,
      json.error?.details,
    );
  }
  if (responseKind === "bare") return json as T;
  if (!("data" in json)) throw new ApiError(res.status, "INVALID_RESPONSE", "Missing data in API response");
  return json.data as T;
}

export const api = {
  health: () => request<HealthResponse>("/health"),
  llmTest: () => request<LlmTestResponse>("/llm/test"),

  homeSummary: () => request<HomeSummary>("/home/summary"),

  transactions: (limit = 20, before?: string) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (before) qs.set("before", before);
    return request<{ transactions: PaymentView[]; nextBefore: string | null }>(`/transactions?${qs.toString()}`);
  },

  checkPayment: (amount: number, minutes = 10) =>
    request<PaymentCheckResponse>(`/payments/check?amount=${encodeURIComponent(amount)}&minutes=${minutes}`),

  createPaymentLink: (body: {
    amount: number;
    purpose: "udhaar" | "offer" | "other";
    description: string;
    customerId?: string;
    proposalId?: string;
  }) => request<PaymentLinkResponse>("/payments/links", { method: "POST", body: JSON.stringify(body) }),

  createDemoLink: (amount = 50) =>
    request<PaymentLinkResponse>("/payments/demo-link", { method: "POST", body: JSON.stringify({ amount }) }),

  khataOverview: (sort: "oldest" | "highest" = "oldest", search?: string) => {
    const qs = new URLSearchParams({ sort });
    if (search?.trim()) qs.set("search", search.trim());
    return request<KhataOverview>(`/khata?${qs.toString()}`);
  },

  customerKhata: (customerId: string) => request<CustomerKhataDetail>(`/khata/${encodeURIComponent(customerId)}`),

  createKhataEntry: (body: {
    customerId: string;
    type: "credit" | "payment";
    amount: number;
    note?: string;
    source?: "voice" | "manual";
  }) => request<CreateKhataEntryResult>("/khata/entries", { method: "POST", body: JSON.stringify(body) }),

  undoKhataEntry: (entryId: string) =>
    request<{ entry: KhataEntryView; newBalance: number }>(`/khata/entries/${encodeURIComponent(entryId)}/undo`, { method: "POST" }),

  searchCustomers: (name: string) =>
    request<{ candidates: CustomerCandidate[] }>(`/customers/search?name=${encodeURIComponent(name)}`),

  createCustomer: (body: { name: string; phone?: string; language?: AppLanguage }) =>
    request<CreateCustomerResult>(
      "/customers",
      { method: "POST", body: JSON.stringify(body) },
    ),

  listProposals: (opts?: { status?: ProposalStatus; type?: ProposalType; limit?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.status) qs.set("status", opts.status);
    if (opts?.type) qs.set("type", opts.type);
    if (opts?.limit) qs.set("limit", String(opts.limit));
    const q = qs.toString();
    return request<{ proposals: ProposalView[] }>(`/proposals${q ? `?${q}` : ""}`);
  },

  getProposal: (id: string) => request<ProposalView>(`/proposals/${encodeURIComponent(id)}`),

  approveProposal: (id: string, edits?: ProposalEdits) =>
    request<{ proposal: ProposalView; execution: { status: string; details: Record<string, unknown> } }>(
      `/proposals/${encodeURIComponent(id)}/approve`,
      { method: "POST", body: JSON.stringify(edits ? { edits } : {}) },
    ),

  rejectProposal: (id: string, reason?: string) =>
    request<ProposalView>(`/proposals/${encodeURIComponent(id)}/reject`, {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    }),

  undoProposal: (id: string) =>
    request<{ proposal: ProposalView; undo: { details: Record<string, unknown> } }>(`/proposals/${encodeURIComponent(id)}/undo`, {
      method: "POST",
    }),

  createTestProposal: (offerAmount = 15) =>
    request<ProposalView>("/dev/proposals/test", {
      method: "POST",
      body: JSON.stringify({ offerAmount }),
    }),

  audit: (limit = 40, before?: number) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (before) qs.set("before", String(before));
    return request<{ entries: AuditEntry[] }>(`/audit?${qs.toString()}`);
  },

  stock: () => request<StockResponse>("/stock"),
  dashboardToday: () => request<DashboardToday>("/dashboard/today"),
  summaryToday: () => request<SummaryToday>("/summary/today"),
  summaryAudio: () => request<SummaryAudio>("/summary/today/audio"),
  inventory: (opts: { search?: string; filter?: InventoryFilter; category?: string } = {}) => {
    const qs = new URLSearchParams();
    if (opts.search?.trim()) qs.set("search", opts.search.trim());
    if (opts.filter && opts.filter !== "all") qs.set("filter", opts.filter);
    if (opts.category) qs.set("category", opts.category);
    const q = qs.toString();
    return request<InventoryResponse>(`/inventory${q ? `?${q}` : ""}`);
  },
  createItem: (body: InventoryItemBody) => request<InventoryItem>("/inventory/items", { method: "POST", body: JSON.stringify(body) }),
  updateItem: (id: string, body: Partial<InventoryItemBody>) =>
    request<InventoryItem>(`/inventory/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteItem: (id: string) => request<DeleteResult>(`/inventory/items/${encodeURIComponent(id)}`, { method: "DELETE" }),
  adjustStock: (body: InventoryAdjustBody) => request<InventoryItem>("/inventory/adjust", { method: "POST", body: JSON.stringify(body) }),
  previewReceiveStock: (body: ReceiveStockBody) =>
    request<ReceivePreviewResponse>("/inventory/receive/preview", { method: "POST", body: JSON.stringify(body) }),
  receiveStock: (body: ReceiveStockBody) =>
    request<ReceiveStockResponse>("/inventory/receive", { method: "POST", body: JSON.stringify(body) }),
  undoReceiveStock: (purchaseId: string) =>
    request<{ undone: true; item: InventoryItem }>(`/inventory/receive/${encodeURIComponent(purchaseId)}/undo`, { method: "POST" }),
  updateItemSellPrice: (itemId: string, sellPrice: number, reason?: string) =>
    request<InventoryItem>(`/inventory/items/${encodeURIComponent(itemId)}/sell-price`, {
      method: "PATCH",
      body: JSON.stringify({ sellPrice, ...(reason ? { reason } : {}) }),
    }),
  itemPriceHistory: (itemId: string) =>
    request<ItemPriceHistoryResponse>(`/inventory/items/${encodeURIComponent(itemId)}/price-history`),
  cashSale: (body: CashSaleBody) => request<CashSaleResult>("/inventory/cash-sale", { method: "POST", body: JSON.stringify(body) }),
  undoCashSale: (saleId: string) => request<CashSaleUndoResult>(`/inventory/cash-sale/${encodeURIComponent(saleId)}/undo`, { method: "POST" }),
  vendors: () => request<VendorsResponse>("/vendors"),
  createVendor: (body: VendorBody) => request<Vendor>("/vendors", { method: "POST", body: JSON.stringify(body) }),
  updateVendor: (id: string, body: Partial<VendorBody>) =>
    request<Vendor>(`/vendors/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteVendor: (id: string) => request<DeleteResult>(`/vendors/${encodeURIComponent(id)}`, { method: "DELETE" }),
  merchant: () => request<Merchant>("/merchant"),
  updateMerchant: (body: Partial<MerchantBody>) => request<Merchant>("/merchant", { method: "PATCH", body: JSON.stringify(body) }),

  voiceTextCommand: (
    text: string,
    language?: AppLanguage,
    tts = true,
    opts?: { sessionId?: string; context?: VoiceRequestContext },
  ) =>
    request<VoiceCommandResponse>("/voice/command", {
      method: "POST",
      body: JSON.stringify({
        text,
        ...(language ? { language } : {}),
        tts,
        ...(opts?.sessionId ? { sessionId: opts.sessionId } : {}),
        ...(opts?.context ? { context: opts.context } : {}),
      }),
    }),

  voiceAudioCommand: async (
    audioUri: string,
    opts?: { language?: AppLanguage; text?: string; tts?: boolean; sessionId?: string; context?: VoiceRequestContext },
  ) => {
    const form = new FormData();
    if (Platform.OS === "web") {
      const resp = await fetch(audioUri);
      const blob = await resp.blob();
      const ext = blob.type.includes("webm") ? "webm" : blob.type.includes("wav") ? "wav" : "m4a";
      form.append("audio", blob, `voice.${ext}`);
    } else {
      const cleanUri = audioUri.split("?")[0];
      const ext = cleanUri.split(".").pop()?.toLowerCase() || "m4a";
      const mime = ext === "wav" ? "audio/wav" : ext === "mp3" ? "audio/mpeg" : ext === "caf" ? "audio/x-caf" : "audio/m4a";
      form.append("audio", {
        uri: audioUri,
        name: `voice.${ext}`,
        type: mime,
      } as unknown as Blob);
    }
    if (opts?.language) form.append("language", opts.language);
    if (opts?.text) form.append("text", opts.text);
    if (opts?.sessionId) form.append("sessionId", opts.sessionId);
    if (opts?.context) form.append("context", JSON.stringify(opts.context));
    form.append("tts", String(opts?.tts ?? true));
    return request<VoiceCommandResponse>("/voice/command", { method: "POST", body: form });
  },

  confirmVoiceDraft: (draftId: string, edits?: Record<string, unknown>) =>
    request<ConfirmDraftResponse>("/voice/confirm", {
      method: "POST",
      body: JSON.stringify({ draftId, ...(edits ? { edits } : {}) }),
    }),

  cancelVoiceDraft: (draftId: string) =>
    request<CancelDraftResponse>("/voice/cancel", {
      method: "POST",
      body: JSON.stringify({ draftId }),
    }),

  undoLastVoice: (sessionId?: string) =>
    request<UndoLastResponse>("/voice/undo-last", {
      method: "POST",
      body: JSON.stringify(sessionId ? { sessionId } : {}),
    }),

  tts: (text: string, language: AppLanguage = "hi") =>
    request<TtsResponse>("/voice/tts", { method: "POST", body: JSON.stringify({ text, language }) }),

  /** Sends a fresh WhatsApp reminder on every call (the merchant's tap / voice "haan" is the approval). */
  remindCustomer: (customerId: string) =>
    request<ReminderResult>(`/khata/${encodeURIComponent(customerId)}/remind`, { method: "POST" }),
  remindAll: () => request<RemindAllResult>("/khata/remind-all", { method: "POST" }),
  regulars: () => request<RegularsResponse>("/regulars"),
  proposeRegulars: (customerIds: string[]) => request<ProposalIdsResponse>("/regulars/propose", { method: "POST", body: JSON.stringify({ customerIds }) }),
  restock: () => request<RestockResponse>("/restock"),
  proposeRestock: (items: { itemId: string; qty: number }[]) => request<ProposalIdsResponse>("/restock/propose", { method: "POST", body: JSON.stringify({ items }) }),
  restockOrder: (body: { vendorId: string; qty: number; itemId?: string; newItem?: { name: string; unit?: string; category?: string } }) =>
    request<{ proposalId: string; status: string; supplierName: string; itemId: string; itemName: string; qty: number; unit: string; messagePreview: string }>(
      "/restock/order",
      { method: "POST", body: JSON.stringify(body) },
    ),
  restockReceived: (proposalId: string, items?: ReceivedLineBody[]) =>
    request<RestockReceivedResult>(`/restock/${encodeURIComponent(proposalId)}/received`, {
      method: "POST",
      ...(items?.length ? { body: JSON.stringify({ items }) } : {}),
    }),
  briefing: (refresh = false) => request<BriefingResponse>(`/briefing/today${refresh ? "?refresh=true" : ""}`),
  briefingAudio: () => request<BriefingAudioResponse>("/briefing/today/audio"),
  loanScore: (refresh = false) => request<LoanScoreResponse>(`/loan-score${refresh ? "?refresh=true" : ""}`),
  runDevJob: (name: DevJobName) => request<DevJobResult>(`/dev/jobs/${encodeURIComponent(name)}/run`, { method: "POST" }),
  simulateVisit: (customerId: string, amount = 150) => request<SimulateVisitResult>("/dev/simulate-visit", { method: "POST", body: JSON.stringify({ customerId, amount }) }),
  dispatchMessages: () => request<DispatchMessagesResult>("/dev/messages/dispatch", { method: "POST" }),
  paytmWebhook: (body: PaytmWebhookBody) => request<PaytmWebhookResult>("/paytm/webhook/link", { method: "POST", body: JSON.stringify(body) }),
  mockCashier: (linkId: string) => request<string>(`/mock-paytm/pay/${encodeURIComponent(linkId)}`, undefined, "text"),
  completeMockCashier: (linkId: string, outcome: "success" | "failure", payerName?: string) =>
    request<MockCashierResult>(`/mock-paytm/pay/${encodeURIComponent(linkId)}/complete`, { method: "POST", body: JSON.stringify({ outcome, payerName }) }, "bare"),
  demoLive: (merchantId?: string) => request<string>(`/demo/live${merchantId ? `?merchantId=${encodeURIComponent(merchantId)}` : ""}`, undefined, "text"),
};
