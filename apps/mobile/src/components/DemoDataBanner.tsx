import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useDemoData } from "@/api/client";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS } from "@/theme/tokens";

/** Visible on every screen while fixtures are serving data. */
export function DemoDataBanner() {
  const demo = useDemoData();
  const { t } = useTranslation();
  if (!demo) return null;
  return (
    <View style={styles.banner} accessibilityRole="text">
      <Text style={styles.text}>{t.home.demoDataBadge}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: COLORS.accentSoft, borderBottomWidth: 1, borderBottomColor: COLORS.accentPrimary, paddingVertical: 3, alignItems: "center" },
  text: { color: COLORS.accentInk, fontFamily: FONTS.semibold, fontSize: 12, lineHeight: 18 },
});
