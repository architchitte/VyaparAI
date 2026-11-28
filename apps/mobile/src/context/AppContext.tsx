import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getApiBaseUrl, setApiBaseUrlOverride } from "@/api/client";
import type { PaymentCheckResponse, VoiceCommandResponse } from "@/api/types";

export type UiLanguage = "hi" | "en";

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

  paymentHandoff: PaymentCheckHandoff | null;
  setPaymentHandoff: (h: PaymentCheckHandoff | null) => void;

  lastVoiceResponse: VoiceCommandResponse | null;
  setLastVoiceResponse: (r: VoiceCommandResponse | null) => void;

  apiUrl: string;
  updateApiUrl: (url: string) => void;
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [uiLanguage, setUiLanguage] = useState<UiLanguage>("hi");
  const [merchantId, setMerchantId] = useState<string | null>(null);
  const [pendingSuggestions, setPendingSuggestions] = useState(0);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [lastRealtimeEvent, setLastRealtimeEvent] = useState<{ type: string; at: number } | null>(null);
  const [paymentHandoff, setPaymentHandoff] = useState<PaymentCheckHandoff | null>(null);
  const [lastVoiceResponse, setLastVoiceResponse] = useState<VoiceCommandResponse | null>(null);
  const [apiUrl, setApiUrl] = useState(getApiBaseUrl());

  const socketRef = useRef<Socket | null>(null);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const toggleUiLanguage = useCallback(() => {
    setUiLanguage((prev) => (prev === "hi" ? "en" : "hi"));
  }, []);

  // Load initial merchant id + pending suggestions count
  useEffect(() => {
    let active = true;
    api
      .homeSummary()
      .then((summary) => {
        if (!active) return;
        setMerchantId(summary.merchant.id);
        setPendingSuggestions(summary.pendingSuggestions);
      })
      .catch(() =>
        api
          .health()
          .then((health) => {
            if (active && health.demoMerchantId) setMerchantId(health.demoMerchantId);
          })
          .catch(() => {
            // Offline or unreachable — screens handle retry gracefully
          }),
      );
    return () => {
      active = false;
    };
  }, [apiUrl]);

  const updateApiUrl = useCallback((url: string) => {
    setApiBaseUrlOverride(url);
    setApiUrl(getApiBaseUrl());
    setDataVersion((v) => v + 1);
  }, []);

  // Connect Socket.IO to merchant:<id> room for live payments, khata, and proposals
  useEffect(() => {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    const query = merchantId ? { merchantId } : undefined;
    const socket = io(apiUrl, {
      query,
      transports: ["websocket", "polling"],
      reconnectionAttempts: 10,
      reconnectionDelay: 2000,
    });
    socketRef.current = socket;

    socket.on("connect", () => setRealtimeConnected(true));
    socket.on("disconnect", () => setRealtimeConnected(false));

    const handleEvent = (type: string) => {
      setLastRealtimeEvent({ type, at: Date.now() });
      setDataVersion((v) => v + 1);
      if (type === "proposal:updated") {
        api.homeSummary().then((s) => setPendingSuggestions(s.pendingSuggestions)).catch(() => {});
      }
    };

    socket.on("payment:new", () => handleEvent("payment:new"));
    socket.on("payment:failed", () => handleEvent("payment:failed"));
    socket.on("payment:pending", () => handleEvent("payment:pending"));
    socket.on("khata:updated", () => handleEvent("khata:updated"));
    socket.on("proposal:updated", () => handleEvent("proposal:updated"));

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      setRealtimeConnected(false);
    };
  }, [apiUrl, merchantId]);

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
        dataVersion,
        bumpDataVersion,
        lastRealtimeEvent,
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
