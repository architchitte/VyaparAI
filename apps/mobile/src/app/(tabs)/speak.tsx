import React, { useEffect, useState } from "react";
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
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { api } from "@/api/client";
import type {
  CustomerCandidate,
  KhataDraftResult,
  VoiceCommandResponse,
} from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  TabHeader,
  SubScreenHeader,
  UndoSnackbar,
} from "@/components/EditorialUI";
import { MicIcon, VolumeIcon, WaveActivityIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { playVoiceReply, stopAllSpeech } from "@/utils/audio";
import { formatINR, getInitials } from "@/utils/format";

type Step = "listening" | "processing" | "confirm";

export default function SpeakScreen() {
  const router = useRouter();
  const standalone = usePathname() === "/voice";
  const insets = useSafeAreaInsets();
  const { bumpDataVersion, setPaymentHandoff, setLastVoiceResponse } = useApp();
  const { t, uiLanguage, isHindi } = useTranslation();

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder);

  const [step, setStep] = useState<Step>("listening");
  const [typedText, setTypedText] = useState("");
  const [customPreview, setCustomPreview] = useState<string | null>(null);
  const livePreview = customPreview ?? t.speak.defaultPreview;
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<VoiceCommandResponse | null>(null);

  // Editable draft overrides (before merchant clicks save)
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerCandidate | null>(null);
  const [draftAmount, setDraftAmount] = useState<number>(0);
  const [draftType, setDraftType] = useState<"credit" | "payment">("credit");
  const [draftNote, setDraftNote] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editAmtText, setEditAmtText] = useState("");
  const [editNoteText, setEditNoteText] = useState("");
  const [editTypeVal, setEditTypeVal] = useState<"credit" | "payment">("credit");

  const [saving, setSaving] = useState(false);
  const [undoBanner, setUndoBanner] = useState<{ entryId: string; message: string } | null>(null);
  const [undoing, setUndoing] = useState(false);

  // Quick missing-amount input if agent says needs_input
  const [missingInput, setMissingInput] = useState("");

  // Pulse animation while recording
  const [pulseAnim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!recorderState.isRecording) {
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [recorderState.isRecording, pulseAnim]);

  useEffect(() => {
    return () => {
      stopAllSpeech();
    };
  }, []);

  const handleOutcome = async (res: VoiceCommandResponse) => {
    setResponse(res);
    setLastVoiceResponse(res);
    setUndoBanner(null);

    if (res.result.kind === "khata_draft") {
      setSelectedCustomer(res.result.customer);
      setDraftAmount(res.result.amount);
      setDraftType(res.result.entryType);
      setDraftNote(res.result.save.body.note);
    }

    // Play audio reply (Sarvam MP3 or on-device TTS fallback)
    void playVoiceReply({
      audioBase64: res.replyAudioBase64,
      mimeType: res.replyAudioMimeType,
      fallbackText: res.replySpeech || res.replyText,
      language: res.language,
    });

    if (res.result.kind === "payment_check") {
      setPaymentHandoff({
        transcript: res.transcript,
        check: res.result,
        replyText: res.replyText,
        replySpeech: res.replySpeech,
        replyAudioBase64: res.replyAudioBase64,
        replyAudioMimeType: res.replyAudioMimeType,
      });
      setStep("confirm");
      router.push({ pathname: "/payment-check", params: { amount: String(res.result.amount) } });
      return;
    }

    setStep("confirm");
  };

  const runTextCommand = async (phrase: string, displayLabel?: string) => {
    const clean = phrase.trim();
    if (!clean) return;
    setError(null);
    setCustomPreview(`“${displayLabel ?? clean}”`);
    setStep("processing");
    try {
      const res = await api.voiceTextCommand(clean, uiLanguage, true);
      setTypedText("");
      await handleOutcome(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.voiceCommandError);
      setStep("listening");
    }
  };

  const toggleRecording = async () => {
    setError(null);
    if (recorderState.isRecording) {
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
        setError(err instanceof Error ? err.message : t.speak.audioProcessError);
        setStep("listening");
      }
      return;
    }

    try {
      stopAllSpeech();
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setError(t.speak.micDeniedError);
        return;
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setStep("listening");
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.startRecordingError);
    }
  };

  const handleSaveDraft = async () => {
    if (!selectedCustomer || draftAmount <= 0) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api.createKhataEntry({
        customerId: selectedCustomer.customerId,
        type: draftType,
        amount: draftAmount,
        note: draftNote || response?.transcript || t.speak.voiceNoteFallback,
        source: "voice",
      });
      setUndoBanner({
        entryId: saved.entry.id,
        message: t.speak.savedSnackbar(formatINR(draftAmount), saved.customerName),
      });
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.speak.saveEntryError);
    } finally {
      setSaving(false);
    }
  };

  const handleUndoSave = async () => {
    if (!undoBanner) return;
    setUndoing(true);
    try {
      await api.undoKhataEntry(undoBanner.entryId);
      setUndoBanner(null);
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.undoFailed);
    } finally {
      setUndoing(false);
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

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {standalone ? (
        <SubScreenHeader
          title={t.speak.title}
          subtitle={t.speak.subtitle}
          onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          right={
            response ? (
              <Pressable
                onPress={() =>
                  void playVoiceReply({
                    audioBase64: response.replyAudioBase64,
                    mimeType: response.replyAudioMimeType,
                    fallbackText: response.replySpeech || response.replyText,
                    language: response.language,
                  })
                }
                style={styles.iconBtn}
                accessibilityLabel={t.speak.replayAccessibility}
              >
                <VolumeIcon size={18} color={COLORS.inkPrimary} />
              </Pressable>
            ) : undefined
          }
        />
      ) : (
        <TabHeader
          title={t.speak.title}
          subtitle={t.speak.subtitle}
          right={
            response ? (
              <Pressable
                onPress={() =>
                  void playVoiceReply({
                    audioBase64: response.replyAudioBase64,
                    mimeType: response.replyAudioMimeType,
                    fallbackText: response.replySpeech || response.replyText,
                    language: response.language,
                  })
                }
                style={styles.iconBtn}
                accessibilityLabel={t.speak.replayAccessibility}
              >
                <VolumeIcon size={18} color={COLORS.inkPrimary} />
              </Pressable>
            ) : undefined
          }
        />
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
              ["listening", t.speak.stepListen],
              ["processing", t.speak.stepProcess],
              ["confirm", t.speak.stepConfirm],
            ] as const
          ).map(([key, label]) => {
            const active = step === key;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  if (key === "confirm" && !response) return;
                  if (key !== "processing") setStep(key);
                }}
                style={[styles.stepBtn, active && styles.stepBtnActive]}
              >
                <Text style={[styles.stepText, active && styles.stepTextActive]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>

        {error && <ErrorBanner message={error} />}

        {/* STEP 1: LISTENING */}
        {step === "listening" && (
          <View style={styles.stepSection}>
            <EditorialCard style={styles.listenCard}>
              <EditorialBadge
                tone="accent"
                label={recorderState.isRecording ? t.speak.badgeListening : t.speak.badgeTapToSpeak}
              />

              <View style={styles.micStage}>
                {recorderState.isRecording && (
                  <Animated.View
                    style={[
                      styles.pulseRing,
                      { transform: [{ scale: pulseScale }], opacity: pulseOpacity },
                    ]}
                  />
                )}
                <Pressable
                  onPress={() => void toggleRecording()}
                  accessibilityLabel={
                    recorderState.isRecording
                      ? t.speak.stopRecordingAccessibility
                      : t.speak.startRecordingAccessibility
                  }
                  style={({ pressed }) => [
                    styles.bigMicBtn,
                    recorderState.isRecording && styles.bigMicRecording,
                    pressed && { opacity: 0.9 },
                  ]}
                >
                  <MicIcon size={26} color={COLORS.white} />
                </Pressable>
              </View>

              <Text style={styles.micHint}>
                {recorderState.isRecording
                  ? t.speak.recordingDurationHint(Math.round(recorderState.durationMillis / 1000))
                  : t.speak.micHint}
              </Text>

              <View style={styles.quoteBox}>
                <Text style={styles.quoteText}>{livePreview}</Text>
              </View>
            </EditorialCard>

            {/* Typed / Demo Fallback Input */}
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
                    onPress={() => void runTextCommand(phrase.command, phrase.label)}
                    style={({ pressed }) => [styles.sampleChip, pressed && styles.pressedChip]}
                  >
                    <Text style={styles.sampleChipText}>{phrase.label}</Text>
                  </Pressable>
                ))}
              </View>
            </EditorialCard>
          </View>
        )}

        {/* STEP 2: PROCESSING */}
        {step === "processing" && (
          <EditorialCard style={styles.processingCard}>
            <View style={styles.waveBox}>
              <WaveActivityIcon size={28} color={COLORS.accentInk} />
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
            <ActivityIndicator size="small" color={COLORS.inkPrimary} style={{ marginTop: 8 }} />
          </EditorialCard>
        )}

        {/* STEP 3: CONFIRMATION / RESULT */}
        {step === "confirm" && response && (
          <View style={styles.stepSection}>
            {/* Spoken Transcript Chip */}
            <View style={[styles.transcriptChip, CARD_SHADOW]}>
              <View style={styles.transcriptLeft}>
                <MicIcon size={16} color={COLORS.inkSecondary} />
                <Text style={styles.transcriptText} numberOfLines={2}>
                  “{response.transcript}”
                </Text>
              </View>
              <Pressable onPress={() => setStep("listening")} hitSlop={8}>
                <Text style={styles.reRecordText}>{t.speak.reRecord}</Text>
              </Pressable>
            </View>

            {/* A) KHATA DRAFT CARD (Stitch 02-voice-khata-entry.html) */}
            {response.result.kind === "khata_draft" && selectedCustomer && (
              <>
                <EditorialCard borderColor={COLORS.inkPrimary} style={{ gap: 14 }}>
                  <View style={styles.cardHeaderBorder}>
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

                  <View style={styles.custRow}>
                    <View style={styles.custIdentity}>
                      <View style={styles.custAvatar}>
                        <Text style={styles.custAvatarText}>
                          {selectedCustomer.initials || getInitials(selectedCustomer.name)}
                        </Text>
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.custName}>{selectedCustomer.name}</Text>
                        {response.result.candidates.length > 0 && (
                          <Pressable onPress={() => setPickerOpen(!pickerOpen)}>
                            <Text style={styles.changeCustLink}>
                              {t.speak.notThisCustomer(selectedCustomer.name.split(" ")[0])}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    </View>

                    <EditorialBadge
                      tone={draftType === "credit" ? "warning" : "success"}
                      label={draftType === "credit" ? t.common.creditType : t.common.paymentType}
                    />
                  </View>

                  {/* Candidate Switcher */}
                  {pickerOpen && (
                    <View style={styles.candidateBox}>
                      {response.result.candidates.map((cand) => (
                        <Pressable
                          key={cand.customerId}
                          onPress={() => {
                            setSelectedCustomer(cand);
                            setPickerOpen(false);
                          }}
                          style={styles.candidateRow}
                        >
                          <Text style={styles.candidateName}>{cand.name}</Text>
                          <Text style={styles.candidateBal}>{formatINR(cand.balance)}</Text>
                        </Pressable>
                      ))}
                    </View>
                  )}

                  {/* Amount & New Balance Box */}
                  <View style={styles.amountBox}>
                    <View>
                      <Text style={styles.uppercaseLabel}>{t.common.amount}</Text>
                      <Text style={styles.draftAmount}>{formatINR(draftAmount)}</Text>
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

                {undoBanner && (
                  <UndoSnackbar message={undoBanner.message} onAction={handleUndoSave} busy={undoing} />
                )}

                {!undoBanner && (
                  <View style={{ gap: 8 }}>
                    <View style={styles.bottomBtnRow}>
                      <EditorialButton
                        title={t.speak.editBtn}
                        variant="secondary"
                        onPress={openEditModal}
                      />
                      <EditorialButton
                        title={t.speak.confirmSaveBtn}
                        loading={saving}
                        disabled={paymentExceeds}
                        onPress={() => void handleSaveDraft()}
                        style={{ flex: 1 }}
                      />
                    </View>
                    <Pressable
                      onPress={() => {
                        stopAllSpeech();
                        setStep("listening");
                      }}
                      style={styles.cancelLinkWrap}
                    >
                      <Text style={styles.cancelLinkText}>{t.speak.wrongCancel}</Text>
                    </Pressable>
                  </View>
                )}

                {undoBanner && (
                  <EditorialButton
                    title={t.speak.speakAnother}
                    variant="secondary"
                    onPress={() => {
                      setUndoBanner(null);
                      setStep("listening");
                    }}
                  />
                )}
              </>
            )}

            {/* B) OTHER INTENTS (khata_balance, khata_total, sales, navigate, needs_input, unknown) */}
            {response.result.kind !== "khata_draft" && (
              <EditorialCard borderColor={COLORS.inkPrimary} style={{ gap: 12 }}>
                <View style={styles.replyHeader}>
                  <EditorialBadge
                    tone="accent"
                    label={t.speak.intentLabels[response.intent.intent]}
                  />
                  <Text style={styles.timingLabel}>
                    {response.intentSource} · {(response.timings.totalMs / 1000).toFixed(1)}s
                  </Text>
                </View>

                <Text style={styles.replyMainText}>{response.replyText}</Text>

                {response.result.kind === "sales" && (
                  <View style={styles.amountBox}>
                    <View>
                      <Text style={styles.uppercaseLabel}>{t.speak.todaysSalesLabel}</Text>
                      <Text style={styles.draftAmount}>{formatINR(response.result.todaySales)}</Text>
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
                      <Text style={styles.draftAmount}>{formatINR(response.result.balance)}</Text>
                    </View>
                    <EditorialButton
                      title={t.speak.openLedger}
                      variant="secondary"
                      onPress={() => {
                        if (response.result.kind === "khata_balance") {
                          router.push({ pathname: "/customer/[id]", params: { id: response.result.customer.customerId } });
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
                      <Text style={styles.draftAmount}>{formatINR(response.result.totalDue)}</Text>
                    </View>
                    <EditorialButton
                      title={t.speak.openKhata}
                      variant="secondary"
                      onPress={() => router.push("/(tabs)/khata")}
                    />
                  </View>
                )}

                {response.result.kind === "needs_input" && response.result.missing === "amount" && (
                  <View style={styles.typeRow}>
                    <TextInput
                      value={missingInput}
                      onChangeText={setMissingInput}
                      keyboardType="numeric"
                      placeholder={t.speak.enterAmountPlaceholder}
                      style={styles.typeInput}
                    />
                    <EditorialButton
                      title={t.common.send}
                      onPress={() => {
                        const prefix =
                          response.result.kind === "needs_input" && response.result.customerName
                            ? `${response.result.customerName} ka ${missingInput} ${
                                response.result.entryType === "payment" ? "jama" : "udhaar"
                              }`
                            : `${missingInput} aaya kya?`;
                        setMissingInput("");
                        void runTextCommand(prefix);
                      }}
                    />
                  </View>
                )}

                {response.navigateTo && (
                  <EditorialButton
                    title={t.speak.openScreen(response.navigateTo)}
                    onPress={() => {
                      if (response.navigateTo === "restock") router.push("/(tabs)/stock");
                      else if (response.navigateTo === "regulars") {
                        router.push({ pathname: "/(tabs)/suggestions", params: { filter: "regulars" } });
                      } else if (response.navigateTo === "briefing") router.push("/briefing");
                      else if (response.navigateTo === "khata") router.push("/(tabs)/khata");
                    }}
                  />
                )}

                <EditorialButton
                  title={t.speak.askSomethingElse}
                  variant="secondary"
                  onPress={() => setStep("listening")}
                />
              </EditorialCard>
            )}
          </View>
        )}
      </ScrollView>

      {/* Edit Khata Draft Modal */}
      <Modal visible={editOpen} transparent animationType="fade" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12 }} borderColor={COLORS.inkPrimary}>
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
                  {t.common.creditType}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setEditTypeVal("payment")}
                style={[styles.stepBtn, editTypeVal === "payment" && styles.stepBtnActive]}
              >
                <Text style={[styles.stepText, editTypeVal === "payment" && styles.stepTextActive]}>
                  {t.common.paymentType}
                </Text>
              </Pressable>
            </View>

            <TextInput
              value={editAmtText}
              onChangeText={setEditAmtText}
              keyboardType="numeric"
              placeholder={t.common.amountInRupees}
              style={styles.typeInput}
            />
            <TextInput
              value={editNoteText}
              onChangeText={setEditNoteText}
              placeholder={t.speak.notePlaceholder}
              style={styles.typeInput}
            />

            <View style={styles.bottomBtnRow}>
              <EditorialButton title={t.common.cancel} variant="secondary" onPress={() => setEditOpen(false)} />
              <EditorialButton title={t.common.apply} onPress={applyEditModal} style={{ flex: 1 }} />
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
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    padding: SPACING.md,
    paddingBottom: 36,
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
    backgroundColor: COLORS.inkPrimary,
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
  listenCard: {
    alignItems: "center",
    gap: 18,
    paddingVertical: 28,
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
    borderRadius: RADII.md,
    backgroundColor: COLORS.accentPrimary,
  },
  bigMicBtn: {
    width: 68,
    height: 68,
    borderRadius: RADII.md,
    backgroundColor: COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  bigMicRecording: {
    backgroundColor: COLORS.errorInk,
  },
  micHint: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  quoteBox: {
    width: "100%",
    borderRadius: RADII.lg,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    padding: SPACING.md,
    alignItems: "center",
  },
  quoteText: {
    fontFamily: FONTS.serifItalic,
    fontSize: 18,
    lineHeight: 26,
    color: COLORS.inkPrimary,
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
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  sampleChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  pressedChip: {
    backgroundColor: COLORS.borderDefault,
  },
  sampleChipText: {
    fontFamily: FONTS.regular,
    fontSize: 12,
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
    borderRadius: RADII.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accentPrimary,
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
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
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
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  reRecordText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkPrimary,
    textDecorationLine: "underline",
  },
  cardHeaderBorder: {
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  cardTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 18,
    color: COLORS.inkPrimary,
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
    alignItems: "flex-start",
    gap: 10,
  },
  custAvatar: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  custAvatarText: {
    fontFamily: FONTS.semibold,
    fontSize: 17,
    color: COLORS.inkPrimary,
  },
  custName: {
    fontFamily: FONTS.bold,
    fontSize: 19,
    color: COLORS.inkPrimary,
  },
  changeCustLink: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkSecondary,
    textDecorationLine: "underline",
  },
  candidateBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.canvasAlt,
    overflow: "hidden",
  },
  candidateRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderDefault,
  },
  candidateName: {
    fontFamily: FONTS.medium,
    fontSize: 14,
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
  draftAmount: {
    fontFamily: FONTS.display,
    fontSize: 32,
    lineHeight: 38,
    color: COLORS.inkPrimary,
  },
  newBalText: {
    fontFamily: FONTS.bold,
    fontSize: 18,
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
    fontSize: 13,
    color: COLORS.warningInk,
  },
  bottomBtnRow: {
    flexDirection: "row",
    gap: 8,
  },
  cancelLinkWrap: {
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelLinkText: {
    fontFamily: FONTS.medium,
    fontSize: 14,
    color: COLORS.inkSecondary,
    textDecorationLine: "underline",
  },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  timingLabel: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkSecondary,
  },
  replyMainText: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 17,
    lineHeight: 25,
    color: COLORS.inkPrimary,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
});
