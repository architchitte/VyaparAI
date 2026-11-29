import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  getRecordingPermissionsAsync,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { api } from "@/api/client";
import { ApiError, type PaymentEvent, type VoiceCommandResponse } from "@/api/types";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { playVoiceReply, speakOnDevice, stopAllSpeech } from "@/utils/audio";
import { hapticSuccess } from "@/utils/haptics";

export type AgentStatus = "idle" | "listening" | "thinking" | "speaking";

export type FeedItem =
  | { id: string; type: "user"; text: string }
  | { id: string; type: "reply" | "summary" | "khata_draft" | "payment_check" | "cash_sale"; res: VoiceCommandResponse }
  | { id: string; type: "live_payment"; payment: PaymentEvent };

export type SnackbarState = { message: string; onUndo?: () => void } | null;

type VoiceAgentValue = {
  status: AgentStatus;
  /** 0..1 mic level while listening. */
  level: number;
  durationMs: number;
  feed: FeedItem[];
  error: string | null;
  keyboardOpen: boolean;
  setKeyboardOpen: (open: boolean) => void;
  toggleListening: () => Promise<void>;
  sendText: (text: string) => Promise<void>;
  replay: (res: VoiceCommandResponse) => void;
  removeItem: (id: string) => void;
  snackbar: SnackbarState;
  showSnackbar: (s: SnackbarState, ms?: number) => void;
};

const MAX_RECORDING_MS = 10_000;
const SILENCE_STOP_MS = 1_500;
const SILENCE_DB_THRESHOLD = -40;

const Ctx = createContext<VoiceAgentValue | null>(null);
let seq = 0;
const nextId = () => `f${Date.now()}-${seq++}`;

function feedTypeFor(res: VoiceCommandResponse): FeedItem["type"] {
  const kind = res.result.kind;
  if (kind === "khata_draft") return "khata_draft";
  if (kind === "payment_check") return "payment_check";
  if (kind === "inventory_cash_sale" || res.intent.intent === "inventory_cash_sale") return "cash_sale";
  if (kind === "sales" || kind === "khata_balance" || kind === "khata_total") return "summary";
  return "reply";
}

export function VoiceAgentProvider({ children }: { children: React.ReactNode }) {
  const { latestPayment, latestPaymentAt, soundboxEnabled } = useApp();
  const { t, uiLanguage } = useTranslation();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const rec = useAudioRecorderState(recorder, 120);

  const [status, setStatus] = useState<AgentStatus>("idle");
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [snackbar, setSnackbar] = useState<SnackbarState>(null);

  const stoppingRef = useRef(false);
  const startedAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const heardSpeechRef = useRef(false);
  const snackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPaymentAt = useRef<number | null>(null);

  const push = useCallback((item: FeedItem) => setFeed((prev) => [item, ...prev].slice(0, 50)), []);
  const removeItem = useCallback((id: string) => setFeed((prev) => prev.filter((f) => f.id !== id)), []);

  const showSnackbar = useCallback((s: SnackbarState, ms = 10_000) => {
    if (snackTimer.current) clearTimeout(snackTimer.current);
    setSnackbar(s);
    if (s) snackTimer.current = setTimeout(() => setSnackbar(null), ms);
  }, []);

  const replay = useCallback((res: VoiceCommandResponse) => {
    void playVoiceReply({
      audioBase64: res.replyAudioBase64,
      mimeType: res.replyAudioMimeType,
      fallbackText: res.replySpeech || res.replyText,
      language: res.language,
      onStatus: (playing) => setStatus(playing ? "speaking" : "idle"),
    });
  }, []);

  const handleResponse = useCallback(
    (res: VoiceCommandResponse, typed: boolean) => {
      if (!typed || res.transcript) push({ id: nextId(), type: "user", text: res.transcript });
      push({ id: nextId(), type: feedTypeFor(res), res } as FeedItem);
      setStatus("idle");
      replay(res);
    },
    [push, replay],
  );

  const handleError = useCallback(
    (err: unknown, fallback: string) => {
      const slow = err instanceof ApiError && (err.code === "TIMEOUT" || err.code === "NETWORK_ERROR");
      setError(slow ? t.speak.networkSlowError : err instanceof Error ? err.message : fallback);
      setStatus("idle");
    },
    [t.speak.networkSlowError],
  );

  const stopAndSubmit = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setStatus("thinking");
    try {
      await recorder.stop();
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      if (!recorder.uri) throw new Error(t.speak.noAudioError);
      const res = await api.voiceAudioCommand(recorder.uri, { language: uiLanguage, tts: true });
      handleResponse(res, false);
    } catch (err) {
      handleError(err, t.speak.audioProcessError);
    } finally {
      stoppingRef.current = false;
    }
  }, [recorder, uiLanguage, handleResponse, handleError, t.speak.noAudioError, t.speak.audioProcessError]);

  const begin = useCallback(async () => {
    setError(null);
    stopAllSpeech();
    try {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      stoppingRef.current = false;
      startedAtRef.current = Date.now();
      lastSpeechAtRef.current = Date.now();
      heardSpeechRef.current = false;
      recorder.record({ forDuration: MAX_RECORDING_MS / 1000 });
      setStatus("listening");
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.startRecordingError);
      setStatus("idle");
    }
  }, [recorder, t.speak.startRecordingError]);

  const toggleListening = useCallback(async () => {
    if (status === "listening") return stopAndSubmit();
    if (status === "thinking") return;
    let perm = await getRecordingPermissionsAsync();
    if (!perm.granted) perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError(t.speak.micDeniedError);
      setKeyboardOpen(true);
      return;
    }
    await begin();
  }, [status, stopAndSubmit, begin, t.speak.micDeniedError]);

  const sendText = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean || status === "thinking") return;
      setError(null);
      stopAllSpeech();
      push({ id: nextId(), type: "user", text: clean });
      setStatus("thinking");
      try {
        const res = await api.voiceTextCommand(clean, uiLanguage, true);
        handleResponse(res, true);
      } catch (err) {
        handleError(err, t.speak.voiceCommandError);
      }
    },
    [status, push, uiLanguage, handleResponse, handleError, t.speak.voiceCommandError],
  );

  // Auto-stop after 10 s or ~1.5 s of silence once speech was heard.
  useEffect(() => {
    if (status !== "listening" || !rec.isRecording) return;
    const now = Date.now();
    const db = rec.metering;
    let stop = rec.durationMillis >= MAX_RECORDING_MS;
    if (!stop && typeof db === "number") {
      if (db > SILENCE_DB_THRESHOLD) {
        heardSpeechRef.current = true;
        lastSpeechAtRef.current = now;
      } else if (heardSpeechRef.current && now - startedAtRef.current > 1200 && now - lastSpeechAtRef.current >= SILENCE_STOP_MS) {
        stop = true;
      }
    }
    if (!stop) return;
    const timer = setTimeout(() => void stopAndSubmit(), 0);
    return () => clearTimeout(timer);
  }, [status, rec.isRecording, rec.durationMillis, rec.metering, stopAndSubmit]);

  // Live payments (socket payment:new) → green card + soundbox voice.
  useEffect(() => {
    if (!latestPayment || !latestPaymentAt || lastPaymentAt.current === latestPaymentAt) return;
    lastPaymentAt.current = latestPaymentAt;
    if (latestPayment.transaction.status && latestPayment.transaction.status !== "SUCCESS") return;
    const timer = setTimeout(() => push({ id: nextId(), type: "live_payment", payment: latestPayment }), 0);
    hapticSuccess();
    if (soundboxEnabled) speakOnDevice(`${Math.round(latestPayment.transaction.amount)} rupaye aaye`, "hi");
    return () => clearTimeout(timer);
  }, [latestPayment, latestPaymentAt, soundboxEnabled, push]);

  useEffect(() => () => {
    if (snackTimer.current) clearTimeout(snackTimer.current);
    stopAllSpeech();
  }, []);

  const level = typeof rec.metering === "number" ? Math.max(0, Math.min(1, (rec.metering + 60) / 50)) : 0;

  return (
    <Ctx.Provider
      value={{
        status, level, durationMs: rec.durationMillis, feed, error, keyboardOpen, setKeyboardOpen,
        toggleListening, sendText, replay, removeItem, snackbar, showSnackbar,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useVoiceAgent() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useVoiceAgent must be used within VoiceAgentProvider");
  return ctx;
}
