import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  api,
  getApiBaseUrl,
  getForceDemoMode,
  getMerchantId,
  isDemoEndpoint,
  setApiBaseUrlOverride,
  setForceDemoOverride,
} from "@/api/client";
import { useLiveEvents } from "@/api/live";
import { queryClient } from "@/api/queryClient";
import { useHomeSummary } from "@/api/hooks";
import type { PaymentCheckResponse, PaymentEvent, SummaryReadyEvent, VoiceCommandResponse } from "@/api/types";
import { useLanguage, type UiLanguage } from "@/i18n/LanguageContext";

export type { UiLanguage } from "@/i18n/LanguageContext";

const STORAGE_KEYS = {
  apiBaseUrl: "vyaparai:api_base_url",
  forceDemo: "vyaparai:force_demo",
  soundboxEnabled: "vyaparai:soundbox_enabled",
} as const;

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
  latestSummary: SummaryReadyEvent | null;
  latestSummaryAt: number | null;

  soundboxEnabled: boolean;
  setSoundboxEnabled: (enabled: boolean) => void;
  toggleSoundbox: () => void;

  forceDemo: boolean;
  setForceDemo: (enabled: boolean) => void;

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
  const [soundboxEnabled, setSoundboxEnabledState] = useState(true);
  const [forceDemo, setForceDemoState] = useState(getForceDemoMode());
  const homeSummaryQuery = useHomeSummary();

  // Hydrate persisted demo toggle, API base URL override, and Soundbox setting on startup.
  useEffect(() => {
    let active = true;
    AsyncStorage.multiGet([
      STORAGE_KEYS.apiBaseUrl,
      STORAGE_KEYS.forceDemo,
      STORAGE_KEYS.soundboxEnabled,
    ])
      .then((pairs) => {
        if (!active) return;
        const map = Object.fromEntries(pairs);
        let changed = false;

        if (map[STORAGE_KEYS.apiBaseUrl]) {
          setApiBaseUrlOverride(map[STORAGE_KEYS.apiBaseUrl]);
          setApiUrl(getApiBaseUrl());
          changed = true;
        }
        if (map[STORAGE_KEYS.forceDemo] === "true" || map[STORAGE_KEYS.forceDemo] === "false") {
          const forced = map[STORAGE_KEYS.forceDemo] === "true";
          setForceDemoOverride(forced);
          setForceDemoState(forced);
          changed = true;
        }
        if (map[STORAGE_KEYS.soundboxEnabled] === "false") {
          setSoundboxEnabledState(false);
        }
        if (changed) {
          queryClient.clear();
          setDataVersion((v) => v + 1);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const {
    connected: realtimeConnected,
    lastEvent: lastRealtimeEvent,
    latestPayment,
    latestPaymentAt,
    latestSummary,
    latestSummaryAt,
  } = useLiveEvents({ merchantId, apiUrl, disabled: forceDemo });

  const setSoundboxEnabled = useCallback((enabled: boolean) => {
    setSoundboxEnabledState(enabled);
    AsyncStorage.setItem(STORAGE_KEYS.soundboxEnabled, enabled ? "true" : "false").catch(() => {});
  }, []);

  const toggleSoundbox = useCallback(() => {
    setSoundboxEnabledState((prev) => {
      const next = !prev;
      AsyncStorage.setItem(STORAGE_KEYS.soundboxEnabled, next ? "true" : "false").catch(() => {});
      return next;
    });
  }, []);

  const setForceDemo = useCallback((enabled: boolean) => {
    setForceDemoOverride(enabled);
    setForceDemoState(enabled);
    AsyncStorage.setItem(STORAGE_KEYS.forceDemo, enabled ? "true" : "false").catch(() => {});
    queryClient.clear();
    setDataVersion((v) => v + 1);
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  // Keep merchantId & pendingSuggestions badge synchronized with Home summary & mutations.
  useEffect(() => {
    if (!homeSummaryQuery.data) return;
    const timer = setTimeout(() => {
      setMerchantId(getMerchantId() ?? (isDemoEndpoint("/home/summary") ? null : homeSummaryQuery.data?.merchant.id ?? null));
      setPendingSuggestions(homeSummaryQuery.data?.pendingSuggestions ?? 0);
    }, 0);
    return () => clearTimeout(timer);
  }, [homeSummaryQuery.data]);

  const updateApiUrl = useCallback((url: string) => {
    const cleaned = url.trim().replace(/\/+$/, "");
    setApiBaseUrlOverride(cleaned || null);
    if (cleaned) {
      AsyncStorage.setItem(STORAGE_KEYS.apiBaseUrl, cleaned).catch(() => {});
    } else {
      AsyncStorage.removeItem(STORAGE_KEYS.apiBaseUrl).catch(() => {});
    }
    queryClient.clear();
    setApiUrl(getApiBaseUrl());
    setDataVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (lastRealtimeEvent?.type === "proposal:updated" || dataVersion > 0) {
      api.homeSummary().then((summary) => setPendingSuggestions(summary.pendingSuggestions)).catch(() => {});
    }
  }, [lastRealtimeEvent, dataVersion]);

  useEffect(() => {
    void queryClient.invalidateQueries();
  }, [apiUrl, forceDemo]);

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
        latestSummary,
        latestSummaryAt,
        soundboxEnabled,
        setSoundboxEnabled,
        toggleSoundbox,
        forceDemo,
        setForceDemo,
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
