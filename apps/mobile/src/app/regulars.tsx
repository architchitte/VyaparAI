import React, { useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Rect } from "react-native-svg";
import { isDemoEndpoint, useDemoData } from "@/api/client";
import { useProposeRegulars, useRegulars } from "@/api/hooks";
import type { RegularCustomer } from "@/api/types";
import { EditorialCard, ErrorBanner, SubScreenHeader } from "@/components/EditorialUI";
import {
  Avatar,
  BilingualLabel,
  Chip,
  EmptyState,
  ErrorState,
  PrimaryButton,
  Skeleton,
} from "@/components/FoundationUI";
import { AlertTriangleIcon, UsersIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";

const DAY_MS = 86_400_000;
const TIMELINE_DAYS = 30;

function VisitTimelineSvg({
  visitTimeline,
  daysSince,
}: {
  visitTimeline: string[];
  daysSince: number;
}) {
  const { activeSet, gapStartIdx } = useMemo(() => {
    const parsedMs = visitTimeline
      .map((iso) => {
        const d = new Date(iso);
        return Number.isNaN(d.getTime())
          ? null
          : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      })
      .filter((v): v is number => v !== null);

    const now = new Date();
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const set = new Set<number>();

    // Plot against real UTC calendar days first; if fixture dates are older, align relative to last visit + daysSince
    for (const ms of parsedMs) {
      const diff = Math.round((todayUtc - ms) / DAY_MS);
      const idx = TIMELINE_DAYS - 1 - diff;
      if (idx >= 0 && idx < TIMELINE_DAYS) {
        set.add(idx);
      }
    }

    if (set.size === 0 && parsedMs.length > 0) {
      const latestMs = Math.max(...parsedMs);
      const clampedSince = Math.max(0, Math.min(TIMELINE_DAYS - 1, Math.round(daysSince)));
      const anchorIdx = TIMELINE_DAYS - 1 - clampedSince;
      for (const ms of parsedMs) {
        const daysBeforeLatest = Math.round((latestMs - ms) / DAY_MS);
        const idx = anchorIdx - daysBeforeLatest;
        if (idx >= 0 && idx < TIMELINE_DAYS) {
          set.add(idx);
        }
      }
    }

    const gapDays = Math.max(0, Math.min(TIMELINE_DAYS, Math.round(daysSince)));
    return {
      activeSet: set,
      gapStartIdx: TIMELINE_DAYS - gapDays,
    };
  }, [daysSince, visitTimeline]);

  const width = 300;
  const padX = 8;
  const step = (width - padX * 2) / (TIMELINE_DAYS - 1);
  const hasGap = gapStartIdx < TIMELINE_DAYS;
  const gapX = padX + gapStartIdx * step - 4;
  const gapW = Math.max(10, width - padX + 4 - gapX);

  return (
    <Svg width="100%" height={28} viewBox={`0 0 ${width} 28`} fill="none">
      {hasGap && (
        <Rect
          x={gapX}
          y={4}
          width={gapW}
          height={20}
          rx={6}
          fill={COLORS.accentSoft}
          stroke={COLORS.saffron}
          strokeWidth={1}
        />
      )}
      {Array.from({ length: TIMELINE_DAYS }, (_, idx) => {
        const cx = padX + idx * step;
        const visited = activeSet.has(idx);
        const inGap = idx >= gapStartIdx;
        return (
          <Circle
            key={idx}
            cx={cx}
            cy={14}
            r={visited ? 4.2 : 2}
            fill={visited ? COLORS.primary : inGap ? "#F59E0B" : "#CBD5E1"}
            opacity={visited ? 1 : inGap ? 0.5 : 0.7}
          />
        );
      })}
    </Svg>
  );
}

function getStatusTone(status: RegularCustomer["status"]): "saffron" | "neutral" | "green" {
  if (status === "new") return "saffron";
  if (status === "won_back" || status === "sent") return "green";
  return "neutral";
}

export default function RegularsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, isHindi } = useTranslation();
  const { bumpDataVersion } = useApp();
  const regularsQuery = useRegulars();
  const proposeMutation = useProposeRegulars();
  const demoGlobal = useDemoData();
  const isDemo = demoGlobal || isDemoEndpoint("/regulars");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const customers = useMemo(
    () => regularsQuery.data?.customers ?? [],
    [regularsQuery.data?.customers],
  );
  const summary = regularsQuery.data?.summary;

  const newCustomerIds = useMemo(
    () => new Set(customers.filter((c) => c.status === "new").map((c) => c.customerId)),
    [customers],
  );
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => newCustomerIds.has(id)),
    [newCustomerIds, selectedIds],
  );

  const toggleCustomer = (id: string) => {
    if (!newCustomerIds.has(id)) return;
    setSubmitError(null);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const getStatusLabel = (status: RegularCustomer["status"]) => {
    switch (status) {
      case "new":
        return t.regulars.statusNew;
      case "pending":
        return t.regulars.statusPending;
      case "sent":
        return t.regulars.statusSent;
      case "won_back":
        return t.regulars.statusWonBack;
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  };

  const handleSendOffers = async () => {
    if (validSelectedIds.length === 0) return;
    setSubmitError(null);
    try {
      const res = await proposeMutation.mutateAsync(validSelectedIds);
      const count = res.proposalIds?.length || validSelectedIds.length;
      setSelectedIds([]);
      bumpDataVersion();
      router.replace({
        pathname: "/(tabs)/suggestions",
        params: {
          filter: "regulars",
          proposed: String(count),
          proposedTs: String(Date.now()),
        },
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t.regulars.proposeError);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.regulars.title}
        subtitle={t.regulars.subtitle}
        onBack={handleBack}
        right={isDemo ? <Chip label={t.home.demoDataBadge} tone="saffron" /> : undefined}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={regularsQuery.isRefetching}
            onRefresh={() => void regularsQuery.refetch()}
            tintColor={COLORS.primary}
          />
        }
      >
        {submitError && <ErrorBanner message={submitError} />}

        {regularsQuery.isLoading ? (
          <View style={{ gap: SPACING.md }}>
            <Skeleton height={86} />
            <Skeleton height={84} />
            <Skeleton height={156} />
            <Skeleton height={156} />
          </View>
        ) : regularsQuery.isError && !regularsQuery.data ? (
          <ErrorState
            title={t.regulars.loadError}
            detail={regularsQuery.error instanceof Error ? regularsQuery.error.message : undefined}
            onRetry={() => void regularsQuery.refetch()}
          />
        ) : (
          <>
            {summary && (
              <>
                {/* Alert Banner */}
                <EditorialCard
                  style={styles.alertCard}
                  borderColor={COLORS.saffron}
                >
                  <View style={styles.alertRow}>
                    <View style={styles.alertIconWrap}>
                      <AlertTriangleIcon size={20} color={COLORS.accentInk} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.alertText,
                          { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                        ]}
                      >
                        {t.regulars.alertBanner(summary.missing, formatINR(summary.moneyAtRisk))}
                      </Text>
                      <Text style={styles.alertSub}>{t.regulars.selectHint}</Text>
                    </View>
                  </View>
                </EditorialCard>

                {/* KPI Row */}
                <View style={styles.kpiRow}>
                  <EditorialCard style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{summary.regulars}</Text>
                    <Text style={styles.kpiLabel}>{t.regulars.kpiRegulars}</Text>
                  </EditorialCard>
                  <EditorialCard style={styles.kpiCard} borderColor={COLORS.saffron}>
                    <Text style={[styles.kpiValue, { color: COLORS.accentInk }]}>
                      {summary.missing}
                    </Text>
                    <Text style={styles.kpiLabel}>{t.regulars.kpiMissing}</Text>
                  </EditorialCard>
                  <EditorialCard style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: COLORS.moneyIn }]}>
                      {summary.winbackRate}%
                    </Text>
                    <Text style={styles.kpiLabel}>{t.regulars.kpiWinback}</Text>
                  </EditorialCard>
                </View>
              </>
            )}

            {/* Section Title */}
            <View style={styles.sectionHeader}>
              <UsersIcon size={18} color={COLORS.primary} />
              <BilingualLabel hi="गायब नियमित ग्राहक" en="Missing regulars" />
            </View>

            {customers.length === 0 ? (
              <EmptyState title={t.regulars.empty} />
            ) : (
              customers.map((customer) => {
                const selectable = customer.status === "new";
                const checked = selectable && validSelectedIds.includes(customer.customerId);
                return (
                  <Pressable
                    key={customer.customerId}
                    disabled={!selectable}
                    onPress={() => toggleCustomer(customer.customerId)}
                    accessibilityRole={selectable ? "checkbox" : undefined}
                    accessibilityState={selectable ? { checked } : undefined}
                  >
                    <EditorialCard
                      style={[styles.customerCard, checked && styles.customerCardSelected]}
                      borderColor={checked ? COLORS.primary : COLORS.borderDefault}
                    >
                      <View style={styles.cardTopRow}>
                        <Avatar name={customer.name} size={42} />
                        <View style={{ flex: 1, gap: 4 }}>
                          <View style={styles.nameBadgeRow}>
                            <Text style={styles.customerName} numberOfLines={1}>
                              {customer.name}
                            </Text>
                            <Chip
                              label={getStatusLabel(customer.status)}
                              tone={getStatusTone(customer.status)}
                            />
                          </View>
                          <Text
                            style={[
                              styles.statsText,
                              { fontFamily: isHindi ? FONTS.hindiRegular : FONTS.regular },
                            ]}
                          >
                            {t.regulars.statsLine(customer.usualGapDays, customer.daysSince)}
                          </Text>
                        </View>

                        {selectable && (
                          <Pressable
                            onPress={() => toggleCustomer(customer.customerId)}
                            hitSlop={10}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked }}
                            accessibilityLabel={customer.name}
                            style={[styles.checkbox, checked && styles.checkboxChecked]}
                          >
                            {checked && <Text style={styles.checkMark}>✓</Text>}
                          </Pressable>
                        )}
                      </View>

                      {/* 30-day visit timeline */}
                      <View style={styles.timelineWrap}>
                        <View style={styles.timelineLabelRow}>
                          <Text style={styles.timelineCaption}>{t.regulars.timelineLabel}</Text>
                          <View style={styles.legendRow}>
                            <View style={styles.legendDotGap} />
                            <Text style={styles.timelineCaption}>{t.regulars.recentGap}</Text>
                          </View>
                        </View>
                        <VisitTimelineSvg
                          visitTimeline={customer.visitTimeline}
                          daysSince={customer.daysSince}
                        />
                      </View>

                      <View style={styles.cardFooterRow}>
                        <View>
                          <Text style={styles.spendLabel}>{t.regulars.monthlySpendLabel}</Text>
                          <Text style={styles.spendValue}>
                            {formatINR(customer.monthlySpend)}
                          </Text>
                        </View>
                        <Chip
                          label={t.regulars.offerChip(formatINR(customer.suggestedOffer.amount))}
                          tone="saffron"
                        />
                      </View>
                    </EditorialCard>
                  </Pressable>
                );
              })
            )}
          </>
        )}
      </ScrollView>

      {/* Sticky Bottom Action Bar */}
      {!regularsQuery.isLoading && !regularsQuery.isError && (
        <View
          style={[
            styles.stickyFooter,
            { paddingBottom: Math.max(insets.bottom, SPACING.md) },
          ]}
        >
          <PrimaryButton
            title={
              isHindi && validSelectedIds.length > 0
                ? `${validSelectedIds.length} को ऑफ़र भेजें / Send offer to ${validSelectedIds.length}`
                : t.regulars.sendOffers(validSelectedIds.length)
            }
            disabled={validSelectedIds.length === 0}
            loading={proposeMutation.isPending}
            onPress={() => void handleSendOffers()}
          />
        </View>
      )}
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
    paddingBottom: 120,
    gap: SPACING.md,
  },
  alertCard: {
    backgroundColor: COLORS.accentSoft,
  },
  alertRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  alertIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#FEF3C7",
    alignItems: "center",
    justifyContent: "center",
  },
  alertText: {
    fontSize: 16,
    lineHeight: 22,
    color: COLORS.accentInk,
  },
  alertSub: {
    marginTop: 2,
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkSecondary,
  },
  kpiRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  kpiCard: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  kpiValue: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    color: COLORS.inkPrimary,
  },
  kpiLabel: {
    marginTop: 4,
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  customerCard: {
    gap: 12,
  },
  customerCardSelected: {
    backgroundColor: "#F0FDFA",
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  nameBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  customerName: {
    fontFamily: FONTS.semibold,
    fontSize: 16,
    color: COLORS.inkPrimary,
    flexShrink: 1,
  },
  statsText: {
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.inkSecondary,
  },
  checkbox: {
    width: 28,
    height: 28,
    minWidth: 28,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  checkboxChecked: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  checkMark: {
    color: COLORS.white,
    fontFamily: FONTS.bold,
    fontSize: 15,
  },
  timelineWrap: {
    backgroundColor: COLORS.canvasAlt,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  timelineLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  timelineCaption: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    color: COLORS.inkMuted,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendDotGap: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.saffron,
  },
  cardFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
    paddingTop: 10,
  },
  spendLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    color: COLORS.inkMuted,
    textTransform: "uppercase",
  },
  spendValue: {
    fontFamily: FONTS.bold,
    fontSize: 16,
    color: COLORS.inkPrimary,
    marginTop: 2,
  },
  stickyFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
    paddingHorizontal: SPACING.md,
    paddingTop: 12,
  },
});
