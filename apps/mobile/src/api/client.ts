import { Platform } from "react-native";
import { API_BASE_URL } from "@/config/env";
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
} from "./types";

let baseUrlOverride: string | null = null;
let merchantIdOverride: string | null = null;

export function getApiBaseUrl(): string {
  return (baseUrlOverride ?? API_BASE_URL).replace(/\/+$/, "");
}

export function setApiBaseUrlOverride(url: string | null): void {
  const cleaned = url?.trim().replace(/\/+$/, "");
  baseUrlOverride = cleaned || null;
}

export function setMerchantIdOverride(id: string | null): void {
  merchantIdOverride = id?.trim() || null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (merchantIdOverride) {
    headers.set("x-merchant-id", merchantIdOverride);
  }
  if (init?.body && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, { ...init, headers });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    throw new ApiError(0, "NETWORK_ERROR", `API unreachable (${getApiBaseUrl()}): ${msg}`);
  }

  const text = await res.text();
  let json: { data?: T; error?: { code?: string; message?: string; details?: unknown } } = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(res.status, "INVALID_RESPONSE", `Invalid JSON from server (HTTP ${res.status})`);
  }

  if (!res.ok || json.error) {
    throw new ApiError(
      res.status,
      json.error?.code ?? "HTTP_ERROR",
      json.error?.message ?? `Request failed (${res.status})`,
      json.error?.details,
    );
  }
  return json.data as T;
}

export const api = {
  health: () => request<HealthResponse>("/health"),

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

  customerKhata: (customerId: string) => request<CustomerKhataDetail>(`/khata/${customerId}`),

  createKhataEntry: (body: {
    customerId: string;
    type: "credit" | "payment";
    amount: number;
    note?: string;
    source?: "voice" | "manual";
  }) => request<CreateKhataEntryResult>("/khata/entries", { method: "POST", body: JSON.stringify(body) }),

  undoKhataEntry: (entryId: string) =>
    request<{ entry: KhataEntryView; newBalance: number }>(`/khata/entries/${entryId}/undo`, { method: "POST" }),

  searchCustomers: (name: string) =>
    request<{ candidates: CustomerCandidate[] }>(`/customers/search?name=${encodeURIComponent(name)}`),

  createCustomer: (body: { name: string; phone?: string; language?: AppLanguage }) =>
    request<{ id: string; name: string; initials: string; phone: string | null; language: AppLanguage }>(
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

  getProposal: (id: string) => request<ProposalView>(`/proposals/${id}`),

  approveProposal: (id: string, edits?: ProposalEdits) =>
    request<{ proposal: ProposalView; execution: { status: string; details: Record<string, unknown> } }>(
      `/proposals/${id}/approve`,
      { method: "POST", body: JSON.stringify(edits ? { edits } : {}) },
    ),

  rejectProposal: (id: string, reason?: string) =>
    request<ProposalView>(`/proposals/${id}/reject`, {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    }),

  undoProposal: (id: string) =>
    request<{ proposal: ProposalView; undo: { details: Record<string, unknown> } }>(`/proposals/${id}/undo`, {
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

  voiceTextCommand: (text: string, language?: AppLanguage, tts = true) =>
    request<VoiceCommandResponse>("/voice/command", {
      method: "POST",
      body: JSON.stringify({ text, ...(language ? { language } : {}), tts }),
    }),

  voiceAudioCommand: async (audioUri: string, opts?: { language?: AppLanguage; text?: string; tts?: boolean }) => {
    const form = new FormData();
    if (Platform.OS === "web") {
      const resp = await fetch(audioUri);
      const blob = await resp.blob();
      const ext = blob.type.includes("webm") ? "webm" : blob.type.includes("wav") ? "wav" : "m4a";
      form.append("audio", blob, `voice.${ext}`);
    } else {
      const cleanUri = audioUri.split("?")[0];
      const ext = cleanUri.split(".").pop()?.toLowerCase() || "m4a";
      const mime = ext === "wav" ? "audio/wav" : ext === "mp3" ? "audio/mpeg" : ext === "caf" ? "audio/x-caf" : "audio/x-m4a";
      form.append("audio", {
        uri: audioUri,
        name: `voice.${ext}`,
        type: mime,
      } as unknown as Blob);
    }
    if (opts?.language) form.append("language", opts.language);
    if (opts?.text) form.append("text", opts.text);
    form.append("tts", String(opts?.tts ?? true));
    return request<VoiceCommandResponse>("/voice/command", { method: "POST", body: form });
  },

  tts: (text: string, language: AppLanguage = "hi") =>
    request<TtsResponse>("/voice/tts", { method: "POST", body: JSON.stringify({ text, language }) }),
};
