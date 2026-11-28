import React, { memo, useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import type { AuditEntry } from "@/api/types";
import { EditorialBadge, ErrorBanner, SubScreenHeader } from "@/components/EditorialUI";
import { EmptyState, ErrorState, Skeleton } from "@/components/FoundationUI";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";

const AuditRow = memo(function AuditRow({
  entry,
  label,
  tone,
  isFirst,
}: {
  entry: AuditEntry;
  label: string;
  tone: "accent" | "warning" | "neutral";
  isFirst: boolean;
}) {
  return (
    <View style={[styles.row, !isFirst && styles.divider]}>
      <View style={styles.rowTop}>
        <EditorialBadge label={label} tone={tone} />
        <Text style={styles.ago}>{entry.ago}</Text>
      </View>
      <Text style={styles.entryText}>{entry.text}</Text>
      <Text style={styles.actionCode}>{entry.action}</Text>
    </View>
  );
});

export default function AuditScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, uiLanguage } = useTranslation();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const res = await api.audit(50);
      setEntries(res.entries);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.audit.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.audit.loadError]);

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  const actorTone = (actor: AuditEntry["actor"]) => {
    if (actor === "merchant") return "accent" as const;
    if (actor === "agent") return "warning" as const;
    return "neutral" as const;
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.audit.title}
        subtitle={t.audit.subtitle}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      />

      <FlatList
        data={entries}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={COLORS.primary} />
        }
        ListHeaderComponent={
          error && entries.length > 0 ? (
            <ErrorBanner message={error} onRetry={() => void load(true)} />
          ) : undefined
        }
        ListEmptyComponent={
          loading ? (
            <View style={{ gap: SPACING.sm }}>
              <Skeleton height={84} />
              <Skeleton height={84} />
              <Skeleton height={84} />
            </View>
          ) : error ? (
            <ErrorState title={t.audit.loadError} detail={error} onRetry={() => void load(true)} />
          ) : (
            <EmptyState title={t.audit.empty} />
          )
        }
        renderItem={({ item, index }) => (
          <View
            style={[
              styles.listItemCard,
              CARD_SHADOW,
              index === 0 && styles.firstCard,
              index === entries.length - 1 && styles.lastCard,
            ]}
          >
            <AuditRow
              entry={item}
              label={uiLanguage === "en" ? item.actorBadge.label : item.actorBadge.labelHi}
              tone={actorTone(item.actor)}
              isFirst={index === 0}
            />
          </View>
        )}
      />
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
    paddingBottom: 32,
  },
  listItemCard: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
  },
  firstCard: {
    borderTopWidth: 1,
    borderTopLeftRadius: RADII.lg,
    borderTopRightRadius: RADII.lg,
  },
  lastCard: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: RADII.lg,
    borderBottomRightRadius: RADII.lg,
  },
  row: {
    padding: 14,
    gap: 6,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  ago: {
    fontFamily: FONTS.mono,
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  entryText: {
    fontFamily: FONTS.regular,
    fontSize: 15,
    lineHeight: 22,
    color: COLORS.inkPrimary,
  },
  actionCode: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkMuted,
  },
});
