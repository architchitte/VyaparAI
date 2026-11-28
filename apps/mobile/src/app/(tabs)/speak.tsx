import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getRecordingPermissionsAsync,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { api } from "@/api/client";
import { useAddKhataEntry, useUndoKhataEntry } from "@/api/hooks";
import {
  ApiError,
  type CustomerCandidate,
  type KhataDraftResult,
  type VoiceCommandResponse,
} from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SubScreenHeader,
  TabHeader,
} from "@/components/EditorialUI";
import {
  Amount,
  Avatar,
  Chip,
  PrimaryButton,
  SecondaryButton,
  Snackbar,
  TextLink,
} from "@/components/FoundationUI";
import { KeyboardIcon, MicIcon, VolumeIcon, WaveActivityIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { playVoiceReply, stopAllSpeech } from "@/utils/audio";
import { formatINR } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";

type Step = "idle" | "listening" | "processing" | "result";

const LEVEL_WEIGHTS = [0.45, 0.72, 0.95, 1.0, 0.92, 0.7, 0.48];
const MAX_RECORDING_MS = 10_000;
const SILENCE_STOP_MS = 1_500;
const SILENCE_DB_THRESHOLD = -40;

function resolveRouteForNavigateTo(target: "restock" | "regulars" | "briefing" | "khata") {
  if (target === "restock") return "/restock" as const;
  if (target === "regulars") return "/regulars" as const;
  if (target === "briefing") return "/briefing" as const;
  return "/(tabs)/khata" as const;
}

export default function SpeakScreen() {
  const router = useRouter();
  const standalone = usePathname() === "/voice";
  const insets = useSafeAreaInsets();
  const { bumpDataVersion, setPaymentHandoff, setLastVoiceResponse } = useApp();
  const { t, uiLanguage, isHindi } = useTranslation();

  const addKhataMutation = useAddKhataEntry();
  const undoKhataMutation = useUndoKhataEntry();

  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const recorderState = useAudioRecorderState(recorder, 150);

  const [step, setStep] = useState<Step>("idle");
  const [keyboardMode, setKeyboardMode] = useState(false);
  const [typedText, setTypedText] = useState("");
  const [micExplainerOpen, setMicExplainerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<VoiceCommandResponse | null>(null);
  const [followUpResponse, setFollowUpResponse] = useState<VoiceCommandResponse | null>(null);

  // Editable khata draft state before saving
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerCandidate | null>(null);
  const [draftAmount, setDraftAmount] = useState<number>(0);
  const [draftType, setDraftType] = useState<"credit" | "payment">("credit");
  const [draftNote, setDraftNote] = useState("");

  // Candidate / customer search bottom sheet modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [searchResults, setSearchResults] = useState<CustomerCandidate[]>([]);
  const [searchingCust, setSearchingCust] = useState(false);

  // Edit draft bottom sheet modal
  const [editOpen, setEditOpen] = useState(false);
  const [editAmtText, setEditAmtText] = useState("");
  const [editNoteText, setEditNoteText] = useState("");
  const [editTypeVal, setEditTypeVal] = useState<"credit" | "payment">("credit");

  const [undoBanner, setUndoBanner] = useState<{ entryId: string; message: string } | null>(null);
  const [undoSuccessMsg, setUndoSuccessMsg] = useState<string | null>(null);

  const stoppingRef = useRef(false);
  const recordingStartedAtRef = useRef<number>(0);
  const lastSpeechAtRef = useRef<number>(0);
  const heardSpeechRef = useRef(false);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pulseAnim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (step !== "listening") {
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 1500,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [step, pulseAnim]);

  useEffect(() => {
    return () => {
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
      stopAllSpeech();
    };
  }, []);

  const clearPendingNav = useCallback(() => {
    if (navTimerRef.current) {
      clearTimeout(navTimerRef.current);
      navTimerRef.current = null;
    }
  }, []);

  const replayAudio = useCallback((res: VoiceCommandResponse) => {
    void playVoiceReply({
      audioBase64: res.replyAudioBase64,
      mimeType: res.replyAudioMimeType,
      fallbackText: res.replySpeech || res.replyText,
      language: res.language,
    });
  }, []);

  const handleOutcome = useCallback(
    async (res: VoiceCommandResponse) => {
      clearPendingNav();
      setResponse(res);
      setLastVoiceResponse(res);
      setUndoBanner(null);
      setUndoSuccessMsg(null);

      // Play audio reply (base64 file via expo-file-system + expo-audio, or expo-speech fallback)
      replayAudio(res);

      // 1) Payment check → hand off immediately with cached result + audio
      if (res.result.kind === "payment_check") {
        setPaymentHandoff({
          transcript: res.transcript,
          check: res.result,
          replyText: res.replyText,
          replySpeech: res.replySpeech,
          replyAudioBase64: res.replyAudioBase64,
          replyAudioMimeType: res.replyAudioMimeType,
        });
        setStep("result");
        router.push({ pathname: "/payment-check", params: { amount: String(res.result.amount) } });
        return;
      }

      // 2) Follow-up questions from API → show reply bubble & return to idle so user can speak again
      if (res.result.kind === "needs_input" || res.result.kind === "customer_not_found") {
        setFollowUpResponse(res);
        setStep("idle");
        return;
      }

      setFollowUpResponse(null);

      // 3) Khata draft → populate editable draft state for Confirm Card
      if (res.result.kind === "khata_draft") {
        setSelectedCustomer(res.result.customer);
        setDraftAmount(res.result.amount);
        setDraftType(res.result.entryType);
        setDraftNote(res.result.save.body.note);
        setSearchResults(res.result.candidates);
        setStep("result");
        return;
      }

      setStep("result");

      // 4) navigateTo present (restock / regulars / briefing / khata) → show reply bubble briefly, then navigate
      if (res.navigateTo) {
        const target = resolveRouteForNavigateTo(res.navigateTo);
        navTimerRef.current = setTimeout(() => {
          router.push(target);
        }, 1400);
      }
    },
    [clearPendingNav, replayAudio, router, setLastVoiceResponse, setPaymentHandoff],
  );

  const handleVoiceError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof ApiError && (err.code === "TIMEOUT" || err.code === "NETWORK_ERROR")) {
        setError(t.speak.networkSlowError);
      } else {
        setError(err instanceof Error ? err.message : fallbackMessage);
      }
      setStep("idle");
    },
    [t.speak.networkSlowError],
  );

  const stopAndSubmitRecording = useCallback(async () => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setStep("processing");
    try {
      await recorder.stop();
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      const uri = recorder.uri;
      if (!uri) {
        throw new Error(t.speak.noAudioError);
      }
      const res = await api.voiceAudioCommand(uri, { language: uiLanguage, tts: true });
      await handleOutcome(res);
    } catch (err) {
      handleVoiceError(err, t.speak.audioProcessError);
    } finally {
      stoppingRef.current = false;
    }
  }, [recorder, uiLanguage, handleOutcome, handleVoiceError, t.speak.noAudioError, t.speak.audioProcessError]);

  const beginRecording = useCallback(async () => {
    clearPendingNav();
    setError(null);
    stopAllSpeech();
    try {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      stoppingRef.current = false;
      recordingStartedAtRef.current = Date.now();
      lastSpeechAtRef.current = Date.now();
      heardSpeechRef.current = false;
      recorder.record({ forDuration: MAX_RECORDING_MS / 1000 });
      setStep("listening");
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.startRecordingError);
      setStep("idle");
    }
  }, [clearPendingNav, recorder, t.speak.startRecordingError]);

  const handleMicTap = async () => {
    if (step === "listening" && recorderState.isRecording) {
      await stopAndSubmitRecording();
      return;
    }
    const perm = await getRecordingPermissionsAsync();
    if (!perm.granted) {
      setMicExplainerOpen(true);
      return;
    }
    await beginRecording();
  };

  const handleConfirmPermission = async () => {
    setMicExplainerOpen(false);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError(t.speak.micDeniedError);
      setKeyboardMode(true);
      return;
    }
    await beginRecording();
  };

  // Auto-stop after 10s max OR ~1.5s of silence (when metering reports vocal activity then silence)
  useEffect(() => {
    if (step !== "listening" || !recorderState.isRecording) return;

    if (recorderState.durationMillis >= MAX_RECORDING_MS) {
      const timer = setTimeout(() => {
        void stopAndSubmitRecording();
      }, 0);
      return () => clearTimeout(timer);
    }

    const db = recorderState.metering;
    if (typeof db === "number") {
      const now = Date.now();
      if (db > SILENCE_DB_THRESHOLD) {
        heardSpeechRef.current = true;
        lastSpeechAtRef.current = now;
      } else if (
        heardSpeechRef.current &&
        now - recordingStartedAtRef.current > 1200 &&
        now - lastSpeechAtRef.current >= SILENCE_STOP_MS
      ) {
        const timer = setTimeout(() => {
          void stopAndSubmitRecording();
        }, 0);
        return () => clearTimeout(timer);
      }
    }
  }, [step, recorderState.isRecording, recorderState.durationMillis, recorderState.metering, stopAndSubmitRecording]);

  const runTextCommand = async (phrase: string) => {
    const clean = phrase.trim();
    if (!clean) return;
    clearPendingNav();
    setError(null);
    stopAllSpeech();
    setStep("processing");
    try {
      const res = await api.voiceTextCommand(clean, uiLanguage, true);
      setTypedText("");
      await handleOutcome(res);
    } catch (err) {
      handleVoiceError(err, t.speak.voiceCommandError);
    }
  };

  // Search customers when picker query changes
  useEffect(() => {
    if (!pickerOpen) return;
    const q = pickerSearch.trim();
    const baseCandidates = response?.result.kind === "khata_draft" ? response.result.candidates : [];
    if (!q) {
      const timer = setTimeout(() => setSearchResults(baseCandidates), 0);
      return () => clearTimeout(timer);
    }
    let active = true;
    const timer = setTimeout(() => {
      setSearchingCust(true);
      api
        .searchCustomers(q)
        .then((res) => {
          if (active) setSearchResults(res.candidates);
        })
        .catch(() => {
          if (active) setSearchResults([]);
        })
        .finally(() => {
          if (active) setSearchingCust(false);
        });
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pickerOpen, pickerSearch, response]);

  const handleSaveDraft = async () => {
    if (!selectedCustomer || draftAmount <= 0) return;
    setError(null);
    try {
      const saved = await addKhataMutation.mutateAsync({
        customerId: selectedCustomer.customerId,
        type: draftType,
        amount: draftAmount,
        note: draftNote || response?.transcript || t.speak.voiceNoteFallback,
        source: "voice",
      });
      hapticSuccess();
      setUndoBanner({
        entryId: saved.entry.id,
        message: t.speak.savedSnackbar(formatINR(draftAmount), saved.customerName),
      });
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.saveEntryError);
    }
  };

  const handleUndoSave = async () => {
    if (!undoBanner) return;
    try {
      await undoKhataMutation.mutateAsync(undoBanner.entryId);
      setUndoBanner(null);
      setUndoSuccessMsg(t.speak.undoneSnackbar);
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.undoFailed);
    }
  };

  const openEditModal = () => {
    setEditAmtText(String(draftAmount));
    setEditNoteText(draftNote);
    setEditTypeVal(draftType);
    setEditOpen(true);
  };

  const applyEditModal = () => {
    const parsed = Number(editAmtText);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setDraftAmount(parsed);
    setDraftType(editTypeVal);
    setDraftNote(editNoteText.trim());
    setEditOpen(false);
  };

  const draft: KhataDraftResult | null =
    response?.result.kind === "khata_draft" ? response.result : null;

  const currentBal = selectedCustomer?.balance ?? draft?.currentBalance ?? 0;
  const previewBal = currentBal + (draftType === "credit" ? draftAmount : -draftAmount);
  const paymentExceeds = draftType === "payment" && previewBal < 0;

  const pulseScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.38] });
  const pulseOpacity = pulseAnim.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.45, 0, 0] });

  // Live audio level normalized 0.18..1.0 from recording metering dBFS (-60 to 0)
  const rawDb = recorderState.metering;
  const liveLevel =
    typeof rawDb === "number"
      ? Math.max(0.18, Math.min(1, (rawDb + 60) / 50))
      : 0.35;

  const goToIdle = () => {
    clearPendingNav();
    stopAllSpeech();
    setStep("idle");
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {standalone ? (
        <SubScreenHeader
          title={t.speak.title}
          subtitle={t.speak.subtitle}
          onBack={() => {
            clearPendingNav();
            stopAllSpeech();
            if (router.canGoBack()) router.back();
            else router.replace("/");
          }}
        />
      ) : (
        <TabHeader title={t.speak.title} subtitle={t.speak.subtitle} />
      )}

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* 3-Step Flow Stepper */}
        <View style={styles.stepper}>
          {(
            [
              ["listen", step === "idle" || step === "listening", t.speak.stepListen],
              ["processing", step === "processing", t.speak.stepProcess],
              ["result", step === "result", t.speak.stepConfirm],
            ] as const
          ).map(([key, active, label]) => (
            <Pressable
              key={key}
              onPress={() => {
                if (key === "listen" && step === "result") goToIdle();
              }}
              style={[styles.stepBtn, active && styles.stepBtnActive]}
            >
              <Text style={[styles.stepText, active && styles.stepTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        {error && <ErrorBanner message={error} />}

        {/* STATE 1: IDLE */}
        {step === "idle" && (
          <View style={styles.stepSection}>
            {/* Follow-up question reply bubble from API (e.g. "Kitne rupaye?") */}
            {followUpResponse && (
              <EditorialCard borderColor={COLORS.saffron} style={styles.followUpCard}>
                <View style={styles.replyBubbleHeader}>
                  <Text style={styles.followUpTranscript}>“{followUpResponse.transcript}”</Text>
                  <Pressable
                    onPress={() => replayAudio(followUpResponse)}
                    accessibilityLabel={t.speak.replayAccessibility}
                    style={styles.speakerBtn}
                  >
                    <VolumeIcon size={18} color={COLORS.primary} />
                  </Pressable>
                </View>
                <Text style={styles.replyMainText}>{followUpResponse.replyText}</Text>
              </EditorialCard>
            )}

            <EditorialCard style={styles.listenCard}>
              <EditorialBadge tone="neutral" label={t.speak.badgeIdle} />

              <View style={styles.micRow}>
                <Pressable
                  onPress={() => void handleMicTap()}
                  accessibilityLabel={t.speak.startRecordingAccessibility}
                  style={({ pressed }) => [styles.bigMicBtn, pressed && { opacity: 0.9 }]}
                >
                  <MicIcon size={28} color={COLORS.white} />
                </Pressable>

                <Pressable
                  onPress={() => setKeyboardMode((v) => !v)}
                  accessibilityLabel={keyboardMode ? t.speak.backToMicLabel : t.speak.keyboardBtnLabel}
                  style={({ pressed }) => [
                    styles.keyboardToggleBtn,
                    keyboardMode && styles.keyboardToggleActive,
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <KeyboardIcon size={20} color={keyboardMode ? COLORS.white : COLORS.primary} />
                </Pressable>
              </View>

              <Text style={styles.micHint}>{t.speak.micHint}</Text>
            </EditorialCard>

            {/* Typed input mode (keyboard toggle) OR demo sample chips */}
            {keyboardMode ? (
              <EditorialCard style={{ gap: 10 }}>
                <Text style={styles.uppercaseLabel}>{t.speak.typeOrTapLabel}</Text>
                <View style={styles.typeRow}>
                  <TextInput
                    value={typedText}
                    onChangeText={setTypedText}
                    onSubmitEditing={() => void runTextCommand(typedText)}
                    placeholder={t.speak.typePlaceholder}
                    placeholderTextColor={COLORS.inkMuted}
                    style={styles.typeInput}
                    autoFocus
                  />
                  <EditorialButton
                    title={t.speak.askBtn}
                    disabled={!typedText.trim()}
                    onPress={() => void runTextCommand(typedText)}
                    style={{ paddingHorizontal: 16 }}
                  />
                </View>

                <View style={styles.chipsWrap}>
                  {t.speak.samplePhrases.map((phrase) => (
                    <Pressable
                      key={phrase.command}
                      onPress={() => void runTextCommand(phrase.command)}
                      style={({ pressed }) => [styles.sampleChip, pressed && styles.pressedChip]}
                    >
                      <Text style={styles.sampleChipText}>{phrase.label}</Text>
                    </Pressable>
                  ))}
                </View>
              </EditorialCard>
            ) : (
              <View style={styles.chipsWrap}>
                {t.speak.samplePhrases.slice(0, 4).map((phrase) => (
                  <Pressable
                    key={phrase.command}
                    onPress={() => void runTextCommand(phrase.command)}
                    style={({ pressed }) => [styles.sampleChip, pressed && styles.pressedChip]}
                  >
                    <Text style={styles.sampleChipText}>{phrase.label}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        )}

        {/* STATE 2: LISTENING (never shown together with idle or result) */}
        {step === "listening" && (
          <EditorialCard borderColor={COLORS.primary} style={styles.listenCard}>
            <EditorialBadge tone="accent" label={t.speak.badgeListening} />

            <View style={styles.micStage}>
              <Animated.View
                style={[
                  styles.pulseRing,
                  { transform: [{ scale: pulseScale }], opacity: pulseOpacity },
                ]}
              />
              <Pressable
                onPress={() => void handleMicTap()}
                accessibilityLabel={t.speak.stopRecordingAccessibility}
                style={({ pressed }) => [
                  styles.bigMicBtn,
                  styles.bigMicRecording,
                  pressed && { opacity: 0.9 },
                ]}
              >
                <MicIcon size={28} color={COLORS.white} />
              </Pressable>
            </View>

            {/* Live sound-level bars from recording metering */}
            <View style={styles.waveBarsRow} accessibilityLabel="Audio level meter">
              {LEVEL_WEIGHTS.map((weight, idx) => {
                const height = Math.round(10 + 30 * Math.min(1, liveLevel * weight));
                return <View key={idx} style={[styles.waveBar, { height }]} />;
              })}
            </View>

            <Text style={styles.micHint}>
              {t.speak.recordingDurationHint(Math.round(recorderState.durationMillis / 1000))}
            </Text>
          </EditorialCard>
        )}

        {/* STATE 3: PROCESSING */}
        {step === "processing" && (
          <EditorialCard style={styles.processingCard}>
            <View style={styles.waveBox}>
              <WaveActivityIcon size={28} color={COLORS.primary} />
            </View>
            <Text
              style={[
                styles.processingTitle,
                { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
              ]}
            >
              {t.speak.processingTitle}
            </Text>
            <Text style={styles.processingSub}>{t.speak.processingSub}</Text>
            <ActivityIndicator size="small" color={COLORS.primary} style={{ marginTop: 8 }} />
          </EditorialCard>
        )}

        {/* STATE 4: RESULT */}
        {step === "result" && response && (
          <View style={styles.stepSection}>
            {/* Transcript Chat Bubble */}
            <View style={[styles.transcriptChip, CARD_SHADOW]}>
              <View style={styles.transcriptLeft}>
                <MicIcon size={16} color={COLORS.primary} />
                <Text style={styles.transcriptText} numberOfLines={3}>
                  “{response.transcript}”
                </Text>
              </View>
              <Pressable onPress={goToIdle} hitSlop={8}>
                <Text style={styles.reRecordText}>{t.speak.reRecord}</Text>
              </Pressable>
            </View>

            {/* A) KHATA ENTRY -> CONFIRM CARD */}
            {response.result.kind === "khata_draft" && selectedCustomer && (
              <>
                <EditorialCard borderColor={COLORS.inkPrimary} style={{ gap: 14 }}>
                  <View style={styles.cardHeaderBorder}>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.cardTitle,
                          { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                        ]}
                      >
                        {t.speak.confirmCardTitle}
                      </Text>
                      <Text style={styles.uppercaseLabel}>{t.speak.confirmCardSub}</Text>
                    </View>
                    <Pressable
                      onPress={() => replayAudio(response)}
                      accessibilityLabel={t.speak.replayAccessibility}
                      style={styles.speakerBtn}
                    >
                      <VolumeIcon size={18} color={COLORS.primary} />
                    </Pressable>
                  </View>

                  <View style={styles.custRow}>
                    <View style={styles.custIdentity}>
                      <Avatar name={selectedCustomer.name} size={46} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={styles.custName}>{selectedCustomer.name}</Text>
                        <Pressable
                          onPress={() => {
                            setPickerSearch("");
                            setPickerOpen(true);
                          }}
                        >
                          <Text style={styles.changeCustLink}>
                            {t.speak.notThisCustomer(selectedCustomer.name.split(" ")[0])}
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <Chip
                      tone={draftType === "credit" ? "saffron" : "green"}
                      label={draftType === "credit" ? t.speak.creditChip : t.speak.paidChip}
                    />
                  </View>

                  {/* Amount & New Balance Preview */}
                  <View style={styles.amountBox}>
                    <View>
                      <Text style={styles.uppercaseLabel}>{t.common.amount}</Text>
                      <Amount value={draftAmount} size={32} />
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={styles.uppercaseLabel}>{t.speak.newBalance}</Text>
                      <Text style={styles.newBalText}>
                        {t.speak.totalDueInline(formatINR(previewBal))}
                      </Text>
                    </View>
                  </View>

                  {paymentExceeds && (
                    <View style={styles.warnBox}>
                      <Text style={styles.warnText}>{response.replyText}</Text>
                    </View>
                  )}
                </EditorialCard>

                {!undoBanner && !undoSuccessMsg && (
                  <View style={{ gap: 8 }}>
                    <View style={styles.bottomBtnRow}>
                      <SecondaryButton
                        title={t.speak.editBtn}
                        onPress={openEditModal}
                        style={{ flex: 1, width: "auto" }}
                      />
                      <PrimaryButton
                        title={t.speak.confirmSaveBtn}
                        loading={addKhataMutation.isPending}
                        disabled={paymentExceeds}
                        onPress={() => void handleSaveDraft()}
                        style={{ flex: 1.4, width: "auto" }}
                      />
                    </View>
                    <View style={styles.cancelLinkWrap}>
                      <TextLink title={t.speak.wrongCancel} onPress={goToIdle} />
                    </View>
                  </View>
                )}

                {(undoBanner || undoSuccessMsg) && (
                  <SecondaryButton title={t.speak.speakAnother} onPress={goToIdle} />
                )}
              </>
            )}

            {/* B) OTHER INTENTS (khata_query, sales_query, navigate, unknown) -> REPLY BUBBLE WITH SPEAKER */}
            {response.result.kind !== "khata_draft" && (
              <EditorialCard borderColor={COLORS.primary} style={{ gap: 12 }}>
                <View style={styles.replyHeader}>
                  <EditorialBadge
                    tone="accent"
                    label={t.speak.intentLabels[response.intent.intent]}
                  />
                  <Pressable
                    onPress={() => replayAudio(response)}
                    accessibilityLabel={t.speak.replayAccessibility}
                    style={styles.speakerBtn}
                  >
                    <VolumeIcon size={18} color={COLORS.primary} />
                  </Pressable>
                </View>

                <Text style={styles.replyMainText}>{response.replyText}</Text>

                {response.result.kind === "sales" && (
                  <View style={styles.amountBox}>
                    <View>
                      <Text style={styles.uppercaseLabel}>{t.speak.todaysSalesLabel}</Text>
                      <Amount value={response.result.todaySales} size={28} />
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={styles.uppercaseLabel}>{t.speak.paymentsLabel}</Text>
                      <Text style={styles.newBalText}>{response.result.todayPaymentsCount}</Text>
                    </View>
                  </View>
                )}

                {response.result.kind === "khata_balance" && (
                  <View style={styles.amountBox}>
                    <View>
                      <Text style={styles.uppercaseLabel}>{response.result.customer.name}</Text>
                      <Amount value={response.result.balance} size={28} />
                    </View>
                    <EditorialButton
                      title={t.speak.openLedger}
                      variant="secondary"
                      onPress={() => {
                        if (response.result.kind === "khata_balance") {
                          router.push({
                            pathname: "/customer/[id]",
                            params: { id: response.result.customer.customerId },
                          });
                        }
                      }}
                    />
                  </View>
                )}

                {response.result.kind === "khata_total" && (
                  <View style={styles.amountBox}>
                    <View>
                      <Text style={styles.uppercaseLabel}>
                        {t.speak.totalDueCustomers(response.result.customersWithDues)}
                      </Text>
                      <Amount value={response.result.totalDue} size={28} />
                    </View>
                    <EditorialButton
                      title={t.speak.openKhata}
                      variant="secondary"
                      onPress={() => router.push("/(tabs)/khata")}
                    />
                  </View>
                )}

                {response.navigateTo && (
                  <PrimaryButton
                    title={t.speak.openScreen(response.navigateTo)}
                    onPress={() => {
                      clearPendingNav();
                      if (response.navigateTo) {
                        router.push(resolveRouteForNavigateTo(response.navigateTo));
                      }
                    }}
                  />
                )}

                <SecondaryButton title={t.speak.askSomethingElse} onPress={goToIdle} />
              </EditorialCard>
            )}
          </View>
        )}
      </ScrollView>

      {/* Undo Snackbar after saving Voice Khata entry */}
      {undoBanner && (
        <Snackbar
          message={undoBanner.message}
          onUndo={() => void handleUndoSave()}
          undoLabel={undoKhataMutation.isPending ? "..." : t.common.undo}
        />
      )}
      {!undoBanner && undoSuccessMsg && <Snackbar message={undoSuccessMsg} />}

      {/* Mic Permission Friendly Hindi Explanation Modal */}
      <Modal
        visible={micExplainerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMicExplainerOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12 }} borderColor={COLORS.primary}>
            <View style={styles.permIconWrap}>
              <MicIcon size={24} color={COLORS.primary} />
            </View>
            <Text style={[styles.cardTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
              {t.speak.micPermissionTitle}
            </Text>
            <Text style={styles.permBody}>{t.speak.micPermissionBody}</Text>
            <View style={styles.bottomBtnRow}>
              <SecondaryButton
                title={t.common.cancel}
                onPress={() => setMicExplainerOpen(false)}
                style={{ flex: 1, width: "auto" }}
              />
              <PrimaryButton
                title={t.speak.micPermissionAllow}
                onPress={() => void handleConfirmPermission()}
                style={{ flex: 1.4, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {/* Change Customer Candidate Bottom Sheet */}
      <Modal
        visible={pickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.inkPrimary}>
            <View style={styles.sheetHeader}>
              <Text style={[styles.cardTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {t.speak.changeCustomerTitle}
              </Text>
              <Pressable onPress={() => setPickerOpen(false)} hitSlop={8}>
                <Text style={styles.closeX}>✕</Text>
              </Pressable>
            </View>

            <TextInput
              value={pickerSearch}
              onChangeText={setPickerSearch}
              placeholder={t.speak.searchCustomerPlaceholder}
              placeholderTextColor={COLORS.inkMuted}
              style={styles.sheetSearchInput}
              autoFocus
            />

            <ScrollView style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled">
              {searchingCust ? (
                <Text style={styles.micHint}>{t.speak.searchingCustomers}</Text>
              ) : searchResults.length > 0 ? (
                searchResults.map((cand) => (
                  <Pressable
                    key={cand.customerId}
                    onPress={() => {
                      setSelectedCustomer(cand);
                      setPickerOpen(false);
                    }}
                    style={({ pressed }) => [styles.candidateRow, pressed && styles.pressedChip]}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <Avatar name={cand.name} size={36} />
                      <Text style={styles.candidateName}>{cand.name}</Text>
                    </View>
                    <Text style={styles.candidateBal}>{formatINR(cand.balance)}</Text>
                  </Pressable>
                ))
              ) : (
                <Text style={styles.micHint}>{t.speak.noCustomersFound}</Text>
              )}
            </ScrollView>
          </EditorialCard>
        </View>
      </Modal>

      {/* Edit Khata Draft Bottom Sheet Modal */}
      <Modal visible={editOpen} transparent animationType="slide" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.inkPrimary}>
            <Text
              style={[
                styles.cardTitle,
                { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
              ]}
            >
              {t.speak.editModalTitle}
            </Text>

            <View style={styles.stepper}>
              <Pressable
                onPress={() => setEditTypeVal("credit")}
                style={[styles.stepBtn, editTypeVal === "credit" && styles.stepBtnActive]}
              >
                <Text style={[styles.stepText, editTypeVal === "credit" && styles.stepTextActive]}>
                  {t.speak.creditChip}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setEditTypeVal("payment")}
                style={[styles.stepBtn, editTypeVal === "payment" && styles.stepBtnActive]}
              >
                <Text style={[styles.stepText, editTypeVal === "payment" && styles.stepTextActive]}>
                  {t.speak.paidChip}
                </Text>
              </Pressable>
            </View>

            <TextInput
              value={editAmtText}
              onChangeText={setEditAmtText}
              keyboardType="numeric"
              placeholder={t.common.amountInRupees}
              style={styles.sheetSearchInput}
            />
            <TextInput
              value={editNoteText}
              onChangeText={setEditNoteText}
              placeholder={t.speak.notePlaceholder}
              style={styles.sheetSearchInput}
            />

            <View style={styles.bottomBtnRow}>
              <SecondaryButton
                title={t.common.cancel}
                onPress={() => setEditOpen(false)}
                style={{ flex: 1, width: "auto" }}
              />
              <PrimaryButton
                title={t.common.apply}
                onPress={applyEditModal}
                style={{ flex: 1, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  content: {
    padding: SPACING.md,
    paddingBottom: 120,
    gap: SPACING.md,
  },
  stepper: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  stepBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnActive: {
    backgroundColor: COLORS.primary,
  },
  stepText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  stepTextActive: {
    color: COLORS.white,
  },
  stepSection: {
    gap: SPACING.md,
  },
  followUpCard: {
    backgroundColor: COLORS.accentSoft,
    gap: 8,
  },
  replyBubbleHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  followUpTranscript: {
    flex: 1,
    fontFamily: FONTS.serifItalic,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  listenCard: {
    alignItems: "center",
    gap: 18,
    paddingVertical: 28,
  },
  micRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  micStage: {
    width: 96,
    height: 96,
    alignItems: "center",
    justifyContent: "center",
  },
  pulseRing: {
    position: "absolute",
    width: 96,
    height: 96,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
  },
  bigMicBtn: {
    width: 72,
    height: 72,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  bigMicRecording: {
    backgroundColor: COLORS.warning,
  },
  keyboardToggleBtn: {
    width: 48,
    height: 48,
    borderRadius: RADII.full,
    backgroundColor: COLORS.white,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  keyboardToggleActive: {
    backgroundColor: COLORS.primary,
  },
  waveBarsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 44,
  },
  waveBar: {
    width: 6,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
  },
  micHint: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  uppercaseLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.9,
    textTransform: "uppercase",
    color: COLORS.inkSecondary,
  },
  typeRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  typeInput: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    fontFamily: FONTS.regular,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  sampleChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  pressedChip: {
    backgroundColor: COLORS.borderDefault,
  },
  sampleChipText: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  processingCard: {
    alignItems: "center",
    paddingVertical: 48,
    gap: 10,
  },
  waveBox: {
    width: 56,
    height: 56,
    borderRadius: RADII.full,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  processingTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 20,
    color: COLORS.inkPrimary,
  },
  processingSub: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  transcriptChip: {
    borderRadius: RADII.lg,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  transcriptLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  transcriptText: {
    flex: 1,
    fontFamily: FONTS.serifItalic,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  reRecordText: {
    fontFamily: FONTS.semibold,
    fontSize: 13,
    color: COLORS.primary,
    textDecorationLine: "underline",
  },
  cardHeaderBorder: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  cardTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  speakerBtn: {
    width: 40,
    height: 40,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  custRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  custIdentity: {
    flex: 1,
    minWidth: 170,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  custName: {
    fontFamily: FONTS.bold,
    fontSize: 19,
    color: COLORS.inkPrimary,
  },
  changeCustLink: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.primary,
    textDecorationLine: "underline",
  },
  candidateRow: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  candidateName: {
    fontFamily: FONTS.medium,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  candidateBal: {
    fontFamily: FONTS.mono,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  amountBox: {
    borderRadius: RADII.lg,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    padding: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  newBalText: {
    fontFamily: FONTS.bold,
    fontSize: 17,
    color: COLORS.inkPrimary,
  },
  warnBox: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.warningBg,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    padding: 10,
  },
  warnText: {
    fontFamily: FONTS.medium,
    fontSize: 14,
    color: COLORS.warningInk,
  },
  bottomBtnRow: {
    flexDirection: "row",
    gap: 10,
  },
  cancelLinkWrap: {
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  replyMainText: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 17,
    lineHeight: 26,
    color: COLORS.inkPrimary,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "flex-end",
  },
  sheetCard: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    gap: 12,
    paddingBottom: 28,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  closeX: {
    fontSize: 18,
    color: COLORS.inkSecondary,
    paddingHorizontal: 6,
  },
  sheetSearchInput: {
    minHeight: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    fontFamily: FONTS.regular,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  permIconWrap: {
    width: 48,
    height: 48,
    borderRadius: RADII.full,
    backgroundColor: COLORS.canvasAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  permBody: {
    fontFamily: FONTS.hindiRegular,
    fontSize: 16,
    lineHeight: 24,
    color: COLORS.inkSecondary,
  },
});
