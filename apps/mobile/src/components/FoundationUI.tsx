import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useRouter } from "expo-router";
import { useLanguage, useTranslation } from "@/i18n";
import { formatINR, getInitials } from "@/utils/format";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING, TYPOGRAPHY } from "@/theme/tokens";
import { ArrowLeftIcon } from "./Icons";

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, CARD_SHADOW, style]}>{children}</View>;
}

type ButtonProps = { title: string; onPress: () => void; disabled?: boolean; loading?: boolean; style?: StyleProp<ViewStyle> };
export function PrimaryButton({ title, onPress, disabled, loading, style }: ButtonProps) {
  return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || loading} style={[styles.button, styles.primary, (disabled || loading) && styles.disabled, style]}>{loading ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.primaryText}>{title}</Text>}</Pressable>;
}
export function SecondaryButton({ title, onPress, disabled, loading, style }: ButtonProps) {
  return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || loading} style={[styles.button, styles.secondary, (disabled || loading) && styles.disabled, style]}>{loading ? <ActivityIndicator color={COLORS.primary} /> : <Text style={styles.secondaryText}>{title}</Text>}</Pressable>;
}
export function TextLink({ title, onPress }: Pick<ButtonProps, "title" | "onPress">) {
  return <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8}><Text style={styles.link}>{title}</Text></Pressable>;
}
export function BilingualLabel({ hi, en }: { hi: string; en: string }) {
  const { uiLanguage } = useLanguage();
  return <View><Text style={uiLanguage === "en" ? styles.englishPrimary : styles.hindiLabel}>{uiLanguage === "en" ? en : hi}</Text>{uiLanguage === "hi" && <Text style={styles.englishLabel}>{en}</Text>}</View>;
}
export function Amount({ value, variant = "neutral", size = 18 }: { value: number; variant?: "neutral" | "in" | "out"; size?: number }) {
  return <Text style={[styles.amount, { fontSize: size, color: variant === "in" ? COLORS.successInk : variant === "out" ? COLORS.errorInk : COLORS.inkPrimary }]}>{formatINR(value)}</Text>;
}
export function Chip({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "saffron" | "green" | "red" }) {
  const bg = tone === "saffron" ? COLORS.accentSoft : tone === "green" ? COLORS.successBg : tone === "red" ? COLORS.errorBg : COLORS.canvasAlt;
  const ink = tone === "saffron" ? COLORS.accentInk : tone === "green" ? COLORS.successInk : tone === "red" ? COLORS.errorInk : COLORS.inkSecondary;
  return <View style={[styles.chip, { backgroundColor: bg }]}><Text style={[styles.chipText, { color: ink }]}>{label}</Text></View>;
}
export const Tag = Chip;
export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  return <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}><Text style={styles.avatarText}>{getInitials(name)}</Text></View>;
}
export function Snackbar({ message, onUndo, undoLabel }: { message: string; onUndo?: () => void; undoLabel?: string }) {
  const { t } = useTranslation();
  return <View style={styles.snackbar}><Text style={styles.snackbarText}>{message}</Text>{onUndo && <Pressable onPress={onUndo} accessibilityRole="button"><Text style={styles.snackbarAction}>{undoLabel ?? t.common.undo}</Text></Pressable>}</View>;
}
export function Skeleton({ height = 72 }: { height?: number }) {
  return <View accessibilityLabel="Loading" style={[styles.skeleton, { height }]} />;
}
export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return <View style={styles.state}><Text style={styles.stateTitle}>{title}</Text>{detail && <Text style={styles.stateDetail}>{detail}</Text>}</View>;
}
export function ErrorState({ title, onRetry, detail }: { title: string; onRetry: () => void; detail?: string }) {
  const { t } = useTranslation();
  return <View style={styles.state}><Text style={styles.stateTitle}>{title}</Text>{detail && <Text style={styles.stateDetail}>{detail}</Text>}<SecondaryButton title={t.common.retry} onPress={onRetry} style={styles.retry} /></View>;
}
export function ScreenHeader({ variant, title, subtitle, right, onTitleLongPress }: { variant: "home-greeting" | "tab-title" | "sub-screen-with-back"; title: string; subtitle?: string; right?: React.ReactNode; onTitleLongPress?: () => void }) {
  const router = useRouter();
  const { t } = useTranslation();
  const titleContent = (
    <View style={{ flex: 1 }}>
      <Text style={styles.headerTitle}>{title}</Text>
      {subtitle && <Text style={styles.englishLabel}>{subtitle}</Text>}
    </View>
  );
  return (
    <View style={styles.header}>
      {variant === "sub-screen-with-back" && (
        <Pressable onPress={() => router.canGoBack() ? router.back() : router.replace("/")} accessibilityLabel={t.common.back} style={styles.back}>
          <ArrowLeftIcon color={COLORS.primary} size={22} />
        </Pressable>
      )}
      {onTitleLongPress ? (
        <Pressable style={{ flex: 1 }} onLongPress={onTitleLongPress} delayLongPress={650}>
          {titleContent}
        </Pressable>
      ) : (
        titleContent
      )}
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: COLORS.surfaceCard, borderColor: COLORS.borderDefault, borderWidth: 1, borderRadius: RADII.lg, padding: SPACING.md },
  button: { width: "100%", minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: RADII.md, paddingHorizontal: SPACING.md },
  primary: { backgroundColor: COLORS.primary },
  secondary: { backgroundColor: COLORS.white, borderColor: COLORS.primary, borderWidth: 1.5 },
  disabled: { opacity: 0.5 },
  primaryText: { color: COLORS.white, fontFamily: FONTS.semibold, fontSize: 16 },
  secondaryText: { color: COLORS.primary, fontFamily: FONTS.semibold, fontSize: 16 },
  link: { color: COLORS.primary, fontFamily: FONTS.semibold, fontSize: 16 },
  hindiLabel: { fontFamily: FONTS.hindiSemibold, fontSize: 16, lineHeight: 24, color: COLORS.inkPrimary },
  englishPrimary: { fontFamily: FONTS.semibold, fontSize: 16, lineHeight: 24, color: COLORS.inkPrimary },
  englishLabel: { fontFamily: FONTS.regular, fontSize: 12, lineHeight: 18, color: COLORS.inkSecondary },
  amount: { fontFamily: FONTS.bold, lineHeight: 26 },
  chip: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: RADII.full },
  chipText: { fontFamily: FONTS.semibold, fontSize: 12 },
  avatar: { alignItems: "center", justifyContent: "center", backgroundColor: COLORS.accentSoft },
  avatarText: { color: COLORS.primary, fontFamily: FONTS.bold, fontSize: 16 },
  snackbar: { position: "absolute", bottom: 112, left: SPACING.md, right: SPACING.md, zIndex: 50, backgroundColor: COLORS.inkPrimary, borderRadius: RADII.md, padding: SPACING.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.md },
  snackbarText: { ...TYPOGRAPHY.body, flex: 1, color: COLORS.white },
  snackbarAction: { color: COLORS.white, fontFamily: FONTS.bold, fontSize: 16, textDecorationLine: "underline" },
  skeleton: { borderRadius: RADII.lg, backgroundColor: COLORS.borderSubtle, marginVertical: SPACING.sm },
  state: { alignItems: "center", justifyContent: "center", padding: SPACING.lg, gap: SPACING.sm },
  stateTitle: { ...TYPOGRAPHY.bodyHindi, color: COLORS.inkPrimary, textAlign: "center" },
  stateDetail: { ...TYPOGRAPHY.body, color: COLORS.inkSecondary, textAlign: "center" },
  retry: { marginTop: SPACING.sm },
  header: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: SPACING.sm, paddingHorizontal: SPACING.md, borderBottomColor: COLORS.borderDefault, borderBottomWidth: 1, backgroundColor: COLORS.white },
  headerTitle: { ...TYPOGRAPHY.title, color: COLORS.inkPrimary },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
