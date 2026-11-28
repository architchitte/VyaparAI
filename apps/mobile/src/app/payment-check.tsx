import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import type { PaymentCheckResponse, PaymentView } from "@/api/types";
import { hapticSuccess } from "@/utils/haptics";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SectionTitle,
  SubScreenHeader,
} from "@/components/EditorialUI";
import { PrimaryButton } from "@/components/FoundationUI";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  MicIcon,
  ShieldCheckIcon,
  VolumeIcon,
  XCircleIcon,
} from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { playVoiceReply, stopAllSpeech } from "@/utils/audio";
import { formatINR } from "@/utils/format";

const QUICK_AMOUNTS = [50, 340, 500, 685];

export default function PaymentCheckScreen() {
  useKeepAwake();
  const router = useRouter();
  const params = useLocalSearchParams<{ amount?: string }>();
  const insets = useSafeAreaInsets();
  const {
    paymentHandoff,
    setPaymentHandoff,
    dataVersion,
    latestPayment,
    latestPaymentAt,
  } = useApp();
  const { t, uiLanguage, isHindi } = useTranslation();

  const [initialHandoff] = useState(() => paymentHandoff);
  const paramAmountNum =
    params.amount && Number.isFinite(Number(params.amount)) && Number(params.amount) > 0
      ? Number(params.amount)
      : null;

  const initialAmount = initialHandoff?.check.amount ?? paramAmountNum;
  const [amountInput, setAmountInput] = useState<string>(
    initialAmount ? String(initialAmount) : "",
  );
  const [checkedAmount, setCheckedAmount] = useState<number | null>(initialAmount);
  const [check, setCheck] = useState<PaymentCheckResponse | null>(
    initialHandoff?.check ?? null,
  );
  const [recentFallback, setRecentFallback] = useState<PaymentView[]>([]);
  const [handoffAudio, setHandoffAudio] = useState<{
    audioBase64?: string | null;
    mimeType?: string | null;
    speech?: string;
  } | null>(
    initialHandoff
      ? {
          audioBase64: initialHandoff.replyAudioBase64,
          mimeType: initialHandoff.replyAudioMimeType,
          speech: initialHandoff.replySpeech || initialHandoff.replyText,
        }
      : null,
  );
  const [hasVoiceTranscript, setHasVoiceTranscript] = useState<boolean>(
    Boolean(initialHandoff?.transcript),
  );
  const [liveFlipped, setLiveFlipped] = useState(false);

  const [loading, setLoading] = useState(Boolean(paramAmountNum && !initialHandoff));
  const [error, setError] = useState<string | null>(null);

  const [flipAnim] = useState(() => new Animated.Value(1));
  const lastLivePaymentAt = useRef<number | null>(null);

  const triggerFlipAnimation = useCallback(() => {
    flipAnim.setValue(0.95);
    Animated.spring(flipAnim, {
      toValue: 1,
      friction: 6,
      tension: 110,
      useNativeDriver: true,
    }).start();
  }, [flipAnim]);

  const runCheck = useCallback(
    async (amtValue?: number) => {
      const amt = amtValue ?? Number(amountInput);
      if (!Number.isFinite(amt) || amt <= 0) {
        setError(t.common.invalidPositiveAmount);
        return;
      }
      setLoading(true);
      setError(null);
      setLiveFlipped(false);
      if (amtValue !== undefined || Number(amountInput) !== checkedAmount) {
        setHasVoiceTranscript(false);
        setHandoffAudio(null);
      }
      setCheckedAmount(amt);
      try {
        const res = await api.checkPayment(amt, 10);
        setCheck(res);
        setRecentFallback(res.recent);
        if (res.status === "received") hapticSuccess();
      } catch (err) {
        setError(err instanceof Error ? err.message : t.paymentCheck.loadError);
      } finally {
        setLoading(false);
      }
    },
    [amountInput, checkedAmount, t.common.invalidPositiveAmount, t.paymentCheck.loadError],
  );

  // Initial load: either clear handoff, check route param amount, or load recent 4 payments for prompt screen
  useEffect(() => {
    if (initialHandoff) {
      setPaymentHandoff(null);
      return;
    }
    let active = true;
    if (paramAmountNum) {
      api
        .checkPayment(paramAmountNum, 10)
        .then((res) => {
          if (!active) return;
          setCheck(res);
          setRecentFallback(res.recent);
          setError(null);
        })
        .catch((err) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : t.paymentCheck.loadError);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      api
        .transactions(4)
        .then((res) => {
          if (!active) return;
          setRecentFallback(res.transactions.slice(0, 4));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [initialHandoff, paramAmountNum, setPaymentHandoff, t.paymentCheck.loadError]);

  // LIVE FLIP: if payment:new arrives for the currently checked amount, automatically re-check and animate
  useEffect(() => {
    if (!latestPayment || !latestPaymentAt || !checkedAmount) return;
    if (lastLivePaymentAt.current === latestPaymentAt) return;
    lastLivePaymentAt.current = latestPaymentAt;

    if (Math.round(latestPayment.transaction.amount) !== Math.round(checkedAmount)) {
      return;
    }

    let active = true;
    api
      .checkPayment(checkedAmount, 10)
      .then((res) => {
        if (!active) return;
        setCheck(res);
        setRecentFallback(res.recent);
        if (res.status === "received") {
          hapticSuccess();
          setLiveFlipped(true);
          triggerFlipAnimation();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [latestPayment, latestPaymentAt, checkedAmount, triggerFlipAnimation]);

  // General background refresh on reconnect / dataVersion
  useEffect(() => {
    if (dataVersion === 0 || !checkedAmount) return;
    let active = true;
    api
      .checkPayment(checkedAmount, 10)
      .then((res) => {
        if (!active) return;
        setCheck(res);
        setRecentFallback(res.recent);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataVersion, checkedAmount]);

  useEffect(() => () => stopAllSpeech(), []);

  const replayAnswer = async () => {
    if (!check) return;
    if (handoffAudio?.audioBase64) {
      await playVoiceReply({
        audioBase64: handoffAudio.audioBase64,
        mimeType: handoffAudio.mimeType,
        fallbackText: handoffAudio.speech || "",
        language: uiLanguage,
      });
      return;
    }

    const match = check.matches[0];
    let text = handoffAudio?.speech || t.paymentCheck.speechNotReceived;
    if (!handoffAudio?.speech) {
      if (check.status === "received" && match) {
        text = check.verified
          ? t.paymentCheck.speechReceivedVerified(match.amount)
          : t.paymentCheck.speechReceived(match.amount, match.name);
      } else if (check.status === "pending") {
        text = t.paymentCheck.speechPending;
      } else if (check.status === "failed") {
        text = t.paymentCheck.speechFailed;
      }
    }

    try {
      const tts = await api.tts(text, uiLanguage);
      await playVoiceReply({
        audioBase64: tts.audioBase64,
        mimeType: tts.mimeType,
        fallbackText: text,
        language: uiLanguage,
      });
    } catch {
      await playVoiceReply({ fallbackText: text, language: uiLanguage });
    }
  };

  const spokenBubble =
    hasVoiceTranscript && initialHandoff?.transcript
      ? `“${initialHandoff.transcript}”`
      : checkedAmount
        ? t.paymentCheck.defaultSpokenBubble(checkedAmount)
        : null;

  const statusMeta = (() => {
    if (!check) {
      return {
        border: COLORS.borderDefault,
        iconBg: COLORS.primary,
        ink: COLORS.inkPrimary,
        title: t.paymentCheck.statusCheckingTitle,
        detail: t.paymentCheck.statusCheckingDetail,
      };
    }
    const match = check.matches[0];
    if (check.status === "received" && match) {
      return {
        border: COLORS.moneyIn,
        iconBg: COLORS.moneyIn,
        ink: COLORS.successInk,
        title: check.verified
          ? t.paymentCheck.statusReceivedVerifiedTitle
          : t.paymentCheck.statusReceivedTitle,
        detail: t.paymentCheck.statusReceivedDetail(
          formatINR(match.amount),
          match.name,
          match.ago,
          match.paymentMode,
        ),
      };
    }
    if (check.status === "pending") {
      return {
        border: COLORS.saffron,
        iconBg: COLORS.saffron,
        ink: COLORS.warningInk,
        title: t.paymentCheck.statusPendingTitle,
        detail: t.paymentCheck.statusPendingDetail(formatINR(check.amount)),
      };
    }
    if (check.status === "failed") {
      return {
        border: COLORS.warning,
        iconBg: COLORS.warning,
        ink: COLORS.errorInk,
        title: t.paymentCheck.statusFailedTitle,
        detail: t.paymentCheck.statusFailedDetail(formatINR(check.amount)),
      };
    }
    return {
      border: COLORS.warning,
      iconBg: COLORS.warning,
      ink: COLORS.errorInk,
      title: t.paymentCheck.statusNotReceivedTitle,
      detail: t.paymentCheck.statusNotReceivedDetail(formatINR(check.amount), check.minutes),
    };
  })();

  const recentPayments = check?.recent ?? recentFallback;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.paymentCheck.title}
        subtitle={t.paymentCheck.subtitle}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Spoken Question Chat Bubble (when checking/checked an amount) */}
        {spokenBubble && (
          <View style={styles.bubbleWrap}>
            <View style={styles.bubble}>
              <MicIcon size={16} color={COLORS.accentInk} />
              <Text style={styles.bubbleText}>{spokenBubble}</Text>
            </View>
          </View>
        )}

        {/* Amount Entry Keypad Card (prominent when no initial amount, or compact quick bar after) */}
        {!checkedAmount ? (
          <EditorialCard borderColor={COLORS.primary} style={styles.keypadCard}>
            <Text style={[styles.keypadTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
              {t.paymentCheck.askAmountPrompt}
            </Text>
            <Text style={styles.keypadSub}>{t.paymentCheck.askAmountSub}</Text>

            <View style={styles.largeInputRow}>
              <Text style={styles.rupeePrefix}>₹</Text>
              <TextInput
                value={amountInput}
                onChangeText={setAmountInput}
                keyboardType="numeric"
                onSubmitEditing={() => void runCheck()}
                placeholder="500"
                placeholderTextColor={COLORS.inkMuted}
                style={styles.largeAmountInput}
                autoFocus
              />
            </View>

            <View style={styles.quickRow}>
              {QUICK_AMOUNTS.map((amt) => (
                <Pressable
                  key={amt}
                  onPress={() => {
                    setAmountInput(String(amt));
                    void runCheck(amt);
                  }}
                  style={[
                    styles.quickChip,
                    Number(amountInput) === amt && styles.quickChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.quickChipText,
                      Number(amountInput) === amt && { color: COLORS.white },
                    ]}
                  >
                    ₹{amt}
                  </Text>
                </Pressable>
              ))}
            </View>

            <PrimaryButton
              title={t.paymentCheck.checkNowBtn}
              loading={loading}
              onPress={() => void runCheck()}
            />
          </EditorialCard>
        ) : (
          <View style={styles.amountBar}>
            <TextInput
              value={amountInput}
              onChangeText={setAmountInput}
              keyboardType="numeric"
              onSubmitEditing={() => void runCheck()}
              placeholder={t.paymentCheck.amountPlaceholder}
              style={styles.amountInput}
            />
            {QUICK_AMOUNTS.map((amt) => (
              <Pressable
                key={amt}
                onPress={() => {
                  setAmountInput(String(amt));
                  void runCheck(amt);
                }}
                style={[
                  styles.quickChip,
                  Number(amountInput) === amt && styles.quickChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.quickChipText,
                    Number(amountInput) === amt && { color: COLORS.white },
                  ]}
                >
                  ₹{amt}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {error && <ErrorBanner message={error} onRetry={() => void runCheck()} />}

        {/* Main Result Card (when an amount is checked or checking) */}
        {(checkedAmount !== null || loading) && (
          <Animated.View style={{ transform: [{ scale: flipAnim }] }}>
            <EditorialCard borderColor={statusMeta.border} style={[styles.resultCard, { borderWidth: 2 }]}>
              <View style={styles.resultTop}>
                <View style={styles.resultTitleRow}>
                  <View style={[styles.statusBox, { backgroundColor: statusMeta.iconBg }]}>
                    {check?.status === "received" ? (
                      <CheckCircleIcon size={24} color={COLORS.white} />
                    ) : check?.status === "pending" ? (
                      <AlertTriangleIcon size={24} color={COLORS.white} />
                    ) : loading ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <XCircleIcon size={24} color={COLORS.white} />
                    )}
                  </View>
                  <View style={{ flex: 1, justifyContent: "center" }}>
                    <Text
                      style={[
                        styles.statusTitle,
                        { color: statusMeta.ink, fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                      ]}
                    >
                      {statusMeta.title}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={() => void replayAnswer()}
                  accessibilityLabel={t.paymentCheck.replayAccessibility}
                  style={styles.speakerBtn}
                >
                  <VolumeIcon size={20} color={statusMeta.ink} />
                </Pressable>
              </View>

              <View style={styles.badgeRow}>
                {(check?.verified || check?.status === "received") && (
                  <EditorialBadge
                    tone={check?.verified ? "success" : "accent"}
                    label={check?.verified ? t.paymentCheck.badgeVerified : t.paymentCheck.badgeChecked}
                    icon={<ShieldCheckIcon size={15} color={check?.verified ? COLORS.successInk : COLORS.accentInk} />}
                  />
                )}
                {liveFlipped && (
                  <EditorialBadge tone="success" label={t.paymentCheck.liveFlipBadge} />
                )}
              </View>

              <Text style={styles.resultDetail}>{statusMeta.detail}</Text>

              {(check?.status === "not_received" || check?.status === "failed") && (
                <Text style={[styles.doNotHandText, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                  {t.paymentCheck.doNotHandOverGoods}
                </Text>
              )}

              {check && check.status === "not_received" && (
                <View style={styles.warningBanner}>
                  <AlertTriangleIcon size={20} color={COLORS.warningInk} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.warningTitle,
                        { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                      ]}
                    >
                      {t.paymentCheck.fakeScreenshotWarning}
                    </Text>
                  </View>
                </View>
              )}
            </EditorialCard>
          </Animated.View>
        )}

        {/* Recent Payments List (Last 4) */}
        <View style={{ gap: 8 }}>
          <SectionTitle
            title={t.paymentCheck.recentPayments}
            right={<Text style={styles.lastFour}>{t.paymentCheck.lastFour}</Text>}
          />

          <View style={[styles.listCard, CARD_SHADOW]}>
            {recentPayments.length > 0 ? (
              recentPayments.slice(0, 4).map((p, idx) => (
                <View key={p.id} style={[styles.recentRow, idx > 0 && styles.divider]}>
                  <View style={styles.recentLeft}>
                    <View style={styles.recentIcon}>
                      <CheckCircleIcon size={16} color={COLORS.moneyIn} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.recentName} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={styles.recentAgo}>{p.ago}</Text>
                    </View>
                  </View>
                  <Text style={styles.recentAmt}>{formatINR(p.amount, { signed: true })}</Text>
                </View>
              ))
            ) : (
              <View style={{ padding: 16 }}>
                <Text style={styles.recentAgo}>
                  {loading ? t.paymentCheck.checkingRecent : t.paymentCheck.noRecentPayments}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Bottom Actions: Mic button opening /voice above full-width Check again */}
        <View style={styles.bottomActions}>
          <EditorialButton
            title={t.paymentCheck.askNewAmount}
            variant="secondary"
            onPress={() => router.push("/voice")}
            icon={<MicIcon size={18} color={COLORS.primary} />}
          />
          {checkedAmount !== null && (
            <PrimaryButton
              title={t.paymentCheck.checkAgain}
              loading={loading}
              onPress={() => void runCheck()}
            />
          )}
        </View>
      </ScrollView>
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
    paddingBottom: 36,
    gap: SPACING.md,
  },
  bubbleWrap: {
    alignItems: "flex-end",
  },
  bubble: {
    borderRadius: RADII.lg,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  bubbleText: {
    fontFamily: FONTS.serifItalic,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  keypadCard: {
    gap: 12,
  },
  keypadTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: COLORS.inkPrimary,
  },
  keypadSub: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  largeInputRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADII.md,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.canvasAlt,
    paddingHorizontal: 14,
    minHeight: 62,
  },
  rupeePrefix: {
    fontFamily: FONTS.display,
    fontSize: 28,
    color: COLORS.primary,
    marginRight: 6,
  },
  largeAmountInput: {
    flex: 1,
    fontFamily: FONTS.display,
    fontSize: 28,
    color: COLORS.inkPrimary,
    paddingVertical: 8,
  },
  quickRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  amountBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  amountInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
    fontFamily: FONTS.mono,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  quickChip: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    justifyContent: "center",
  },
  quickChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  quickChipText: {
    fontFamily: FONTS.mono,
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  resultCard: {
    gap: 14,
  },
  resultTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  resultTitleRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  statusBox: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    alignItems: "center",
    justifyContent: "center",
  },
  statusTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 20,
    lineHeight: 26,
  },
  speakerBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  resultDetail: {
    fontFamily: FONTS.regular,
    fontSize: 16,
    lineHeight: 24,
    color: COLORS.inkPrimary,
  },
  doNotHandText: {
    fontSize: 16,
    color: COLORS.errorInk,
  },
  warningBanner: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.warningBg,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  warningTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 14,
    color: COLORS.warningInk,
  },
  lastFour: {
    fontFamily: FONTS.mono,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  listCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
    overflow: "hidden",
  },
  recentRow: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  recentLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  recentIcon: {
    width: 36,
    height: 36,
    borderRadius: RADII.md,
    backgroundColor: COLORS.successBg,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  recentName: {
    fontFamily: FONTS.medium,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  recentAgo: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  recentAmt: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.moneyIn,
  },
  bottomActions: {
    alignItems: "center",
    gap: 10,
    marginTop: 4,
  },
});
