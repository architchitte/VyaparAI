import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, useDemoData } from "@/api/client";
import { queryKeys, useHomeSummary } from "@/api/hooks";
import { queryClient } from "@/api/queryClient";
import type { HealthResponse, HomeSummary, PaymentLinkResponse } from "@/api/types";
import { hapticSuccess } from "@/utils/haptics";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SectionTitle,
} from "@/components/EditorialUI";
import {
  Amount,
  BilingualLabel,
  Chip,
  ErrorState,
  Skeleton,
} from "@/components/FoundationUI";
import {
  ArrowDownLeftIcon,
  BookIcon,
  BoxIcon,
  QrCodeIcon,
  ShieldCheckIcon,
  SparkleIcon,
  SparklineSvg,
  TrendingDownIcon,
  TrendingUpIcon,
  UsersIcon,
  VolumeIcon,
} from "@/components/Icons";
import { PaymentLinkModal } from "@/components/PaymentLinkModal";
import { AppTopBar } from "@/components/AppTopBar";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, getInitials, sameWeekdayLabel } from "@/utils/format";

type LiveRow = HomeSummary["latestPayments"][number];

export default function DashboardScreen() {
  useKeepAwake();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isDemo = useDemoData();
  const {
    setPendingSuggestions,
    realtimeConnected,
    dataVersion,
    latestPayment,
    latestPaymentAt,
    soundboxEnabled,
    setSoundboxEnabled,
    apiUrl,
    updateApiUrl,
  } = useApp();
  const { t, uiLanguage, isHindi, setUiLanguage } = useTranslation();

  const homeQuery = useHomeSummary();
  const [localSummary, setSummary] = useState<HomeSummary | null>(null);
  const summary = homeQuery.data ?? localSummary;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [liveOverrides, setLiveOverrides] = useState<LiveRow[]>([]);
  const [highlightAnim] = useState(() => new Animated.Value(0));
  const lastHandledPaymentAt = useRef<number | null>(null);

  const [profileOpen, setProfileOpen] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [urlDraft, setUrlDraft] = useState(apiUrl);
  const [demoLink, setDemoLink] = useState<PaymentLinkResponse | null>(null);
  const [creatingDemo, setCreatingDemo] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await queryClient.fetchQuery({
        queryKey: queryKeys.home(),
        queryFn: api.homeSummary,
        staleTime: 0,
      });
      setSummary(data);
      setPendingSuggestions(data.pendingSuggestions);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [setPendingSuggestions, t.home.loadError]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (dataVersion === 0) return;
    let active = true;
    api
      .homeSummary()
      .then((data) => {
        if (!active) return;
        setSummary(data);
        queryClient.setQueryData(queryKeys.home(), data);
        setPendingSuggestions(data.pendingSuggestions);
        setError(null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataVersion, setPendingSuggestions]);

  // Prepend incoming socket payment:new, animate top row, and announce via Soundbox voice (expo-speech)
  useEffect(() => {
    if (!latestPayment || !latestPaymentAt) return;
    if (lastHandledPaymentAt.current === latestPaymentAt) return;
    lastHandledPaymentAt.current = latestPaymentAt;

    const txn = latestPayment.transaction;
    const incoming: LiveRow = {
      id: txn.id,
      name: latestPayment.displayName || txn.name || t.home.walkInName,
      isWalkIn: txn.isWalkIn,
      amount: txn.amount,
      minutesAgo: latestPayment.minutesAgo ?? txn.minutesAgo ?? 0,
      ago: txn.ago || "just now",
    };

    const timer = setTimeout(() => {
      setLiveOverrides((prev) => [incoming, ...prev.filter((r) => r.id !== incoming.id)].slice(0, 3));
      highlightAnim.setValue(1);
      Animated.timing(highlightAnim, {
        toValue: 0,
        duration: 1800,
        useNativeDriver: false,
      }).start();
    }, 0);

    // Soundbox voice + haptic are handled once by VoiceAgentProvider (Home feed).
    return () => clearTimeout(timer);
  }, [latestPayment, latestPaymentAt, highlightAnim, t.home.walkInName]);

  const openProfile = async () => {
    setUrlDraft(apiUrl);
    setProfileOpen(true);
    try {
      setHealth(await api.health());
    } catch {
      setHealth(null);
    }
  };

  const handleCreateDemoQr = async () => {
    setCreatingDemo(true);
    try {
      const link = await api.createDemoLink(50);
      setProfileOpen(false);
      setDemoLink(link);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.home.demoLinkError);
    } finally {
      setCreatingDemo(false);
    }
  };

  const ownerName = summary?.merchant.ownerName ?? "Ramesh Sharma";
  const firstName = ownerName.split(" ")[0];
  const initials = getInitials(ownerName);
  const shopName = summary?.merchant.shopName ?? "Sharma Kirana Store";
  const pendingCount = summary?.pendingSuggestions ?? 0;

  const sparkValues =
    summary && summary.sparkline.today.length >= 2
      ? summary.sparkline.today.map((p) => p.amount)
      : summary?.sparkline.last7Days.map((p) => p.amount) ?? [100, 140, 125, 190, 175, 240, 290];

  const pct = summary?.changeVsSameWeekdayLastWeek;
  const weekday = sameWeekdayLabel(new Date(), uiLanguage);
  const isNegative = pct !== null && pct !== undefined && pct < 0;

  const mergedPayments: LiveRow[] = [
    ...liveOverrides,
    ...(summary?.latestPayments ?? []).filter((p) => !liveOverrides.some((o) => o.id === p.id)),
  ].slice(0, 3);

  const highlightBg = highlightAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [COLORS.white, COLORS.successBg],
  });

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <AppTopBar />
      {/* Greeting, language toggle and shop/soundbox settings */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Pressable
            onLongPress={() => router.push("/dev")}
            delayLongPress={650}
            accessibilityLabel={t.home.devAccessibility}
            testID="home-title-dev-trigger"
          >
            <Text
              style={[styles.greeting, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}
              numberOfLines={1}
            >
              {t.home.greeting(firstName)}
            </Text>
          </Pressable>
          <View style={styles.shopRow}>
            <Text style={styles.shopName} numberOfLines={1}>
              {shopName}
            </Text>
            {realtimeConnected && <View style={styles.liveDot} />}
            {isDemo && <Chip label={t.home.demoDataBadge} tone="saffron" />}
          </View>
        </View>

        <View style={styles.headerActions}>
          {/* Language Toggle */}
          <Pressable
            onPress={() => setUiLanguage(isHindi ? "en" : "hi")}
            accessibilityLabel={t.home.toggleLangAccessibility}
            style={styles.langToggle}
          >
            <View style={[styles.langPill, isHindi && styles.langPillActive]}>
              <Text style={[styles.langHiText, isHindi && styles.langTextActive]}>हिं</Text>
            </View>
            <View style={[styles.langPill, !isHindi && styles.langPillActive]}>
              <Text style={[styles.langEnText, !isHindi && styles.langTextActive]}>EN</Text>
            </View>
          </Pressable>

          {/* Profile Avatar */}
          <Pressable
            onPress={openProfile}
            accessibilityLabel={t.home.profileAccessibility}
            style={({ pressed }) => [styles.avatarBtn, pressed && styles.pressedWhite]}
          >
            <Text style={styles.avatarText}>{initials}</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={COLORS.primary}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {loading && !summary ? (
          <View style={{ gap: SPACING.sm }}>
            <Skeleton height={138} />
            <Skeleton height={84} />
            <Skeleton height={190} />
            <Skeleton height={180} />
          </View>
        ) : error && !summary ? (
          <ErrorState
            title={error}
            onRetry={() => {
              setLoading(true);
              void load();
            }}
          />
        ) : (
          <>
            {error && (
              <ErrorBanner
                message={error}
                onRetry={() => {
                  setRefreshing(true);
                  void load();
                }}
              />
            )}

            {/* Hero Card: Today's Sales */}
            <EditorialCard>
              <Text style={[styles.heroTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {t.home.todaysSales}
              </Text>

              <View style={styles.heroBottomRow}>
                <View style={styles.heroMetrics}>
                  <Amount value={summary?.todaySales ?? 0} size={36} />
                  <View
                    style={[
                      styles.deltaPill,
                      isNegative ? styles.deltaNeg : styles.deltaPos,
                    ]}
                  >
                    {isNegative ? (
                      <TrendingDownIcon size={15} color={COLORS.errorInk} />
                    ) : (
                      <TrendingUpIcon size={15} color={COLORS.successInk} />
                    )}
                    <Text
                      style={[
                        styles.deltaText,
                        { color: isNegative ? COLORS.errorInk : COLORS.successInk },
                      ]}
                    >
                      {pct === null || pct === undefined
                        ? t.home.paymentsToday(summary?.todayPaymentsCount ?? 0)
                        : t.home.vsLastWeekday(pct, weekday)}
                    </Text>
                  </View>
                </View>

                <View style={styles.sparklineWrap}>
                  <SparklineSvg values={sparkValues} />
                </View>
              </View>
            </EditorialCard>

            {/* Suggestions Banner (saffron border, hidden if 0) */}
            {pendingCount > 0 && (
              <EditorialCard
                borderColor={COLORS.saffron}
                style={[styles.actionCard, styles.suggestionsBanner]}
              >
                <View style={styles.actionCardLeft}>
                  <SparkleIcon size={20} color={COLORS.accentInk} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.actionTitle,
                        { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                      ]}
                    >
                      {t.home.suggestionsForYou(pendingCount)}
                    </Text>
                    <Text style={styles.actionSub}>
                      {t.home.suggestionsWaiting(pendingCount)}
                    </Text>
                  </View>
                </View>
                <EditorialButton
                  title={t.home.reviewBtn}
                  onPress={() => router.push("/suggestions")}
                  style={styles.reviewBtn}
                />
              </EditorialCard>
            )}

            {/* Live Payments Card */}
            <View style={styles.sectionBlock}>
              <SectionTitle
                title={t.home.livePayments}
                right={
                  <Pressable
                    onPress={() => router.push("/payment-check")}
                    style={({ pressed }) => [styles.paisaChip, pressed && styles.paisaChipPressed]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.paisaChipText}>{t.home.paisaAayaChip}</Text>
                  </Pressable>
                }
              />

              <View style={[styles.listCard, CARD_SHADOW]}>
                {mergedPayments.length > 0 ? (
                  mergedPayments.map((p, idx) => {
                    const rowInner = (
                      <>
                        <View style={styles.paymentLeft}>
                          <View style={styles.paymentIconBox}>
                            <ArrowDownLeftIcon size={16} color={COLORS.moneyIn} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.paymentName} numberOfLines={1}>
                              {p.isWalkIn || !p.name ? t.home.walkInName : p.name}
                            </Text>
                            <Text style={styles.paymentAgo}>{p.ago}</Text>
                          </View>
                        </View>
                        <Text style={styles.paymentAmount}>{formatINR(p.amount, { signed: true })}</Text>
                      </>
                    );

                    if (idx === 0) {
                      return (
                        <Animated.View key={p.id} style={{ backgroundColor: highlightBg }}>
                          <Pressable
                            onPress={() => router.push("/payment-check")}
                            style={({ pressed }) => [
                              styles.paymentRow,
                              pressed && styles.pressedSurface,
                            ]}
                          >
                            {rowInner}
                          </Pressable>
                        </Animated.View>
                      );
                    }

                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => router.push("/payment-check")}
                        style={({ pressed }) => [
                          styles.paymentRow,
                          styles.rowDivider,
                          pressed && styles.pressedSurface,
                        ]}
                      >
                        {rowInner}
                      </Pressable>
                    );
                  })
                ) : (
                  <View style={styles.emptyPayments}>
                    <Text style={styles.paymentAgo}>{t.home.noPaymentsYet}</Text>
                  </View>
                )}
              </View>
            </View>

            {/* 2x2 Quick Actions Grid */}
            <View style={styles.sectionBlock}>
              <SectionTitle title={t.home.quickActions} />

              <View style={styles.grid}>
                <Pressable
                  onPress={() => router.push("/khata")}
                  style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
                >
                  <BookIcon size={24} color={COLORS.primary} />
                  <BilingualLabel hi="खाता (उधार)" en="Khata (Udhaar)" />
                </Pressable>

                <Pressable
                  onPress={() => router.push("/regulars")}
                  style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
                >
                  <UsersIcon size={24} color={COLORS.primary} />
                  <BilingualLabel hi="नियमित ग्राहक" en="Regulars" />
                </Pressable>

                <Pressable
                  onPress={() => router.push("/restock")}
                  style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
                >
                  <BoxIcon size={24} color={COLORS.primary} />
                  <BilingualLabel hi="स्टॉक भरें" en="Restock" />
                </Pressable>

                <Pressable
                  onPress={() => router.push("/loan")}
                  style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
                >
                  <ShieldCheckIcon size={24} color={COLORS.primary} />
                  <BilingualLabel hi="लोन स्कोर" en="Loan score" />
                </Pressable>

                {([
                  ["/inventory", "स्टॉक", "Inventory"],
                  ["/vendors", "सप्लायर", "Vendors"],
                  ["/profile", "प्रोफ़ाइल", "Profile"],
                  ["/suggestions", "सुझाव", "Suggestions"],
                ] as const).map(([href, hi, en]) => (
                  <Pressable
                    key={href}
                    onPress={() => router.push(href)}
                    style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
                  >
                    <BoxIcon size={24} color={COLORS.primary} />
                    <BilingualLabel hi={hi} en={en} />
                  </Pressable>
                ))}
              </View>
            </View>
          </>
        )}
      </ScrollView>

      {/* Shop, Soundbox & API Connection Modal */}
      <Modal visible={profileOpen} transparent animationType="fade" onRequestClose={() => setProfileOpen(false)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalSheet} borderColor={COLORS.inkPrimary}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.heroTitle}>{shopName}</Text>
                <Text style={styles.uppercaseLabel}>{ownerName}</Text>
              </View>
              <Pressable
                onPress={() => setProfileOpen(false)}
                accessibilityLabel={t.common.close}
                style={styles.closeBtn}
              >
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            <View style={styles.statusRow}>
              <EditorialBadge
                tone={health?.database.ok ? "success" : "warning"}
                label={health?.database.ok ? t.home.dbOk(health.database.latencyMs) : t.home.checkingApi}
              />
              <EditorialBadge
                tone={realtimeConnected ? "accent" : "neutral"}
                label={realtimeConnected ? t.home.socketLive : t.home.socketOffline}
              />
            </View>

            {/* Soundbox voice setting (default ON) */}
            <View style={styles.soundboxRow}>
              <VolumeIcon size={20} color={COLORS.primary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.soundboxTitle}>{t.home.soundboxVoice}</Text>
                <Text style={styles.soundboxSub}>{t.home.soundboxVoiceSub}</Text>
              </View>
              <Switch
                value={soundboxEnabled}
                onValueChange={setSoundboxEnabled}
                trackColor={{ false: COLORS.borderStrong, true: COLORS.primary }}
                thumbColor={COLORS.white}
                accessibilityLabel={t.home.soundboxVoice}
              />
            </View>

            {health && (
              <Text style={styles.configInfo}>
                {t.home.configSummary(health.config.llm, health.config.voice, health.config.paytm)}
              </Text>
            )}

            <View style={{ gap: 6 }}>
              <Text style={styles.uppercaseLabel}>{t.home.apiBaseUrlLabel}</Text>
              <TextInput
                value={urlDraft}
                onChangeText={setUrlDraft}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://192.168.1.10:4000"
                style={styles.urlInput}
              />
              <EditorialButton
                title={t.home.saveReconnect}
                variant="secondary"
                onPress={() => {
                  hapticSuccess();
                  updateApiUrl(urlDraft);
                  setProfileOpen(false);
                }}
              />
            </View>

            <View style={styles.divider} />

            <EditorialButton
              title={t.home.collectDemoQr}
              loading={creatingDemo}
              onPress={handleCreateDemoQr}
              icon={<QrCodeIcon size={18} color={COLORS.white} />}
            />
          </EditorialCard>
        </View>
      </Modal>

      <PaymentLinkModal link={demoLink} onClose={() => setDemoLink(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  header: {
    backgroundColor: COLORS.canvasPrimary,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderDefault,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  greeting: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: -0.2,
    color: COLORS.inkPrimary,
  },
  shopRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  shopName: {
    fontFamily: FONTS.serifItalic,
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkSecondary,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.moneyIn,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  langToggle: {
    minHeight: 44,
    padding: 4,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  langPill: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RADII.sm,
  },
  langPillActive: {
    backgroundColor: COLORS.primary,
  },
  langHiText: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  langEnText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  langTextActive: {
    color: COLORS.white,
  },
  avatarBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  pressedSurface: {
    backgroundColor: COLORS.canvasAlt,
  },
  pressedWhite: {
    backgroundColor: COLORS.white,
  },
  pressedElevated: {
    backgroundColor: COLORS.surfaceElevated,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 36,
    gap: SPACING.md,
  },
  heroTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 20,
    lineHeight: 28,
    color: COLORS.inkPrimary,
  },
  uppercaseLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.9,
    textTransform: "uppercase",
    color: COLORS.inkSecondary,
  },
  heroBottomRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 6,
  },
  heroMetrics: {
    flex: 1,
    gap: 8,
  },
  deltaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.sm,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  deltaPos: {
    backgroundColor: COLORS.successBg,
    borderColor: COLORS.successBorder,
  },
  deltaNeg: {
    backgroundColor: COLORS.errorBg,
    borderColor: COLORS.errorBorder,
  },
  deltaText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
  },
  sparklineWrap: {
    width: 112,
    height: 48,
  },
  suggestionsBanner: {
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1.5,
  },
  actionCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  actionCardLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  actionTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 17,
    lineHeight: 23,
    color: COLORS.inkPrimary,
  },
  actionSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.inkSecondary,
  },
  reviewBtn: {
    paddingHorizontal: 16,
  },
  sectionBlock: {
    gap: 8,
  },
  paisaChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.full,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
  },
  paisaChipPressed: {
    backgroundColor: COLORS.warningBorder,
  },
  paisaChipText: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 13,
    color: COLORS.accentInk,
  },
  listCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
    overflow: "hidden",
  },
  paymentRow: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  paymentLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  paymentIconBox: {
    width: 36,
    height: 36,
    borderRadius: RADII.md,
    backgroundColor: COLORS.successBg,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
    alignItems: "center",
    justifyContent: "center",
  },
  paymentName: {
    fontFamily: FONTS.medium,
    fontSize: 16,
    lineHeight: 22,
    color: COLORS.inkPrimary,
  },
  paymentAgo: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkSecondary,
  },
  paymentAmount: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.moneyIn,
  },
  emptyPayments: {
    padding: SPACING.md,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  quickCard: {
    width: "48.8%",
    minHeight: 104,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    padding: 16,
    justifyContent: "space-between",
    gap: 10,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  modalSheet: {
    gap: 14,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    fontSize: 16,
    color: COLORS.inkSecondary,
  },
  statusRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  soundboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  soundboxTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  soundboxSub: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  configInfo: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkSecondary,
  },
  urlInput: {
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    fontFamily: FONTS.mono,
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.borderSubtle,
  },
});
