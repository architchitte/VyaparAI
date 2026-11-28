import React from "react";
import {
  Alert,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, G, Rect, Text as SvgText } from "react-native-svg";
import { isDemoEndpoint, useDemoData } from "@/api/client";
import { useLoanScore } from "@/api/hooks";
import type { LoanFactor } from "@/api/types";
import { EditorialCard, SubScreenHeader } from "@/components/EditorialUI";
import {
  BilingualLabel,
  Chip,
  EmptyState,
  ErrorState,
  PrimaryButton,
  Skeleton,
} from "@/components/FoundationUI";
import { SparkleIcon } from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";

function scoreColor(score: number): string {
  if (score >= 75) return COLORS.moneyIn;
  if (score >= 50) return COLORS.saffron;
  return COLORS.warning;
}

function levelStyles(level: LoanFactor["level"]) {
  if (level === "high") {
    return { color: COLORS.moneyIn, tone: "green" as const, widthPct: "90%" as const };
  }
  if (level === "medium") {
    return { color: COLORS.saffron, tone: "saffron" as const, widthPct: "60%" as const };
  }
  return { color: COLORS.warning, tone: "red" as const, widthPct: "30%" as const };
}

function ScoreGaugeSvg({
  score,
  label,
}: {
  score: number;
  label: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const size = 168;
  const strokeWidth = 14;
  const r = (size - strokeWidth) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - clamped / 100);
  const color = scoreColor(clamped);

  return (
    <View style={styles.gaugeWrap}>
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <G rotation={-90} origin={`${cx}, ${cy}`}>
          <Circle
            cx={cx}
            cy={cy}
            r={r}
            stroke="#E2E8F0"
            strokeWidth={strokeWidth}
            fill="none"
          />
          <Circle
            cx={cx}
            cy={cy}
            r={r}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            fill="none"
          />
        </G>
      </Svg>
      <View style={styles.gaugeCenter} pointerEvents="none">
        <Text style={styles.gaugeScore}>
          {clamped}
          <Text style={styles.gaugeMax}>/100</Text>
        </Text>
        <Text style={[styles.gaugeLabel, { color }]}>{label}</Text>
      </View>
    </View>
  );
}

function MonthlyIncomeChart({
  data,
}: {
  data: { month: string; amount: number }[];
}) {
  if (data.length === 0) return null;

  const width = 324;
  const height = 140;
  const topPad = 14;
  const bottomPad = 24;
  const chartHeight = height - topPad - bottomPad;
  const maxVal = Math.max(1, ...data.map((m) => m.amount));
  const colWidth = width / data.length;
  const barWidth = Math.min(18, Math.max(8, colWidth * 0.56));

  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      {data.map((item, idx) => {
        const barH = Math.max(4, Math.round((item.amount / maxVal) * chartHeight));
        const x = idx * colWidth + (colWidth - barWidth) / 2;
        const y = topPad + chartHeight - barH;
        const isLast = idx === data.length - 1;
        return (
          <G key={`${item.month}-${idx}`}>
            <Rect
              x={x}
              y={y}
              width={barWidth}
              height={barH}
              rx={4}
              fill={isLast ? COLORS.primary : "#99F6E4"}
            />
            <SvgText
              x={x + barWidth / 2}
              y={height - 6}
              fontSize={9}
              fontWeight="600"
              fill={isLast ? COLORS.primary : "#64748B"}
              textAnchor="middle"
            >
              {item.month.slice(0, 3)}
            </SvgText>
          </G>
        );
      })}
    </Svg>
  );
}

export default function LoanScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, isHindi } = useTranslation();
  const loanQuery = useLoanScore();
  const demoGlobal = useDemoData();
  const isDemo = demoGlobal || isDemoEndpoint("/loan-score");

  const data = loanQuery.data;

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  };

  const handleSeeOffers = () => {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && typeof window.alert === "function") {
        window.alert(t.loan.demoOffersBody);
      }
      return;
    }
    Alert.alert(t.loan.demoOffersTitle, t.loan.demoOffersBody);
  };

  const getLevelLabel = (level: LoanFactor["level"]) => {
    if (level === "high") return t.loan.levelHigh;
    if (level === "medium") return t.loan.levelMedium;
    return t.loan.levelLow;
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.loan.title}
        subtitle={t.loan.subtitle}
        onBack={handleBack}
        right={isDemo ? <Chip label={t.home.demoDataBadge} tone="saffron" /> : undefined}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom + 24, SPACING.xl) },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={loanQuery.isRefetching}
            onRefresh={() => void loanQuery.refetch()}
            tintColor={COLORS.primary}
          />
        }
      >
        {loanQuery.isLoading ? (
          <View style={{ gap: SPACING.md }}>
            <Skeleton height={240} />
            <Skeleton height={180} />
            <Skeleton height={160} />
          </View>
        ) : loanQuery.isError && !data ? (
          <ErrorState
            title={t.loan.loadError}
            detail={loanQuery.error instanceof Error ? loanQuery.error.message : undefined}
            onRetry={() => void loanQuery.refetch()}
          />
        ) : !data ? (
          <EmptyState title={t.loan.loadError} />
        ) : (
          <>
            {/* Score Gauge Hero Card */}
            <EditorialCard style={styles.heroCard}>
              <ScoreGaugeSvg
                score={data.score}
                label={isHindi ? `${data.labelHi} · ${data.label}` : data.label}
              />

              <Text
                style={[
                  styles.eligibleText,
                  { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                ]}
              >
                {t.loan.eligibleUpTo(formatINR(data.eligibleAmount))}
              </Text>

              <View style={styles.disclaimerBox}>
                <Text style={styles.disclaimerText}>{t.loan.disclaimer}</Text>
              </View>
            </EditorialCard>

            {/* Why This Score Factors */}
            <EditorialCard style={styles.sectionCard}>
              <BilingualLabel hi="स्कोर क्यों?" en="Why this score" />
              <View style={styles.factorsList}>
                {data.factors.map((factor, idx) => {
                  const lvl = levelStyles(factor.level);
                  return (
                    <View
                      key={`${factor.name}-${idx}`}
                      style={[styles.factorRow, idx > 0 && styles.factorBorder]}
                    >
                      <View style={styles.factorHeader}>
                        <View style={{ flex: 1 }}>
                          <BilingualLabel hi={factor.nameHi} en={factor.name} />
                        </View>
                        <Text style={styles.factorVal}>{factor.value}</Text>
                        <Chip label={getLevelLabel(factor.level)} tone={lvl.tone} />
                      </View>
                      <View style={styles.levelTrack}>
                        <View
                          style={[
                            styles.levelFill,
                            { width: lvl.widthPct, backgroundColor: lvl.color },
                          ]}
                        />
                      </View>
                      <Text style={styles.factorExplanation}>{factor.explanation}</Text>
                    </View>
                  );
                })}
              </View>
            </EditorialCard>

            {/* 12-Month Income Mini Bar Chart */}
            {data.monthlyIncome.length > 0 && (
              <EditorialCard style={styles.sectionCard}>
                <Text
                  style={[
                    styles.cardTitle,
                    { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                  ]}
                >
                  {t.loan.monthlyIncomeTitle}
                </Text>
                <MonthlyIncomeChart data={data.monthlyIncome} />
              </EditorialCard>
            )}

            {/* Tip Card */}
            {!!data.tip && (
              <EditorialCard style={styles.tipCard} borderColor={COLORS.saffron}>
                <View style={styles.tipHeader}>
                  <SparkleIcon size={18} color={COLORS.accentInk} />
                  <Text
                    style={[
                      styles.tipTitle,
                      { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                    ]}
                  >
                    {t.loan.tipTitle}
                  </Text>
                </View>
                <Text style={styles.tipBody}>{data.tip}</Text>
              </EditorialCard>
            )}

            <PrimaryButton title={t.loan.seeOffersBtn} onPress={handleSeeOffers} />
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
    gap: SPACING.md,
  },
  heroCard: {
    alignItems: "center",
    paddingVertical: SPACING.lg,
    gap: SPACING.sm,
  },
  gaugeWrap: {
    width: 168,
    height: 168,
    alignItems: "center",
    justifyContent: "center",
  },
  gaugeCenter: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  gaugeScore: {
    fontFamily: FONTS.bold,
    fontSize: 34,
    color: COLORS.inkPrimary,
  },
  gaugeMax: {
    fontFamily: FONTS.medium,
    fontSize: 16,
    color: COLORS.inkMuted,
  },
  gaugeLabel: {
    marginTop: 2,
    fontFamily: FONTS.semibold,
    fontSize: 13,
    textAlign: "center",
  },
  eligibleText: {
    fontSize: 17,
    lineHeight: 24,
    color: COLORS.inkPrimary,
    textAlign: "center",
  },
  disclaimerBox: {
    backgroundColor: COLORS.canvasAlt,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  disclaimerText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkMuted,
    textAlign: "center",
  },
  sectionCard: {
    gap: 12,
  },
  cardTitle: {
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  factorsList: {
    gap: 12,
  },
  factorRow: {
    gap: 8,
  },
  factorBorder: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
    paddingTop: 12,
  },
  factorHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  factorVal: {
    fontFamily: FONTS.bold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  levelTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.canvasAlt,
    overflow: "hidden",
  },
  levelFill: {
    height: "100%",
    borderRadius: 4,
  },
  factorExplanation: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.inkSecondary,
  },
  tipCard: {
    backgroundColor: COLORS.accentSoft,
    gap: 6,
  },
  tipHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  tipTitle: {
    fontSize: 15,
    color: COLORS.accentInk,
  },
  tipBody: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkPrimary,
  },
});
