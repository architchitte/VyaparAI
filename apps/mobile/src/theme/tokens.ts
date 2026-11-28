import { Platform } from "react-native";

export const COLORS = {
  primary: "#0F766E",
  saffron: "#F59E0B",
  moneyIn: "#15803D",
  warning: "#B91C1C",
  canvasPrimary: "#FFFFFF",
  canvasAlt: "#F8FAF9",
  surfaceCard: "#FFFFFF",
  surfaceElevated: "#FAFAF9",

  inkPrimary: "#1F2937",
  inkHover: "#374151",
  inkSecondary: "#4B5563",
  inkMuted: "#9CA3AF",

  borderDefault: "#E5E7EB",
  borderSubtle: "#F3F4F6",
  borderStrong: "#D1D5DB",

  accentPrimary: "#F59E0B",
  accentAction: "#0F766E",
  accentInk: "#92400E",
  accentFocus: "#0D9488",
  accentSoft: "#FFFBEB",

  successInk: "#166534",
  successBg: "#F0FDF4",
  successBorder: "#BBF7D0",

  errorInk: "#991B1B",
  errorBg: "#FEF2F2",
  errorBorder: "#FECACA",

  warningInk: "#92400E",
  warningBg: "#FFFBEB",
  warningBorder: "#FDE68A",

  white: "#FFFFFF",
} as const;

export const RADII = {
  sm: 6,
  md: 10,
  lg: 16,
  xl: 20,
  full: 9999,
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 40,
} as const;

export const TYPOGRAPHY = {
  body: { fontFamily: "Inter_400Regular", fontSize: 16, lineHeight: 24 },
  bodyHindi: { fontFamily: "NotoSansDevanagari_400Regular", fontSize: 16, lineHeight: 26 },
  caption: { fontFamily: "Inter_500Medium", fontSize: 12, lineHeight: 18 },
  title: { fontFamily: "NotoSansDevanagari_700Bold", fontSize: 22, lineHeight: 30 },
} as const;

export const FONTS = {
  display: "Inter_800ExtraBold",
  bold: "Inter_700Bold",
  semibold: "Inter_600SemiBold",
  medium: "Inter_500Medium",
  regular: "Inter_400Regular",
  serifItalic: "PlayfairDisplay_500Medium_Italic",
  serif: "PlayfairDisplay_500Medium",
  mono: "JetBrainsMono_500Medium",
  hindiBold: "NotoSansDevanagari_700Bold",
  hindiSemibold: "NotoSansDevanagari_600SemiBold",
  hindiRegular: "NotoSansDevanagari_400Regular",
} as const;

export const CARD_SHADOW = Platform.select({
  ios: {
    shadowColor: "#1C1917",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  android: {
    elevation: 1,
  },
  default: {
    shadowColor: "#1C1917",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
});
