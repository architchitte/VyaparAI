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
import { useApp } from "@/context/AppContext";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, getInitials, sameWeekdayLabel } from "@/utils/format";

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    uiLanguage,
    setUiLanguage,
    setPendingSuggestions,
    realtimeConnected,
    dataVersion,
    apiUrl,
    updateApiUrl,
  } = useApp();

  const [summary, setSummary] = useState<HomeSummary | null>(null);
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
      const data = await api.homeSummary();
      setSummary(data);
      setPendingSuggestions(data.pendingSuggestions);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load summary");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [setPendingSuggestions]);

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
      setError(err instanceof Error ? err.message : "Could not create demo link");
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
  const weekday = sameWeekdayLabel();
  const isHindi = uiLanguage === "hi";

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* Sticky Warm Editorial Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.greeting} numberOfLines={1}>
            {isHindi ? `नमस्ते, ${firstName} जी` : `Namaste, ${firstName} ji`}
          </Text>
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
            accessibilityLabel="Toggle language between Hindi and English"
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
            accessibilityLabel="Activity & audit log"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressedSurface]}
          >
            <BellIcon size={20} color={COLORS.inkSecondary} />
            {pendingCount > 0 && <View style={styles.bellDot} />}
          </Pressable>

          {/* Profile Avatar */}
          <Pressable
            onPress={openProfile}
            accessibilityLabel="Shop profile and connection"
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
          <Text style={styles.hindiTitle}>आज की बिक्री</Text>
          <Text style={styles.uppercaseLabel}>TODAY&apos;S SALES</Text>

          <View style={styles.heroBottomRow}>
            <View style={styles.heroMetrics}>
              <Text style={styles.heroAmount}>
                {loading && !summary ? "₹..." : formatINR(summary?.todaySales ?? 0)}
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
                    ? `${summary?.todayPaymentsCount ?? 0} payments today`
                    : `${pct >= 0 ? "+" : ""}${pct}% vs last ${weekday}`}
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
              <Text style={styles.actionTitle}>
                {pendingCount > 0 ? `${pendingCount} सुझाव तैयार हैं` : "सभी सुझाव पूरे हैं"}
              </Text>
              <Text style={styles.actionSub}>
                {pendingCount > 0
                  ? `${pendingCount} suggestion${pendingCount === 1 ? "" : "s"} waiting for you`
                  : "All caught up · Review AI history"}
              </Text>
            </View>
          </View>
          <EditorialButton
            title={pendingCount > 0 ? "Review" : "View"}
            onPress={() => router.push("/(tabs)/suggestions")}
            style={styles.reviewBtn}
          />
        </EditorialCard>

        {/* Live Payments Section */}
        <View style={styles.sectionBlock}>
          <SectionTitle
            hindi="लाइव पेमेंट"
            english="LIVE PAYMENTS"
            right={
              <Pressable onPress={() => router.push("/payment-check")} hitSlop={8}>
                <Text style={styles.upiCheckLink}>UPI CHECK</Text>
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
                  {loading ? "Loading live payments..." : "No recent payments yet today."}
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* 2x2 Quick Actions Grid */}
        <View style={styles.sectionBlock}>
          <SectionTitle hindi="त्वरित कार्य" english="QUICK ACTIONS" />

          <View style={styles.grid}>
            <Pressable
              onPress={() => router.push("/(tabs)/khata")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <BookIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text style={styles.quickHindi}>खाता (उधार)</Text>
                <Text style={styles.quickSub}>Khata (udhaar)</Text>
              </View>
            </Pressable>

            <Pressable
              onPress={() => router.push({ pathname: "/(tabs)/suggestions", params: { filter: "regulars" } })}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <UsersIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text style={styles.quickHindi}>नियमित ग्राहक</Text>
                <Text style={styles.quickSub}>Regulars</Text>
              </View>
            </Pressable>

            <Pressable
              onPress={() => router.push("/(tabs)/stock")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <BoxIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text style={styles.quickHindi}>स्टॉक भरें</Text>
                <Text style={styles.quickSub}>Restock</Text>
              </View>
            </Pressable>

            <Pressable
              onPress={() => router.push("/briefing")}
              style={({ pressed }) => [styles.quickCard, CARD_SHADOW, pressed && styles.pressedElevated]}
            >
              <ShieldCheckIcon size={24} color={COLORS.inkSecondary} />
              <View>
                <Text style={styles.quickHindi}>शाम की रिपोर्ट</Text>
                <Text style={styles.quickSub}>Evening briefing</Text>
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
                <Text style={styles.hindiTitle}>{shopName}</Text>
                <Text style={styles.uppercaseLabel}>{ownerName}</Text>
              </View>
              <Pressable onPress={() => setProfileOpen(false)} style={styles.closeBtn}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            <View style={styles.statusRow}>
              <EditorialBadge
                tone={health?.database.ok ? "success" : "warning"}
                label={health?.database.ok ? `DB OK (${health.database.latencyMs}ms)` : "Checking API"}
              />
              <EditorialBadge
                tone={realtimeConnected ? "accent" : "neutral"}
                label={realtimeConnected ? "Socket Live" : "Socket Offline"}
              />
            </View>

            {health && (
              <Text style={styles.configInfo}>
                LLM: {health.config.llm} · Voice: {health.config.voice} · Paytm: {health.config.paytm}
              </Text>
            )}

            <View style={{ gap: 6 }}>
              <Text style={styles.uppercaseLabel}>API BASE URL (LAN / EMULATOR)</Text>
              <TextInput
                value={urlDraft}
                onChangeText={setUrlDraft}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="http://192.168.1.10:4000"
                style={styles.urlInput}
              />
              <EditorialButton
                title="Save & Reconnect"
                variant="secondary"
                onPress={() => {
                  updateApiUrl(urlDraft);
                  setProfileOpen(false);
                }}
              />
            </View>

            <View style={styles.divider} />

            <EditorialButton
              title="Collect ₹50 Demo Payment (Paytm QR)"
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
  hindiTitle: {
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
  quickHindi: {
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
