import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { ArrowLeftIcon } from "./Icons";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";

export function EditorialCard({
  children,
  style,
  borderColor = COLORS.borderDefault,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  borderColor?: string;
}) {
  return (
    <View style={[styles.card, { borderColor }, CARD_SHADOW, style]}>
      {children}
    </View>
  );
}

export function SectionTitle({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  const { isHindi } = useTranslation();
  return (
    <View style={styles.sectionHeaderRow}>
      <View style={{ flex: 1 }}>
        <Text
          style={[
            styles.sectionTitle,
            { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
          ]}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text
            style={[
              styles.subtitleLabel,
              { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.medium },
            ]}
          >
            {subtitle}
          </Text>
        )}
      </View>
      {right}
    </View>
  );
}

export function TabHeader({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
}) {
  const { isHindi } = useTranslation();
  return (
    <View style={styles.headerBar}>
      <View style={{ flex: 1 }}>
        <Text
          style={[
            styles.headerTitle,
            { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
          ]}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text
            style={[
              styles.subtitleLabel,
              { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.medium },
            ]}
          >
            {subtitle}
          </Text>
        )}
      </View>
      {right}
    </View>
  );
}

export function SubScreenHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  right?: React.ReactNode;
}) {
  const { t, isHindi } = useTranslation();
  return (
    <View style={styles.headerBar}>
      <Pressable
        onPress={onBack}
        accessibilityLabel={t.common.back}
        style={({ pressed }) => [styles.iconBtn, pressed && styles.pressedSurface]}
      >
        <ArrowLeftIcon size={20} color={COLORS.inkSecondary} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text
          style={[
            styles.subTitle,
            { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
          ]}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text
            style={[
              styles.subtitleLabel,
              { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.medium },
            ]}
          >
            {subtitle}
          </Text>
        )}
      </View>
      {right}
    </View>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost";

export function EditorialButton({
  title,
  onPress,
  variant = "primary",
  disabled,
  loading,
  style,
  icon,
}: {
  title: string;
  onPress?: PressableProps["onPress"];
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  icon?: React.ReactNode;
}) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.btnBase,
        variant === "primary" && styles.btnPrimary,
        variant === "secondary" && styles.btnSecondary,
        variant === "ghost" && styles.btnGhost,
        isDisabled && styles.btnDisabled,
        pressed && !isDisabled && (variant === "primary" ? styles.btnPrimaryPressed : styles.pressedSurface),
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={variant === "primary" ? COLORS.white : COLORS.inkPrimary} />
      ) : (
        <View style={styles.btnInner}>
          {icon}
          <Text
            style={[
              styles.btnText,
              variant === "primary" && { color: COLORS.white },
              variant === "secondary" && { color: COLORS.inkPrimary },
              variant === "ghost" && { color: COLORS.inkSecondary },
              isDisabled && { color: COLORS.inkMuted },
            ]}
          >
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

type BadgeTone = "neutral" | "accent" | "success" | "warning" | "error";

export function EditorialBadge({
  label,
  tone = "neutral",
  icon,
}: {
  label: string;
  tone?: BadgeTone;
  icon?: React.ReactNode;
}) {
  const palette = {
    neutral: { bg: COLORS.canvasAlt, border: COLORS.borderDefault, ink: COLORS.inkSecondary },
    accent: { bg: COLORS.accentSoft, border: COLORS.accentPrimary, ink: COLORS.accentInk },
    success: { bg: COLORS.successBg, border: COLORS.successBorder, ink: COLORS.successInk },
    warning: { bg: COLORS.warningBg, border: COLORS.warningBorder, ink: COLORS.warningInk },
    error: { bg: COLORS.errorBg, border: COLORS.errorBorder, ink: COLORS.errorInk },
  }[tone];

  return (
    <View style={[styles.badge, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      {icon}
      <Text style={[styles.badgeText, { color: palette.ink }]}>{label}</Text>
    </View>
  );
}

export function UndoSnackbar({
  message,
  actionLabel,
  onAction,
  busy,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const resolvedActionLabel = actionLabel ?? t.common.undo;
  return (
    <View style={styles.snackbar}>
      <Text style={styles.snackbarText} numberOfLines={2}>
        {message}
      </Text>
      {onAction && (
        <Pressable onPress={onAction} disabled={busy} style={styles.snackbarAction}>
          <Text style={styles.snackbarActionText}>{busy ? "..." : resolvedActionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.errorBanner}>
      <Text style={styles.errorBannerText}>{message}</Text>
      {onRetry && (
        <Pressable onPress={onRetry} style={styles.retryBtn}>
          <Text style={styles.retryBtnText}>{t.common.retry}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surfaceCard,
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 20,
  },
  headerBar: {
    backgroundColor: COLORS.canvasPrimary,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderDefault,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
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
  },
  pressedSurface: {
    backgroundColor: COLORS.canvasAlt,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 8,
  },
  headerTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 20,
    lineHeight: 28,
    color: COLORS.inkPrimary,
  },
  subTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 18,
    lineHeight: 24,
    color: COLORS.inkPrimary,
  },
  sectionTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 18,
    lineHeight: 24,
    color: COLORS.inkPrimary,
  },
  subtitleLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.9,
    textTransform: "uppercase",
    color: COLORS.inkSecondary,
  },
  btnBase: {
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPrimary: {
    backgroundColor: COLORS.inkPrimary,
  },
  btnPrimaryPressed: {
    backgroundColor: COLORS.inkHover,
  },
  btnSecondary: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  btnGhost: {
    backgroundColor: "transparent",
  },
  btnDisabled: {
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  btnInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btnText: {
    fontFamily: FONTS.medium,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.2,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.sm,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  badgeText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    lineHeight: 16,
  },
  snackbar: {
    borderRadius: RADII.sm,
    backgroundColor: COLORS.inkPrimary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  snackbarText: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.white,
  },
  snackbarAction: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  snackbarActionText: {
    fontFamily: FONTS.medium,
    fontSize: 14,
    color: COLORS.accentPrimary,
    textDecorationLine: "underline",
  },
  errorBanner: {
    borderRadius: RADII.lg,
    backgroundColor: COLORS.errorBg,
    borderWidth: 1,
    borderColor: COLORS.errorBorder,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  errorBannerText: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.errorInk,
  },
  retryBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.errorBorder,
    backgroundColor: COLORS.white,
    justifyContent: "center",
  },
  retryBtnText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.errorInk,
  },
});
