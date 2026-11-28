import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import type { PaymentCheckResponse } from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SectionTitle,
  SubScreenHeader,
} from "@/components/EditorialUI";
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
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { paymentHandoff, setPaymentHandoff, dataVersion } = useApp();
  const { t, uiLanguage, isHindi } = useTranslation();

  const [initialHandoff] = useState(() => paymentHandoff);
  const [amountInput, setAmountInput] = useState<string>(
    initialHandoff ? String(initialHandoff.check.amount) : "500",
  );
  const [check, setCheck] = useState<PaymentCheckResponse | null>(initialHandoff?.check ?? null);
  const [checkedAmount, setCheckedAmount] = useState<number>(initialHandoff?.check.amount ?? 500);
  const [hasVoiceTranscript, setHasVoiceTranscript] = useState<boolean>(
    Boolean(initialHandoff?.transcript),
  );
  const spokenBubble =
    hasVoiceTranscript && initialHandoff?.transcript
      ? `“${initialHandoff.transcript}”`
      : t.paymentCheck.defaultSpokenBubble(checkedAmount);

  const [loading, setLoading] = useState(!initialHandoff);
  const [error, setError] = useState<string | null>(null);

  const runCheck = useCallback(async (amtValue?: number) => {
    const amt = amtValue ?? Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError(t.common.invalidPositiveAmount);
      return;
    }
    setLoading(true);
    setError(null);
    setHasVoiceTranscript(false);
    setCheckedAmount(amt);
    try {
      const res = await api.checkPayment(amt, 10);
      setCheck(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.paymentCheck.loadError);
    } finally {
      setLoading(false);
    }
  }, [amountInput, t.common.invalidPositiveAmount, t.paymentCheck.loadError]);

  useEffect(() => {
    if (initialHandoff) {
      setPaymentHandoff(null);
      return;
    }
    let active = true;
    api
      .checkPayment(500, 10)
      .then((res) => {
        if (!active) return;
        setCheck(res);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t.paymentCheck.loadError);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialHandoff, setPaymentHandoff, t.paymentCheck.loadError]);

  useEffect(() => {
    if (dataVersion === 0) return;
    const amt = check?.amount ?? Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) return;
    let active = true;
    api
      .checkPayment(amt, 10)
      .then((res) => {
        if (active) setCheck(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataVersion, check?.amount, amountInput]);

  useEffect(() => () => stopAllSpeech(), []);

  const replayAnswer = async () => {
    if (!check) return;
    const match = check.matches[0];
    let text = t.paymentCheck.speechNotReceived;
    if (check.status === "received" && match) {
      text = check.verified
        ? t.paymentCheck.speechReceivedVerified(match.amount)
        : t.paymentCheck.speechReceived(match.amount, match.name);
    } else if (check.status === "pending") {
      text = t.paymentCheck.speechPending;
    } else if (check.status === "failed") {
      text = t.paymentCheck.speechFailed;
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

  const statusMeta = (() => {
    if (!check) {
      return {
        border: COLORS.borderDefault,
        iconBg: COLORS.inkPrimary,
        ink: COLORS.inkPrimary,
        title: t.paymentCheck.statusCheckingTitle,
        detail: t.paymentCheck.statusCheckingDetail,
      };
    }
    const match = check.matches[0];
    if (check.status === "received" && match) {
      return {
        border: COLORS.successInk,
        iconBg: COLORS.successInk,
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
        border: COLORS.warningInk,
        iconBg: COLORS.warningInk,
        ink: COLORS.warningInk,
        title: t.paymentCheck.statusPendingTitle,
        detail: t.paymentCheck.statusPendingDetail(formatINR(check.amount)),
      };
    }
    if (check.status === "failed") {
      return {
        border: COLORS.errorInk,
        iconBg: COLORS.errorInk,
        ink: COLORS.errorInk,
        title: t.paymentCheck.statusFailedTitle,
        detail: t.paymentCheck.statusFailedDetail(formatINR(check.amount)),
      };
    }
    return {
      border: COLORS.errorInk,
      iconBg: COLORS.errorInk,
      ink: COLORS.errorInk,
      title: t.paymentCheck.statusNotReceivedTitle,
      detail: t.paymentCheck.statusNotReceivedDetail(formatINR(check.amount), check.minutes),
    };
  })();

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
        {/* Spoken Question Chat Bubble */}
        <View style={styles.bubbleWrap}>
          <View style={styles.bubble}>
            <MicIcon size={16} color={COLORS.accentInk} />
            <Text style={styles.bubbleText}>{spokenBubble}</Text>
          </View>
        </View>

        {/* Quick Amount Bar */}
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

        {error && <ErrorBanner message={error} onRetry={() => void runCheck()} />}

        {/* Main Result Card */}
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

          <EditorialBadge
            tone="accent"
            label={check?.verified ? t.paymentCheck.badgeVerified : t.paymentCheck.badgeChecked}
            icon={<ShieldCheckIcon size={15} color={COLORS.accentInk} />}
          />

          <Text style={styles.resultDetail}>{statusMeta.detail}</Text>

          {check && check.status !== "received" && (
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

        {/* Recent Payments List */}
        <View style={{ gap: 8 }}>
          <SectionTitle
            title={t.paymentCheck.recentPayments}
            right={<Text style={styles.lastFour}>{t.paymentCheck.lastFour}</Text>}
          />

          <View style={[styles.listCard, CARD_SHADOW]}>
            {check?.recent && check.recent.length > 0 ? (
              check.recent.map((p, idx) => (
                <View key={p.id} style={[styles.recentRow, idx > 0 && styles.divider]}>
                  <View style={styles.recentLeft}>
                    <View style={styles.recentIcon}>
                      <CheckCircleIcon size={16} color={COLORS.successInk} />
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

        {/* Bottom Actions */}
        <View style={styles.bottomActions}>
          <EditorialButton
            title={t.paymentCheck.askNewAmount}
            variant="secondary"
            onPress={() => router.push("/(tabs)/speak")}
            icon={<MicIcon size={18} color={COLORS.inkSecondary} />}
          />
          <EditorialButton
            title={t.paymentCheck.checkAgain}
            loading={loading}
            onPress={() => void runCheck()}
            style={{ width: "100%" }}
          />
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
    borderColor: COLORS.accentPrimary,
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
    paddingHorizontal: 10,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    justifyContent: "center",
  },
  quickChipActive: {
    backgroundColor: COLORS.inkPrimary,
    borderColor: COLORS.inkPrimary,
  },
  quickChipText: {
    fontFamily: FONTS.mono,
    fontSize: 12,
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
  resultDetail: {
    fontFamily: FONTS.regular,
    fontSize: 15,
    lineHeight: 23,
    color: COLORS.inkPrimary,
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
    color: COLORS.successInk,
  },
  bottomActions: {
    alignItems: "center",
    gap: 10,
    marginTop: 4,
  },
});
