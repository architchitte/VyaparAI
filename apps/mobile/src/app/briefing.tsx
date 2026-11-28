import React, { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import type { AuditEntry, HomeSummary, KhataOverview, StockResponse } from "@/api/types";
import {
  EditorialBadge,
  EditorialCard,
  ErrorBanner,
  SectionTitle,
  SubScreenHeader,
} from "@/components/EditorialUI";
import {
  ArrowRightIcon,
  BookIcon,
  BoxIcon,
  CashNoteIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  StarIcon,
} from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { playVoiceReply, stopAllSpeech } from "@/utils/audio";
import { formatINR } from "@/utils/format";

const WAVE_HEIGHTS = [14, 24, 18, 32, 20, 28, 16, 30, 24, 14, 28, 22, 24, 18, 20, 14];

export default function EveningBriefingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, uiLanguage, isHindi } = useTranslation();

  const [home, setHome] = useState<HomeSummary | null>(null);
  const [khata, setKhata] = useState<KhataOverview | null>(null);
  const [stock, setStock] = useState<StockResponse | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [showFullReport, setShowFullReport] = useState(false);

  const load = useCallback(async () => {
    try {
      const [h, k, s, a] = await Promise.all([
        api.homeSummary(),
        api.khataOverview("oldest"),
        api.stock(),
        api.audit(10),
      ]);
      setHome(h);
      setKhata(k);
      setStock(s);
      setAudit(a.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.briefing.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.briefing.loadError]);

  useEffect(() => {
    let active = true;
    Promise.all([api.homeSummary(), api.khataOverview("oldest"), api.stock(), api.audit(10)])
      .then(([h, k, s, a]) => {
        if (!active) return;
        setHome(h);
        setKhata(k);
        setStock(s);
        setAudit(a.entries);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t.briefing.loadError);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      stopAllSpeech();
    };
  }, [t.briefing.loadError]);

  const topItem = stock?.items.slice().sort((a, b) => b.avgDailySales - a.avgDailySales)[0];
  const urgentRestock = stock?.items
    .filter((i) => !i.deadStock && i.daysOfCover !== null)
    .sort((a, b) => (a.daysOfCover ?? 999) - (b.daysOfCover ?? 999))[0];

  const handleTogglePlay = async () => {
    if (playing) {
      stopAllSpeech();
      setPlaying(false);
      return;
    }

    const salesAmt = Math.round(home?.todaySales ?? 0);
    const dueAmt = Math.round(khata?.totalDue ?? 0);
    const topName = topItem?.name.split(" (")[0] ?? "Doodh";
    const orderName = urgentRestock?.name.split(" (")[0] ?? "Til";

    const speechText =
      uiLanguage === "en"
        ? `Namaste Ramesh ji. Today's sales are ${salesAmt} rupees. Top item is ${topName}. Total udhaar due is ${dueAmt} rupees. Tomorrow, please reorder ${orderName}.`
        : `नमस्ते रमेश जी। आज की कुल बिक्री ${salesAmt} रुपये रही। सबसे ज़्यादा ${topName} बिका। कुल ${dueAmt} रुपये उधार बाकी है। कल के लिए ${orderName} मंगवा लें।`;

    try {
      const tts = await api.tts(speechText, uiLanguage);
      await playVoiceReply({
        audioBase64: tts.audioBase64,
        mimeType: tts.mimeType,
        fallbackText: speechText,
        language: uiLanguage,
        onStatus: setPlaying,
      });
    } catch {
      await playVoiceReply({
        fallbackText: speechText,
        language: uiLanguage,
        onStatus: setPlaying,
      });
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader title={t.briefing.title} onBack={() => router.back()} />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={COLORS.inkPrimary}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {error && (
          <ErrorBanner
            message={error}
            onRetry={() => {
              setRefreshing(true);
              void load();
            }}
          />
        )}

        {/* Large Audio Player Card */}
        <EditorialCard borderColor={COLORS.inkPrimary} style={{ gap: 14 }}>
          <View style={styles.playerTop}>
            <Pressable
              onPress={() => void handleTogglePlay()}
              accessibilityLabel={playing ? t.briefing.pauseAccessibility : t.briefing.playAccessibility}
              style={({ pressed }) => [styles.playBtn, pressed && { opacity: 0.9 }]}
            >
              {playing ? <PauseIcon size={20} color={COLORS.white} /> : <PlayIcon size={20} color={COLORS.white} />}
            </Pressable>

            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.playerTitle,
                  { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                ]}
              >
                {t.briefing.summaryDuration}
              </Text>
              <Text style={styles.playerSub}>
                {playing ? t.briefing.speakingSummary : t.briefing.tapToListen}
              </Text>
            </View>
          </View>

          <View style={styles.waveformRow}>
            <View style={styles.barsWrap}>
              {WAVE_HEIGHTS.map((h, i) => (
                <View
                  key={i}
                  style={[
                    styles.bar,
                    {
                      height: h,
                      backgroundColor: playing || i < 6 ? COLORS.inkPrimary : COLORS.borderStrong,
                    },
                  ]}
                />
              ))}
            </View>
            <Text style={styles.durationText}>{playing ? t.briefing.playing : "0:30"}</Text>
          </View>
        </EditorialCard>

        {/* 4 Summary Points */}
        <View style={{ gap: 8 }}>
          <SectionTitle title={t.briefing.keyHighlights} />

          <View style={[styles.listCard, CARD_SHADOW]}>
            <View style={styles.highlightRow}>
              <View style={styles.highlightLeft}>
                <View style={[styles.iconBox, { backgroundColor: COLORS.successBg, borderColor: COLORS.successBorder }]}>
                  <CashNoteIcon size={18} color={COLORS.successInk} />
                </View>
                <View>
                  <Text
                    style={[
                      styles.pointTitle,
                      { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                    ]}
                  >
                    {t.briefing.todaysSales}
                  </Text>
                  <Text style={styles.pointSub}>
                    {t.briefing.txnsCount(home?.todayPaymentsCount ?? 0)}
                  </Text>
                </View>
              </View>
              <Text style={[styles.pointValue, { color: COLORS.successInk }]}>
                {loading && !home ? t.common.loadingAmount : formatINR(home?.todaySales ?? 0)}
              </Text>
            </View>

            <View style={[styles.highlightRow, styles.divider]}>
              <View style={styles.highlightLeft}>
                <View style={styles.iconBox}>
                  <StarIcon size={18} color={COLORS.inkSecondary} />
                </View>
                <View>
                  <Text
                    style={[
                      styles.pointTitle,
                      { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                    ]}
                  >
                    {t.briefing.topItem}
                  </Text>
                  <Text style={styles.pointSub}>
                    {t.briefing.perDay(topItem ? String(topItem.avgDailySales) : null)}
                  </Text>
                </View>
              </View>
              <Text style={styles.serifValue} numberOfLines={1}>
                {topItem ? topItem.name.split(" (")[0] : t.briefing.fallbackTopItem}
              </Text>
            </View>

            <View style={[styles.highlightRow, styles.divider]}>
              <View style={styles.highlightLeft}>
                <View style={[styles.iconBox, { backgroundColor: COLORS.warningBg, borderColor: COLORS.warningBorder }]}>
                  <BookIcon size={18} color={COLORS.warningInk} />
                </View>
                <View>
                  <Text
                    style={[
                      styles.pointTitle,
                      { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                    ]}
                  >
                    {t.briefing.udhaarToCollect}
                  </Text>
                  <Text style={styles.pointSub}>
                    {t.briefing.customersCount(khata?.customersWithDues ?? 0)}
                  </Text>
                </View>
              </View>
              <Text style={styles.pointValue}>{formatINR(khata?.totalDue ?? 0)}</Text>
            </View>

            <Pressable
              onPress={() => router.push("/(tabs)/stock")}
              style={({ pressed }) => [styles.highlightRow, styles.divider, pressed && styles.pressedSurface]}
            >
              <View style={styles.highlightLeft}>
                <View style={[styles.iconBox, { backgroundColor: COLORS.accentSoft, borderColor: COLORS.accentPrimary }]}>
                  <BoxIcon size={18} color={COLORS.accentInk} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.pointTitle,
                      { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                    ]}
                  >
                    {t.briefing.tomorrowsAction}
                  </Text>
                  <Text style={styles.pointSub}>{t.briefing.tomorrowsActionSub}</Text>
                </View>
              </View>
              <View style={styles.actionRight}>
                <Text style={styles.actionLink}>
                  {t.briefing.orderItem(
                    urgentRestock ? urgentRestock.name.split(" (")[0] : t.briefing.fallbackOrder,
                  )}
                </Text>
                <ChevronRightIcon size={16} color={COLORS.accentInk} />
              </View>
            </Pressable>
          </View>
        </View>

        {/* View Full Report Toggle */}
        <Pressable
          onPress={() => setShowFullReport(!showFullReport)}
          style={styles.fullReportLink}
        >
          <Text style={styles.fullReportText}>
            {showFullReport ? t.briefing.hideFullReport : t.briefing.viewFullReport}
          </Text>
          <ArrowRightIcon size={16} color={COLORS.inkPrimary} />
        </Pressable>

        {showFullReport && (
          <EditorialCard style={{ gap: 10 }}>
            <Text style={styles.uppercaseLabel}>{t.briefing.recentAuditLog}</Text>
            {audit.map((a, i) => (
              <View key={a.id} style={[styles.auditRow, i > 0 && styles.divider]}>
                <EditorialBadge
                  label={uiLanguage === "en" ? a.actorBadge.label : a.actorBadge.labelHi}
                  tone="neutral"
                />
                <Text style={styles.auditText} numberOfLines={2}>
                  {a.text}
                </Text>
                <Text style={styles.auditAgo}>{a.ago}</Text>
              </View>
            ))}
          </EditorialCard>
        )}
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
  playerTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  playBtn: {
    width: 48,
    height: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.inkPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  playerTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 19,
    color: COLORS.inkPrimary,
  },
  playerSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  waveformRow: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  barsWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 36,
  },
  bar: {
    width: 4,
    borderRadius: RADII.sm,
  },
  durationText: {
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
  highlightRow: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  highlightLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  pointTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  pointSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  pointValue: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  serifValue: {
    fontFamily: FONTS.serifItalic,
    fontSize: 18,
    color: COLORS.inkPrimary,
    maxWidth: 130,
  },
  actionRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  actionLink: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.accentInk,
  },
  pressedSurface: {
    backgroundColor: COLORS.surfaceElevated,
  },
  fullReportLink: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  fullReportText: {
    fontFamily: FONTS.medium,
    fontSize: 14,
    color: COLORS.inkPrimary,
    textDecorationLine: "underline",
  },
  uppercaseLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.9,
    color: COLORS.inkSecondary,
  },
  auditRow: {
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  auditText: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  auditAgo: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkMuted,
  },
});
