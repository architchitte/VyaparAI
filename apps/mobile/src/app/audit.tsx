import React, { useCallback, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import type { AuditEntry } from "@/api/types";
import { EditorialBadge, ErrorBanner, SubScreenHeader } from "@/components/EditorialUI";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";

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

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={COLORS.inkPrimary} />
        }
      >
        {error && <ErrorBanner message={error} onRetry={() => void load(true)} />}

        <View style={[styles.listCard, CARD_SHADOW]}>
          {entries.length > 0 ? (
            entries.map((entry, idx) => (
              <View key={entry.id} style={[styles.row, idx > 0 && styles.divider]}>
                <View style={styles.rowTop}>
                  <EditorialBadge
                    label={uiLanguage === "en" ? entry.actorBadge.label : entry.actorBadge.labelHi}
                    tone={actorTone(entry.actor)}
                  />
                  <Text style={styles.ago}>{entry.ago}</Text>
                </View>
                <Text style={styles.entryText}>{entry.text}</Text>
                <Text style={styles.actionCode}>{entry.action}</Text>
              </View>
            ))
          ) : (
            <View style={styles.empty}>
              <Text style={styles.ago}>{loading ? t.audit.loading : t.audit.empty}</Text>
            </View>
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
    paddingBottom: 32,
    gap: 12,
  },
  listCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
    overflow: "hidden",
  },
  row: {
    padding: SPACING.md,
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
    fontFamily: FONTS.regular,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  entryText: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  actionCode: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkMuted,
  },
  empty: {
    padding: SPACING.md,
  },
});
