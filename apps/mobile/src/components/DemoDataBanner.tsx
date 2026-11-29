import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDemoData } from "@/api/client";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII } from "@/theme/tokens";

/**
 * Small floating chip, visible on every screen while fixtures are serving data.
 * Absolutely positioned below the status bar so it never pushes the layout or hides under the notch.
 */
export function DemoDataBanner() {
  const demo = useDemoData();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  if (!demo) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + 2 }]}>
      <View style={styles.chip} accessibilityRole="text">
        <Text style={styles.text}>{t.home.demoDataBadge}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 0, right: 0, alignItems: "center", zIndex: 100, elevation: 100 },
  chip: {
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accentPrimary,
    borderRadius: RADII.full,
    paddingHorizontal: 10,
    paddingVertical: 1,
  },
  text: { color: COLORS.accentInk, fontFamily: FONTS.semibold, fontSize: 11, lineHeight: 16 },
});
