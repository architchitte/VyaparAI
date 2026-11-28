import React, { useCallback, useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import { queryKeys, useHomeSummary } from "@/api/hooks";
import { queryClient } from "@/api/queryClient";
import type { HealthResponse, HomeSummary, PaymentLinkResponse } from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SectionTitle,
} from "@/components/EditorialUI";
import {
  ArrowDownLeftIcon,
  BellIcon,
  BookIcon,
  BoxIcon,
  QrCodeIcon,
  ShieldCheckIcon,
  SparkleIcon,
  SparklineSvg,
  TrendingUpIcon,
  UsersIcon,
} from "@/components/Icons";
import { PaymentLinkModal } from "@/components/PaymentLinkModal";
import { BilingualLabel } from "@/components/FoundationUI";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, getInitials, sameWeekdayLabel } from "@/utils/format";

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    setPendingSuggestions,
    realtimeConnected,
    dataVersion,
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

  const [profileOpen, setProfileOpen] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [urlDraft, setUrlDraft] = useState(apiUrl);
  const [demoLink, setDemoLink] = useState<PaymentLinkResponse | null>(null);
  const [creatingDemo, setCreatingDemo] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await queryClient.fetchQuery({ queryKey: queryKeys.home(), queryFn: api.homeSummary, staleTime: 0 });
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

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* Sticky Warm Editorial Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Pressable onLongPress={() => router.push("/dev")} delayLongPress={650} accessibilityLabel="Open developer diagnostics" testID="home-title-dev-trigger"><Text
            style={[styles.greeting, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}
            numberOfLines={1}
          >
            {t.home.greeting(firstName)}
          </Text></Pressable>
          <View style={styles.shopRow}>
            <Text style={styles.shopName} numberOfLines={1}>
              {shopName}
            </Text>
            {realtimeConnected && <View style={styles.liveDot} />}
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

          {/* Bell Icon -> Audit Log */}
          <Pressable
            onPress={() => router.push("/audit")}
            accessibilityLabel={t.home.auditAccessibility}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressedSurface]}
          >
            <BellIcon size={20} color={COLORS.inkSecondary} />
            {pendingCount > 0 && <View style={styles.bellDot} />}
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

        {/* Hero Card: Today's Sales */}
        <EditorialCard>
          <Text style={[styles.heroTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
            {t.home.todaysSales}
          </Text>

          <View style={styles.heroBottomRow}>
            <View style={styles.heroMetrics}>
              <Text style={styles.heroAmount}>
                {loading && !summary ? t.common.loadingAmount : formatINR(summary?.todaySales ?? 0)}
              </Text>
              <View
                style={[
                  styles.deltaPill,
                  pct !== null && pct !== undefined && pct < 0 ? styles.deltaNeg : styles.deltaPos,
                ]}
              >
                <TrendingUpIcon
                  size={15}
                  color={pct !== null && pct !== undefined && pct < 0 ? COLORS.errorInk : COLORS.successInk}
                />
                <Text
                  style={[
                    styles.deltaText,
                    { color: pct !== null && pct !== undefined && pct < 0 ? COLORS.errorInk : COLORS.successInk },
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

        {/* Highlighted Card: Pending Suggestions */}
        <EditorialCard borderColor={COLORS.accentAction} style={styles.actionCard}>
          <View style={styles.actionCardLeft}>
            <SparkleIcon size={20} color={COLORS.accentInk} />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.actionTitle,
                  { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                ]}
              >
                {pendingCount > 0 ? t.home.suggestionsReady(pendingCount) : t.home.allSuggestionsDone}
              </Text>
              <Text style={styles.actionSub}>
                {pendingCount > 0 ? t.home.suggestionsWaiting(pendingCount) : t.home.reviewAiHistory}
              </Text>
            </View>
          </View>
          <EditorialButton
            title={pendingCount > 0 ? t.home.reviewBtn : t.home.viewBtn}
            onPress={() => router.push("/(tabs)/suggestions")}
            style={styles.reviewBtn}
          />
        </EditorialCard>

        {/* Live Payments Section */}
        <View style={styles.sectionBlock}>
          <SectionTitle
            title={t.home.livePayments}
            right={
              <Pressable onPress={() => router.push("/payment-check")} hitSlop={8}>
                <Text style={styles.upiCheckLink}>{t.home.upiCheck}</Text>
              </Pressable>
            }
          />

          <View style={[styles.listCard, CARD_SHADOW]}>
            {summary?.latestPayments && summary.latestPayments.length > 0 ? (
              summary.latestPayments.map((p, idx) => (
                <Pressable
                  key={p.id}
                  onPress={() => router.push("/payment-check")}
                  style={({ pressed }) => [
                    styles.paymentRow,
                    idx > 0 && styles.rowDivider,
                    pressed && styles.pressedSurface,
                  ]}
                >
                  <View style={styles.paymentLeft}>
                    <View style={styles.paymentIconBox}>
                      <ArrowDownLeftIcon size={16} color={COLORS.successInk} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.paymentName} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={styles.paymentAgo}>{p.ago}</Text>
                    </View>
                  </View>
                  <Text style={styles.paymentAmount}>{formatINR(p.amount, { signed: true })}</Text>
                </Pressable>
              ))
            ) : (
              <View style={styles.emptyPayments}>
                <Text style={styles.paymentAgo}>
                  {loading ? t.home.loadingPayments : t.home.noPaymentsYet}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* 2x2 Quick Actions Grid */}
        <View style={styles.sectionBlock}>
          <SectionTitle title={t.home.quickActions} />

          <View style={styles.grid}>
            <Pressable
              onPress={() => router.push("/(tabs)/khata")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <BookIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text
                  style={[
                    styles.quickTitle,
                    { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                  ]}
                >
                  {t.home.quickKhataTitle}
                </Text>
                <Text style={styles.quickSub}>{t.home.quickKhataSub}</Text>
              </View>
            </Pressable>

            <Pressable
              onPress={() => router.push("/regulars")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <UsersIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text
                  style={[
                    styles.quickTitle,
                    { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                  ]}
                >
                  {t.home.quickRegularsTitle}
                </Text>
                <Text style={styles.quickSub}>{t.home.quickRegularsSub}</Text>
              </View>
            </Pressable>

            <Pressable
              onPress={() => router.push("/restock")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <BoxIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text
                  style={[
                    styles.quickTitle,
                    { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                  ]}
                >
                  {t.home.quickRestockTitle}
                </Text>
                <Text style={styles.quickSub}>{t.home.quickRestockSub}</Text>
              </View>
            </Pressable>
            <Pressable
              onPress={() => router.push("/loan")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <ShieldCheckIcon size={24} color={COLORS.primary} />
              <BilingualLabel hi="लोन तैयारी" en="Loan readiness" />
            </Pressable>

            <Pressable
              onPress={() => router.push("/briefing")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <ShieldCheckIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text
                  style={[
                    styles.quickTitle,
                    { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                  ]}
                >
                  {t.home.quickBriefingTitle}
                </Text>
                <Text style={styles.quickSub}>{t.home.quickBriefingSub}</Text>
              </View>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Shop & API Connection Modal */}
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
    backgroundColor: COLORS.successInk,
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
    backgroundColor: COLORS.inkPrimary,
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
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  bellDot: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 8,
    height: 8,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.accentFocus,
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
  heroAmount: {
    fontFamily: FONTS.display,
    fontSize: 36,
    lineHeight: 40,
    letterSpacing: -1.0,
    color: COLORS.inkPrimary,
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
  upiCheckLink: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    letterSpacing: 0.7,
    color: COLORS.inkPrimary,
    textDecorationLine: "underline",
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
    color: COLORS.successInk,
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
  quickTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 15,
    lineHeight: 22,
    color: COLORS.inkPrimary,
  },
  quickSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkSecondary,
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
