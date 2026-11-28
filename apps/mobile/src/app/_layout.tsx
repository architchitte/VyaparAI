import React from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  useFonts as useInter,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from "@expo-google-fonts/inter";
import {
  useFonts as usePlayfair,
  PlayfairDisplay_500Medium,
  PlayfairDisplay_500Medium_Italic,
} from "@expo-google-fonts/playfair-display";
import {
  useFonts as useMono,
  JetBrainsMono_500Medium,
} from "@expo-google-fonts/jetbrains-mono";
import {
  useFonts as useDevanagari,
  NotoSansDevanagari_400Regular,
  NotoSansDevanagari_600SemiBold,
  NotoSansDevanagari_700Bold,
} from "@expo-google-fonts/noto-sans-devanagari";
import { AppProvider } from "@/context/AppContext";
import { COLORS } from "@/theme/tokens";

export default function RootLayout() {
  const [interLoaded] = useInter({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
  });
  const [playfairLoaded] = usePlayfair({
    PlayfairDisplay_500Medium,
    PlayfairDisplay_500Medium_Italic,
  });
  const [monoLoaded] = useMono({
    JetBrainsMono_500Medium,
  });
  const [devanagariLoaded] = useDevanagari({
    NotoSansDevanagari_400Regular,
    NotoSansDevanagari_600SemiBold,
    NotoSansDevanagari_700Bold,
  });

  // Render immediately even while fonts finish loading on slow connections so launch is instant
  void (interLoaded && playfairLoaded && monoLoaded && devanagariLoaded);

  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: COLORS.canvasPrimary },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="payment-check" />
          <Stack.Screen name="briefing" />
          <Stack.Screen name="khata/[customerId]" />
          <Stack.Screen name="audit" />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  );
}
