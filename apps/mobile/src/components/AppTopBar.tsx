import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { BulbIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";

/** Home + Dashboard top bar: wordmark (long-press → /dev) and Suggestions with pending badge. */
export function AppTopBar({ right }: { right?: React.ReactNode }) {
  const router = useRouter();
  const { pendingSuggestions } = useApp();
  const { t } = useTranslation();
  return (
    <View style={styles.bar}>
      <Pressable onLongPress={() => router.push("/dev")} delayLongPress={650} style={{ flex: 1 }}>
        <Text style={styles.wordmark}>
          Vyapar<Text style={{ color: COLORS.saffron }}>AI</Text>
        </Text>
      </Pressable>
      {right}
      <Pressable
        onPress={() => router.push("/suggestions")}
        accessibilityLabel={t.tabs.suggestions}
        style={styles.iconBtn}
        hitSlop={6}
      >
        <BulbIcon size={22} color={COLORS.inkPrimary} />
        {pendingSuggestions > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{pendingSuggestions}</Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: SPACING.md, paddingVertical: 10 },
  wordmark: { fontFamily: FONTS.bold, fontSize: 22, letterSpacing: -0.3, color: COLORS.primary },
  iconBtn: { width: 42, height: 42, borderRadius: RADII.full, borderWidth: 1, borderColor: COLORS.borderDefault, backgroundColor: COLORS.white, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: COLORS.accentPrimary, alignItems: "center", justifyContent: "center" },
  badgeText: { fontFamily: FONTS.mono, fontSize: 10, lineHeight: 13, color: COLORS.accentInk },
});
