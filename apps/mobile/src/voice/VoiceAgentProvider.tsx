import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, usePathname } from "expo-router";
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
import { invalidateVoiceData } from "@/api/hooks";
import {
  ApiError,
  type AgentActionResult,
  type AppLanguage,
  type PaymentEvent,
  type ProposalView,
  type VoiceCommandResponse,
  type VoiceRequestContext,
} from "@/api/types";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { playVoiceReply, speakOnDevice, stopAllSpeech } from "@/utils/audio";
import { hapticSuccess } from "@/utils/haptics";

export type AgentStatus = "idle" | "listening" | "thinking" | "speaking";
export type AgentActionFeedState = "pending" | "confirmed" | "cancelled" | "undone";

export type FeedItem =
  | { id: string; type: "user"; text: string }
  | {
      id: string;
      type: "action";
      action: AgentActionResult;
      res: VoiceCommandResponse;
      state: AgentActionFeedState;
      confirmedData?: unknown;
      confirmedReplyText?: string;
    }
  | { id: string; type: "reply" | "summary" | "khata_draft" | "payment_check" | "cash_sale" | "reminder_draft"; res: VoiceCommandResponse }
  | { id: string; type: "live_payment"; payment: PaymentEvent }
  | { id: string; type: "evening_summary"; text: string; date: string };

export type SnackbarState = { message: string; onUndo?: () => void } | null;
export type DraftHandlers = { confirm: () => Promise<void> | void; cancel: () => void };

export type VoiceProposalEvent = {
  id: string;
  action: "approved" | "rejected";
  at: number;
};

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
  sendText: (text: string, displayLabel?: string) => Promise<void>;
  sendChip: (value: string, label?: string) => Promise<void>;
  confirmAgentDraft: (draftId: string, edits?: Record<string, unknown>) => Promise<void>;
  cancelAgentDraft: (draftId: string) => Promise<void>;
  undoLastAgentAction: () => Promise<void>;
  replay: (res: VoiceCommandResponse | { replySpeech?: string; replyText: string; language?: AppLanguage }) => void;
  removeItem: (id: string) => void;
  snackbar: SnackbarState;
  showSnackbar: (s: SnackbarState, ms?: number) => void;
  /** Backwards-compatible draft registration hook. */
  registerDraft: (handlers: DraftHandlers) => () => void;
  /** "Aaj ka hisaab taiyaar hai" banner on Home. */
  summaryBanner: boolean;
  dismissSummaryBanner: () => void;
  /** Last suggestion approved/rejected by voice so Suggestions screen can animate "Bheja ✓". */
  lastVoiceProposalEvent: VoiceProposalEvent | null;
};

const SUMMARY_SEEN_KEY = "vyaparai:summary_seen_date";
const SUMMARY_HOUR_IST = 19;
const SESSION_IDLE_MS = 10 * 60 * 1000;
const istNow = () => new Date(Date.now() + 5.5 * 3600_000);
const istDate = () => istNow().toISOString().slice(0, 10);

const MAX_RECORDING_MS = 10_000;
const SILENCE_STOP_MS = 1_500;
const SILENCE_DB_THRESHOLD = -40;

const Ctx = createContext<VoiceAgentValue | null>(null);
let seq = 0;
const nextId = () => `f${Date.now()}-${seq++}`;

const ROUTE_MAP: Record<string, string> = {
  home: "/",
  restock: "/restock",
  regulars: "/regulars",
  briefing: "/briefing",
  khata: "/khata",
  suggestions: "/suggestions",
  inventory: "/inventory",
  vendors: "/vendors",
  loan: "/loan",
  dashboard: "/(tabs)/dashboard",
  profile: "/profile",
  audit: "/audit",
  "payment-check": "/payment-check",
};

function screenFromPathname(pathname: string): string {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/") return "home";
  const seg = clean.split("/").filter(Boolean)[0] ?? "home";
  if (seg === "(tabs)") return clean.includes("dashboard") ? "dashboard" : "home";
  return seg;
}

function synthesiseActions(res: VoiceCommandResponse): AgentActionResult[] {
  if (Array.isArray(res.actions) && res.actions.length > 0) return res.actions;
  return [
    {
      type: (res.intent?.intent as AgentActionResult["type"]) || "unknown",
      status: res.result?.kind === "khata_draft" || res.result?.kind === "reminder_draft" || res.result?.kind === "inventory_cash_sale"
        ? "needs_confirmation"
        : "done",
      replyText: res.replyText,
      replySpeech: res.replySpeech,
      data: res.result,
      navigateTo: res.navigateTo,
    },
  ];
}

export function VoiceAgentProvider({ children }: { children: React.ReactNode }) {
  const {
    latestPayment,
    latestPaymentAt,
    latestSummary,
    latestSummaryAt,
    soundboxEnabled,
    apiUrl,
    focusedProposalId,
    setFocusedProposalId,
    visibleProposalIds,
    setLastVoiceResponse,
    bumpDataVersion,
  } = useApp();
  const { t, uiLanguage } = useTranslation();
  const pathname = usePathname();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const rec = useAudioRecorderState(recorder, 120);

  const [status, setStatus] = useState<AgentStatus>("idle");
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [snackbar, setSnackbar] = useState<SnackbarState>(null);
  const [summaryBanner, setSummaryBanner] = useState(false);
  const [lastVoiceProposalEvent, setLastVoiceProposalEvent] = useState<VoiceProposalEvent | null>(null);

  const stoppingRef = useRef(false);
  const startedAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const heardSpeechRef = useRef(false);
  const snackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPaymentAt = useRef<number | null>(null);
  const lastSummaryAt = useRef<number | null>(null);
  const draftsRef = useRef<{ key: number; handlers: DraftHandlers }[]>([]);
  const draftSeq = useRef(0);

  const sessionIdRef = useRef<string | undefined>(undefined);
  const lastActivityRef = useRef<number>(0);
  const pendingNavigateRef = useRef<string | null>(null);
  const navFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissSummaryBanner = useCallback(() => setSummaryBanner(false), []);
  const push = useCallback((item: FeedItem) => setFeed((prev) => [item, ...prev].slice(0, 60)), []);
  const removeItem = useCallback((id: string) => setFeed((prev) => prev.filter((f) => f.id !== id)), []);

  const showSnackbar = useCallback((s: SnackbarState, ms = 10_000) => {
    if (snackTimer.current) clearTimeout(snackTimer.current);
    setSnackbar(s);
    if (s) snackTimer.current = setTimeout(() => setSnackbar(null), ms);
  }, []);

  const getActiveSessionId = useCallback((): string | undefined => {
    if (sessionIdRef.current && Date.now() - lastActivityRef.current > SESSION_IDLE_MS) {
      sessionIdRef.current = undefined;
    }
    return sessionIdRef.current;
  }, []);

  const buildContext = useCallback((): VoiceRequestContext => ({
    screen: screenFromPathname(pathname),
    ...(focusedProposalId ? { focusedProposalId } : {}),
    ...(visibleProposalIds.length ? { visibleProposalIds } : {}),
  }), [pathname, focusedProposalId, visibleProposalIds]);

  const flushNavigate = useCallback(() => {
    if (navFallbackTimerRef.current) {
      clearTimeout(navFallbackTimerRef.current);
      navFallbackTimerRef.current = null;
    }
    const target = pendingNavigateRef.current;
    pendingNavigateRef.current = null;
    if (!target) return;
    const route = ROUTE_MAP[target];
    if (!route) return;
    const currentScreen = screenFromPathname(pathname);
    if (currentScreen !== target) {
      router.push(route as never);
    }
  }, [pathname]);

  const replay = useCallback(
    (res: VoiceCommandResponse | { replySpeech?: string; replyText: string; language?: AppLanguage }) => {
      const full = "replyAudioBase64" in res ? res : null;
      void playVoiceReply({
        audioBase64: full?.replyAudioBase64 ?? null,
        mimeType: full?.replyAudioMimeType ?? null,
        fallbackText: res.replySpeech || res.replyText,
        language: res.language ?? uiLanguage,
        onStatus: (playing) => {
          setStatus(playing ? "speaking" : "idle");
          if (!playing) flushNavigate();
        },
      });
    },
    [uiLanguage, flushNavigate],
  );

  const registerDraft = useCallback((handlers: DraftHandlers) => {
    const key = ++draftSeq.current;
    draftsRef.current.push({ key, handlers });
    return () => { draftsRef.current = draftsRef.current.filter((d) => d.key !== key); };
  }, []);

  const undoLastAgentAction = useCallback(async () => {
    try {
      setError(null);
      const out = await api.undoLastVoice(getActiveSessionId());
      lastActivityRef.current = Date.now();
      if (out.undone) {
        hapticSuccess();
        invalidateVoiceData();
        bumpDataVersion();
        setFeed((prev) => {
          let updated = false;
          return prev.map((f) => {
            if (!updated && f.type === "action" && f.state === "confirmed") {
              updated = true;
              return { ...f, state: "undone" as const, confirmedReplyText: out.replyText };
            }
            return f;
          });
        });
      }
      showSnackbar({ message: out.replyText }, 5000);
      speakOnDevice(out.replySpeech || out.replyText, uiLanguage);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.voiceCommandError);
    }
  }, [getActiveSessionId, bumpDataVersion, showSnackbar, uiLanguage, t.speak.voiceCommandError]);

  const applyConfirmedUpdate = useCallback(
    (draftId: string, replyText: string, executed: unknown, nextActions?: AgentActionResult[], baseRes?: VoiceCommandResponse) => {
      hapticSuccess();
      invalidateVoiceData();
      bumpDataVersion();
      setFeed((prev) => {
        const mapped = prev.map((f): FeedItem => {
          if (f.type === "action" && f.action.draft?.id === draftId) {
            return {
              ...f,
              state: "confirmed",
              confirmedData: executed,
              confirmedReplyText: replyText,
            };
          }
          return f;
        });
        if (nextActions?.length && baseRes) {
          const extras: FeedItem[] = nextActions.map((act) => ({
            id: nextId(),
            type: "action",
            action: act,
            res: baseRes,
            state: "pending",
          }));
          return [...extras, ...mapped].slice(0, 60);
        }
        return mapped;
      });
      showSnackbar({ message: replyText, onUndo: () => void undoLastAgentAction() }, 8000);
    },
    [bumpDataVersion, showSnackbar, undoLastAgentAction],
  );

  const confirmAgentDraft = useCallback(
    async (draftId: string, edits?: Record<string, unknown>) => {
      try {
        setError(null);
        const out = await api.confirmVoiceDraft(draftId, edits);
        lastActivityRef.current = Date.now();
        applyConfirmedUpdate(draftId, out.replyText, out.executed, out.nextActions, lastResponseRef.current ?? undefined);
        speakOnDevice(out.replySpeech || out.replyText, uiLanguage);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.speak.voiceCommandError);
      }
    },
    [applyConfirmedUpdate, uiLanguage, t.speak.voiceCommandError],
  );

  const cancelAgentDraft = useCallback(
    async (draftId: string) => {
      try {
        setError(null);
        const out = await api.cancelVoiceDraft(draftId);
        lastActivityRef.current = Date.now();
        setFeed((prev) =>
          prev.map((f): FeedItem =>
            f.type === "action" && f.action.draft?.id === draftId
              ? { ...f, state: "cancelled", confirmedReplyText: out.replyText }
              : f,
          ),
        );
        speakOnDevice(out.replySpeech || out.replyText, uiLanguage);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.speak.voiceCommandError);
      }
    },
    [uiLanguage, t.speak.voiceCommandError],
  );

  const lastResponseRef = useRef<VoiceCommandResponse | null>(null);

  const handleResponse = useCallback(
    (res: VoiceCommandResponse, typed: boolean) => {
      lastResponseRef.current = res;
      if (res.sessionId) sessionIdRef.current = res.sessionId;
      lastActivityRef.current = Date.now();
      setLastVoiceResponse(res);

      const actions = synthesiseActions(res);
      let mutated = false;
      let proposalApprovedId: string | null = null;
      let proposalRejectedId: string | null = null;

      setFeed((prev) => {
        let next = [...prev];
        if (!typed && res.transcript) {
          next = [{ id: nextId(), type: "user", text: res.transcript }, ...next];
        }

        const toPrepend: FeedItem[] = [];
        for (const a of actions) {
          if (a.type === "confirm" && a.status === "done") {
            mutated = true;
            const d = (a.data ?? {}) as Record<string, unknown>;
            const confirmedId = typeof d.confirmedDraftId === "string" ? d.confirmedDraftId : null;
            const matchIdx = next.findIndex(
              (f) =>
                f.type === "action" &&
                f.state === "pending" &&
                f.action.draft &&
                (confirmedId ? f.action.draft.id === confirmedId : true),
            );
            if (matchIdx >= 0) {
              const target = next[matchIdx] as Extract<FeedItem, { type: "action" }>;
              next.splice(matchIdx, 1);
              toPrepend.push({ ...target, state: "confirmed", confirmedData: a.data, confirmedReplyText: a.replyText });
            } else {
              toPrepend.push({ id: nextId(), type: "action", action: a, res, state: "confirmed", confirmedData: a.data, confirmedReplyText: a.replyText });
            }
            continue;
          }

          if (a.type === "cancel" && a.status === "done") {
            const d = (a.data ?? {}) as Record<string, unknown>;
            const cancelledId = typeof d.cancelledDraftId === "string" ? d.cancelledDraftId : null;
            const matchIdx = next.findIndex(
              (f) =>
                f.type === "action" &&
                f.state === "pending" &&
                f.action.draft &&
                (cancelledId ? f.action.draft.id === cancelledId : true),
            );
            if (matchIdx >= 0) {
              const target = next[matchIdx] as Extract<FeedItem, { type: "action" }>;
              next.splice(matchIdx, 1);
              toPrepend.push({ ...target, state: "cancelled", confirmedReplyText: a.replyText });
            } else {
              toPrepend.push({ id: nextId(), type: "action", action: a, res, state: "cancelled", confirmedReplyText: a.replyText });
            }
            continue;
          }

          if (a.type === "undo_last" && a.status === "done") {
            mutated = true;
            let matched = false;
            next = next.map((f): FeedItem => {
              if (!matched && f.type === "action" && f.state === "confirmed") {
                matched = true;
                return { ...f, state: "undone", confirmedReplyText: a.replyText };
              }
              return f;
            });
            toPrepend.push({ id: nextId(), type: "action", action: a, res, state: "pending" });
            continue;
          }

          // In-place draft update when same draft.id comes back after a correction (also bring updated draft right below user bubble)
          if (a.draft?.id) {
            const existingIdx = next.findIndex(
              (f) => f.type === "action" && f.action.draft?.id === a.draft!.id && f.state !== "confirmed" && f.state !== "cancelled",
            );
            if (existingIdx >= 0) {
              const existingId = next[existingIdx]!.id;
              next.splice(existingIdx, 1);
              toPrepend.push({ id: existingId, type: "action", action: a, res, state: "pending" });
              continue;
            }
          }

          if (a.type === "proposal_approve" && a.status === "done") {
            mutated = true;
            const d = (a.data ?? {}) as { proposal?: ProposalView; proposalIds?: string[] };
            if (d.proposal?.id) proposalApprovedId = d.proposal.id;
          } else if (a.type === "proposal_reject" && a.status === "done") {
            mutated = true;
            const d = (a.data ?? {}) as { proposal?: ProposalView; proposalId?: string };
            proposalRejectedId = d.proposal?.id ?? d.proposalId ?? null;
          } else if (
            a.status === "done" &&
            ["khata_entry", "inventory_cash_sale", "stock_adjust", "price_update", "add_customer", "add_vendor", "update_contact", "vendor_order", "udhaar_reminder", "payment_followup"].includes(a.type)
          ) {
            mutated = true;
          }

          toPrepend.push({ id: nextId(), type: "action", action: a, res, state: "pending" });
        }

        if (toPrepend.length > 0) {
          if (next[0]?.type === "user") {
            next = [next[0], ...toPrepend, ...next.slice(1)];
          } else {
            next = [...toPrepend, ...next];
          }
        }
        return next.slice(0, 60);
      });

      if (proposalApprovedId) {
        setLastVoiceProposalEvent({ id: proposalApprovedId, action: "approved", at: Date.now() });
        setFocusedProposalId(null);
      } else if (proposalRejectedId) {
        setLastVoiceProposalEvent({ id: proposalRejectedId, action: "rejected", at: Date.now() });
        setFocusedProposalId(null);
      }

      if (mutated) {
        hapticSuccess();
        invalidateVoiceData();
        bumpDataVersion();
        const confirmedAction = actions.find((a) => (a.type === "confirm" || a.type === "proposal_approve") && a.status === "done");
        if (confirmedAction) {
          showSnackbar({ message: confirmedAction.replyText, onUndo: () => void undoLastAgentAction() }, 8000);
        }
      }

      const navTarget = res.navigateTo || actions.find((a) => a.navigateTo)?.navigateTo || null;
      if (navTarget && ROUTE_MAP[navTarget]) {
        pendingNavigateRef.current = navTarget;
        if (navFallbackTimerRef.current) clearTimeout(navFallbackTimerRef.current);
        navFallbackTimerRef.current = setTimeout(flushNavigate, 3500);
      } else {
        pendingNavigateRef.current = null;
      }

      setStatus("idle");
      replay(res);
    },
    [setLastVoiceResponse, setFocusedProposalId, bumpDataVersion, showSnackbar, undoLastAgentAction, flushNavigate, replay],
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
      const res = await api.voiceAudioCommand(recorder.uri, {
        language: uiLanguage,
        tts: true,
        sessionId: getActiveSessionId(),
        context: buildContext(),
      });
      handleResponse(res, false);
    } catch (err) {
      handleError(err, t.speak.audioProcessError);
    } finally {
      stoppingRef.current = false;
    }
  }, [recorder, uiLanguage, getActiveSessionId, buildContext, handleResponse, handleError, t.speak.noAudioError, t.speak.audioProcessError]);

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
    async (text: string, displayLabel?: string) => {
      const clean = text.trim();
      if (!clean || status === "thinking") return;
      setError(null);
      stopAllSpeech();
      push({ id: nextId(), type: "user", text: displayLabel ?? clean });
      setStatus("thinking");
      try {
        const res = await api.voiceTextCommand(clean, uiLanguage, true, {
          sessionId: getActiveSessionId(),
          context: buildContext(),
        });
        handleResponse(res, true);
      } catch (err) {
        handleError(err, t.speak.voiceCommandError);
      }
    },
    [status, push, uiLanguage, getActiveSessionId, buildContext, handleResponse, handleError, t.speak.voiceCommandError],
  );

  const sendChip = useCallback(
    async (value: string, label?: string) => {
      await sendText(value, label ?? value);
    },
    [sendText],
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

  // 7 PM summary: one highlighted card at the top of the feed (replaces an older one) + banner.
  const showSummary = useCallback((text: string, date: string) => {
    setFeed((prev) => [{ id: nextId(), type: "evening_summary", text, date } as FeedItem, ...prev.filter((f) => f.type !== "evening_summary")].slice(0, 60));
    setSummaryBanner(true);
    hapticSuccess();
    AsyncStorage.setItem(SUMMARY_SEEN_KEY, date).catch(() => {});
  }, []);

  useEffect(() => {
    if (!latestSummary || !latestSummaryAt || lastSummaryAt.current === latestSummaryAt) return;
    lastSummaryAt.current = latestSummaryAt;
    if (!latestSummary.text) return;
    const timer = setTimeout(() => showSummary(latestSummary.text, latestSummary.date ?? istDate()), 0);
    return () => clearTimeout(timer);
  }, [latestSummary, latestSummaryAt, showSummary]);

  // App opened after 7 PM: show today's summary once if it exists and wasn't seen yet.
  useEffect(() => {
    if (istNow().getUTCHours() < SUMMARY_HOUR_IST) return;
    let active = true;
    const today = istDate();
    AsyncStorage.getItem(SUMMARY_SEEN_KEY)
      .then(async (seen) => {
        if (seen === today) return;
        const b = await api.briefing();
        if (active && b.text && b.date === today) showSummary(b.text, today);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [showSummary, apiUrl]);

  useEffect(() => () => {
    if (snackTimer.current) clearTimeout(snackTimer.current);
    if (navFallbackTimerRef.current) clearTimeout(navFallbackTimerRef.current);
    stopAllSpeech();
  }, []);

  const level = typeof rec.metering === "number" ? Math.max(0, Math.min(1, (rec.metering + 60) / 50)) : 0;

  return (
    <Ctx.Provider
      value={{
        status,
        level,
        durationMs: rec.durationMillis,
        feed,
        error,
        keyboardOpen,
        setKeyboardOpen,
        toggleListening,
        sendText,
        sendChip,
        confirmAgentDraft,
        cancelAgentDraft,
        undoLastAgentAction,
        replay,
        removeItem,
        snackbar,
        showSnackbar,
        summaryBanner,
        dismissSummaryBanner,
        registerDraft,
        lastVoiceProposalEvent,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

/**
 * Legacy helper retained for backwards-compatibility with older draft cards.
 */
export function useDraftVoiceReply(active: boolean, confirm: () => Promise<void> | void, cancel: () => void) {
  const { registerDraft } = useVoiceAgent();
  const latest = useRef({ confirm, cancel });
  useEffect(() => { latest.current = { confirm, cancel }; });
  useEffect(() => {
    if (!active) return;
    return registerDraft({ confirm: () => latest.current.confirm(), cancel: () => latest.current.cancel() });
  }, [active, registerDraft]);
}

export function useVoiceAgent() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useVoiceAgent must be used within VoiceAgentProvider");
  return ctx;
}
