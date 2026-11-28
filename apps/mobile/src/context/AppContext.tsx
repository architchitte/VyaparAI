import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, getApiBaseUrl, getMerchantId, isDemoEndpoint, setApiBaseUrlOverride } from "@/api/client";
import { useLiveEvents } from "@/api/live";
import { queryClient } from "@/api/queryClient";
import { useHomeSummary } from "@/api/hooks";
import type { PaymentCheckResponse, PaymentEvent, VoiceCommandResponse } from "@/api/types";
import { useLanguage, type UiLanguage } from "@/i18n/LanguageContext";

export type { UiLanguage } from "@/i18n/LanguageContext";

export type PaymentCheckHandoff = {
  transcript?: string;
  check: PaymentCheckResponse;
  replyText?: string;
  replySpeech?: string;
  replyAudioBase64?: string | null;
  replyAudioMimeType?: string | null;
};

type AppContextValue = {
  uiLanguage: UiLanguage;
  setUiLanguage: (lang: UiLanguage) => void;
  toggleUiLanguage: () => void;

  merchantId: string | null;
  pendingSuggestions: number;
  setPendingSuggestions: (count: number) => void;

  realtimeConnected: boolean;
  /** Monotonic counter incremented when socket receives payment/khata/proposal events or manual refresh. */
  dataVersion: number;
  bumpDataVersion: () => void;

  lastRealtimeEvent: { type: string; at: number } | null;
  latestPayment: PaymentEvent | null;
  latestPaymentAt: number | null;

  soundboxEnabled: boolean;
  setSoundboxEnabled: (enabled: boolean) => void;
  toggleSoundbox: () => void;

  paymentHandoff: PaymentCheckHandoff | null;
  setPaymentHandoff: (h: PaymentCheckHandoff | null) => void;

  lastVoiceResponse: VoiceCommandResponse | null;
  setLastVoiceResponse: (r: VoiceCommandResponse | null) => void;

  apiUrl: string;
  updateApiUrl: (url: string) => void;
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { uiLanguage, setUiLanguage, toggleUiLanguage } = useLanguage();
  const [merchantId, setMerchantId] = useState<string | null>(getMerchantId());
  const [pendingSuggestions, setPendingSuggestions] = useState(0);
  const [dataVersion, setDataVersion] = useState(0);
  const [paymentHandoff, setPaymentHandoff] = useState<PaymentCheckHandoff | null>(null);
  const [lastVoiceResponse, setLastVoiceResponse] = useState<VoiceCommandResponse | null>(null);
  const [apiUrl, setApiUrl] = useState(getApiBaseUrl());
  const [soundboxEnabled, setSoundboxEnabled] = useState(true);
  const homeSummaryQuery = useHomeSummary();

  const {
    connected: realtimeConnected,
    lastEvent: lastRealtimeEvent,
    latestPayment,
    latestPaymentAt,
  } = useLiveEvents({ merchantId, apiUrl });

  const toggleSoundbox = useCallback(() => {
    setSoundboxEnabled((v) => !v);
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  // Keep the legacy context fields in sync with React Query's live home cache.
  useEffect(() => {
    if (!homeSummaryQuery.data) return;
    const timer = setTimeout(() => {
      setMerchantId(getMerchantId() ?? (isDemoEndpoint("/home/summary") ? null : homeSummaryQuery.data?.merchant.id ?? null));
      setPendingSuggestions(homeSummaryQuery.data?.pendingSuggestions ?? 0);
    }, 0);
    return () => clearTimeout(timer);
  }, [homeSummaryQuery.data]);

  const updateApiUrl = useCallback((url: string) => {
    setApiBaseUrlOverride(url);
    queryClient.clear();
    setApiUrl(getApiBaseUrl());
    setDataVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (lastRealtimeEvent?.type === "proposal:updated") {
      api.homeSummary().then((summary) => setPendingSuggestions(summary.pendingSuggestions)).catch(() => {});
    }
  }, [lastRealtimeEvent]);

  useEffect(() => {
    void queryClient.invalidateQueries();
  }, [apiUrl]);

  return (
    <AppContext.Provider
      value={{
        uiLanguage,
        setUiLanguage,
        toggleUiLanguage,
        merchantId,
        pendingSuggestions,
        setPendingSuggestions,
        realtimeConnected,
        dataVersion: dataVersion + (lastRealtimeEvent?.at ?? 0),
        bumpDataVersion,
        lastRealtimeEvent,
        latestPayment,
        latestPaymentAt,
        soundboxEnabled,
        setSoundboxEnabled,
        toggleSoundbox,
        paymentHandoff,
        setPaymentHandoff,
        lastVoiceResponse,
        setLastVoiceResponse,
        apiUrl,
        updateApiUrl,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
