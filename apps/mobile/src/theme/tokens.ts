import { Platform } from "react-native";

export const COLORS = {
  canvasPrimary: "#F7F5F0",
  canvasAlt: "#F2F0EA",
  surfaceCard: "#FFFFFF",
  surfaceElevated: "#FAFAF9",

  inkPrimary: "#1C1917",
  inkHover: "#44403C",
  inkSecondary: "#6E6763",
  inkMuted: "#A8A29E",

  borderDefault: "#E7E5E4",
  borderSubtle: "#F5F5F4",
  borderStrong: "#D6D3D1",

  accentPrimary: "#BFDBFE",
  accentAction: "#93C5FD",
  accentInk: "#1E40AF",
  accentFocus: "#60A5FA",
  accentSoft: "#EFF6FF",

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
  sm: 2,
  md: 4,
  lg: 8,
  xl: 12,
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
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
