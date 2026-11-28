import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync } from "expo-audio";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, isDemoEndpoint, useDemoData } from "@/api/client";
import { useBriefing } from "@/api/hooks";
import type { BriefingPoint, BriefingResponse } from "@/api/types";
import { EditorialCard, SubScreenHeader } from "@/components/EditorialUI";
import {
  BilingualLabel,
  Chip,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/FoundationUI";
import {
  ArrowDownLeftIcon,
  BookIcon,
  BoxIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  SparkleIcon,
  TrendingUpIcon,
  UsersIcon,
} from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, SPACING } from "@/theme/tokens";
import { cacheBase64Audio, speakOnDevice, stopAllSpeech } from "@/utils/audio";

const WAVE_HEIGHTS = [10, 18, 28, 16, 24, 32, 20, 14, 26, 30, 18, 22, 28, 16, 24, 30, 18, 14, 24, 20, 12];

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

function PointIcon({ icon }: { icon: BriefingPoint["icon"] }) {
  switch (icon) {
    case "sales":
      return (
        <View style={[styles.pointIconWrap, { backgroundColor: "#F0FDFA" }]}>
          <TrendingUpIcon size={18} color={COLORS.primary} />
        </View>
      );
    case "udhaar":
      return (
        <View style={[styles.pointIconWrap, { backgroundColor: COLORS.accentSoft }]}>
          <BookIcon size={18} color={COLORS.accentInk} />
        </View>
      );
    case "recovered":
      return (
        <View style={[styles.pointIconWrap, { backgroundColor: COLORS.successBg }]}>
          <ArrowDownLeftIcon size={18} color={COLORS.moneyIn} />
        </View>
      );
    case "regulars":
      return (
        <View style={[styles.pointIconWrap, { backgroundColor: "#EFF6FF" }]}>
          <UsersIcon size={18} color={COLORS.primary} />
        </View>
      );
    case "stock":
      return (
        <View style={[styles.pointIconWrap, { backgroundColor: COLORS.accentSoft }]}>
          <BoxIcon size={18} color={COLORS.accentInk} />
        </View>
      );
    case "festival":
      return (
        <View style={[styles.pointIconWrap, { backgroundColor: COLORS.accentSoft }]}>
          <SparkleIcon size={18} color={COLORS.accentInk} />
        </View>
      );
  }
}

function resolveTomorrowRoute(
  dest: BriefingResponse["tomorrowAction"]["navigateTo"],
): "/(tabs)" | "/(tabs)/khata" | "/(tabs)/suggestions" | "/(tabs)/stock" | "/restock" | "/regulars" | "/loan" {
  switch (dest) {
    case "home":
      return "/(tabs)";
    case "khata":
      return "/(tabs)/khata";
    case "suggestions":
      return "/(tabs)/suggestions";
    case "stock":
      return "/(tabs)/stock";
    case "restock":
      return "/restock";
    case "regulars":
      return "/regulars";
    case "loan":
      return "/loan";
  }
}

export default function BriefingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, isHindi } = useTranslation();

  const briefingQuery = useBriefing();
  const data = briefingQuery.data;
  const demoGlobal = useDemoData();
  const isDemo = demoGlobal || isDemoEndpoint("/briefing/today");

  const player = useAudioPlayer(null, { updateInterval: 200 });
  const playerStatus = useAudioPlayerStatus(player);

  const [audioLoaded, setAudioLoaded] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [speechPlaying, setSpeechPlaying] = useState(false);
  const [speechElapsed, setSpeechElapsed] = useState(0);
  const speechTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const estimatedSpeechDuration = data
    ? Math.max(12, Math.round(data.text.split(/\s+/).length * 0.45))
    : 25;

  const stopSpeechPlayback = () => {
    if (speechTimerRef.current) {
      clearInterval(speechTimerRef.current);
      speechTimerRef.current = null;
    }
    stopAllSpeech();
    setSpeechPlaying(false);
    setSpeechElapsed(0);
  };

  useEffect(() => {
    return () => {
      if (speechTimerRef.current) {
        clearInterval(speechTimerRef.current);
      }
      stopAllSpeech();
    };
  }, []);

  const handleBack = () => {
    stopSpeechPlayback();
    try {
      player.pause();
    } catch {
      // ignore cleanup pause errors
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  };

  const startSpeechFallback = (text: string) => {
    stopSpeechPlayback();
    setSpeechPlaying(true);
    setSpeechElapsed(0);
    speechTimerRef.current = setInterval(() => {
      setSpeechElapsed((prev) => Math.min(estimatedSpeechDuration, prev + 1));
    }, 1000);
    speakOnDevice(text, "hi", () => {
      if (speechTimerRef.current) {
        clearInterval(speechTimerRef.current);
        speechTimerRef.current = null;
      }
      setSpeechPlaying(false);
      setSpeechElapsed(0);
    });
  };

  const handleTogglePlay = async () => {
    if (!data) return;

    if (audioLoaded) {
      if (playerStatus.playing) {
        player.pause();
      } else {
        if (
          playerStatus.didJustFinish ||
          (playerStatus.duration > 0 && playerStatus.currentTime >= playerStatus.duration - 0.2)
        ) {
          await player.seekTo(0);
        }
        player.play();
      }
      return;
    }

    if (speechPlaying) {
      stopSpeechPlayback();
      return;
    }

    if (data.audioAvailable) {
      setLoadingAudio(true);
      try {
        const audioRes = await api.briefingAudio();
        if (audioRes.audioBase64) {
          await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
          const uri = await cacheBase64Audio(
            audioRes.audioBase64,
            audioRes.mimeType,
            `briefing-${data.date}`,
          );
          player.replace(uri);
          setAudioLoaded(true);
          player.play();
          setLoadingAudio(false);
          return;
        }
      } catch {
        // Fall through cleanly to on-device Hindi Speech fallback
      }
      setLoadingAudio(false);
    }

    startSpeechFallback(data.text);
  };

  const isPlaying = audioLoaded ? playerStatus.playing : speechPlaying;
  const durationSec = audioLoaded
    ? playerStatus.duration > 0
      ? playerStatus.duration
      : estimatedSpeechDuration
    : estimatedSpeechDuration;
  const elapsedSec = audioLoaded ? playerStatus.currentTime : speechElapsed;
  const progressRatio = durationSec > 0 ? Math.min(1, Math.max(0, elapsedSec / durationSec)) : 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.briefing.title}
        subtitle={t.briefing.subtitle}
        onBack={handleBack}
        right={isDemo ? <Chip label={t.home.demoDataBadge} tone="saffron" /> : undefined}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={briefingQuery.isRefetching}
            onRefresh={() => void briefingQuery.refetch()}
            tintColor={COLORS.primary}
          />
        }
      >
        {briefingQuery.isLoading ? (
          <View style={{ gap: SPACING.md }}>
            <Skeleton height={140} />
            <Skeleton height={220} />
            <Skeleton height={90} />
          </View>
        ) : briefingQuery.isError && !data ? (
          <ErrorState
            title={t.briefing.loadError}
            detail={briefingQuery.error instanceof Error ? briefingQuery.error.message : undefined}
            onRetry={() => void briefingQuery.refetch()}
          />
        ) : !data ? (
          <EmptyState title={t.briefing.loadError} />
        ) : (
          <>
            {/* Teal Audio Player Card */}
            <EditorialCard style={styles.audioCard} borderColor={COLORS.primary}>
              <View style={styles.audioTopRow}>
                <Pressable
                  onPress={() => void handleTogglePlay()}
                  disabled={loadingAudio}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isPlaying ? t.briefing.pauseAccessibility : t.briefing.playAccessibility
                  }
                  style={styles.playBtn}
                >
                  {loadingAudio ? (
                    <ActivityIndicator color={COLORS.primary} />
                  ) : isPlaying ? (
                    <PauseIcon size={22} color={COLORS.primary} />
                  ) : (
                    <PlayIcon size={22} color={COLORS.primary} />
                  )}
                </Pressable>

                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.audioTitle,
                      { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                    ]}
                  >
                    {t.briefing.summaryDuration}
                  </Text>
                  <Text style={styles.audioSub}>
                    {loadingAudio
                      ? t.briefing.loadingAudio
                      : speechPlaying
                        ? t.briefing.speakingSummary
                        : isPlaying
                          ? t.briefing.playing
                          : t.briefing.tapToListen}
                  </Text>
                </View>

                <Text style={styles.durationText}>
                  {formatClock(elapsedSec)} / {formatClock(durationSec)}
                </Text>
              </View>

              {/* Waveform Bars */}
              <View style={styles.waveRow}>
                {WAVE_HEIGHTS.map((height, idx) => {
                  const barRatio = (idx + 1) / WAVE_HEIGHTS.length;
                  const active = isPlaying ? barRatio <= Math.max(0.08, progressRatio) : false;
                  return (
                    <View
                      key={idx}
                      style={[
                        styles.waveBar,
                        {
                          height,
                          backgroundColor: active ? COLORS.saffron : "rgba(255,255,255,0.45)",
                        },
                      ]}
                    />
                  );
                })}
              </View>

              {/* Progress Track */}
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.round(progressRatio * 100)}%` },
                  ]}
                />
              </View>
            </EditorialCard>

            {/* Key Highlights / Points List */}
            <EditorialCard style={styles.pointsCard}>
              <Text
                style={[
                  styles.sectionLabel,
                  { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                ]}
              >
                {t.briefing.keyHighlights}
              </Text>
              <View style={styles.pointsList}>
                {data.points.map((pt, index) => (
                  <View
                    key={`${pt.icon}-${index}`}
                    style={[
                      styles.pointRow,
                      index > 0 && styles.pointRowBorder,
                    ]}
                  >
                    <PointIcon icon={pt.icon} />
                    <View style={{ flex: 1 }}>
                      <BilingualLabel hi={pt.labelHi} en={pt.labelEn} />
                    </View>
                    <Text style={styles.pointValue}>{pt.value}</Text>
                  </View>
                ))}
              </View>
            </EditorialCard>

            {/* Kal ka kaam / Tomorrow's action (tappable) */}
            <Pressable
              onPress={() => router.push(resolveTomorrowRoute(data.tomorrowAction.navigateTo))}
              accessibilityRole="button"
              accessibilityLabel={`${t.briefing.tomorrowsAction}: ${data.tomorrowAction.textEn}`}
            >
              <EditorialCard style={styles.tomorrowCard} borderColor={COLORS.saffron}>
                <View style={styles.tomorrowRow}>
                  <View style={styles.tomorrowBadge}>
                    <SparkleIcon size={20} color={COLORS.accentInk} />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <BilingualLabel hi="कल का काम" en="Tomorrow's action" />
                    <Text
                      style={[
                        styles.tomorrowActionText,
                        { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                      ]}
                    >
                      {isHindi ? data.tomorrowAction.textHi : data.tomorrowAction.textEn}
                    </Text>
                    {isHindi && (
                      <Text style={styles.tomorrowSub}>{data.tomorrowAction.textEn}</Text>
                    )}
                  </View>
                  <ChevronRightIcon size={22} color={COLORS.primary} />
                </View>
              </EditorialCard>
            </Pressable>

            {/* Script Text Card */}
            <EditorialCard style={styles.scriptCard}>
              <Text style={styles.scriptHeader}>{t.briefing.fullTextLabel}</Text>
              <Text style={styles.scriptBody}>{data.text}</Text>
            </EditorialCard>
          </>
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
  scroll: {
    flex: 1,
  },
  content: {
    padding: SPACING.md,
    paddingBottom: SPACING.xl,
    gap: SPACING.md,
  },
  audioCard: {
    backgroundColor: COLORS.primary,
    gap: 14,
  },
  audioTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  playBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
  },
  audioTitle: {
    fontSize: 16,
    color: COLORS.white,
  },
  audioSub: {
    marginTop: 2,
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: "rgba(255,255,255,0.85)",
  },
  durationText: {
    fontFamily: FONTS.semibold,
    fontSize: 13,
    color: COLORS.white,
  },
  waveRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: 36,
    paddingHorizontal: 4,
  },
  waveBar: {
    width: 5,
    borderRadius: 3,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: COLORS.saffron,
    borderRadius: 2,
  },
  pointsCard: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 16,
    color: COLORS.inkPrimary,
    marginBottom: 4,
  },
  pointsList: {
    gap: 2,
  },
  pointRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
  },
  pointRowBorder: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
  },
  pointIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  pointValue: {
    fontFamily: FONTS.bold,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  tomorrowCard: {
    backgroundColor: COLORS.accentSoft,
  },
  tomorrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  tomorrowBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#FEF3C7",
    alignItems: "center",
    justifyContent: "center",
  },
  tomorrowActionText: {
    fontSize: 16,
    lineHeight: 22,
    color: COLORS.inkPrimary,
  },
  tomorrowSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  scriptCard: {
    backgroundColor: COLORS.canvasAlt,
    gap: 6,
  },
  scriptHeader: {
    fontFamily: FONTS.semibold,
    fontSize: 11,
    letterSpacing: 0.6,
    color: COLORS.inkMuted,
  },
  scriptBody: {
    fontFamily: FONTS.regular,
    fontSize: 15,
    lineHeight: 22,
    color: COLORS.inkSecondary,
  },
});
