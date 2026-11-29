import React from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Tabs } from "expo-router";
import Svg, { Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HomeIcon, MicIcon } from "@/components/Icons";
import { useVoiceAgent } from "@/voice/VoiceAgentProvider";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII } from "@/theme/tokens";

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

function AppTabBar({ state, emitter, navigateToTab }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const agent = useVoiceAgent();
  const { t, isHindi } = useTranslation();
  const labels: Record<string, string> = { index: t.tabs.home, speak: t.tabs.speak, dashboard: isHindi ? "डैशबोर्ड" : "Dashboard" };
  const listening = agent.status === "listening";

  return (
    <View style={[styles.barOuter, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      <View style={styles.barInner}>
        {state.routes.map((route, index) => {
          const isFocused = state.index === index;
          const color = isFocused ? COLORS.primary : COLORS.inkSecondary;
          const label = labels[route.name] ?? route.name;

          if (route.name === "speak") {
            const home = state.routes.find((r) => r.name === "index");
            return (
              <Pressable
                key={route.key}
                onPress={() => {
                  if (home && state.routes[state.index]?.name !== "index") navigateToTab(home.key);
                  void agent.toggleListening();
                }}
                accessibilityRole="button"
                accessibilityLabel={t.tabs.speakAccessibility}
                style={styles.speakSlot}
              >
                <View style={[styles.speakButton, CARD_SHADOW, listening && styles.speakButtonListening]}>
                  <MicIcon size={28} color={COLORS.white} />
                </View>
                <Text style={[styles.navLabel, { color: COLORS.inkPrimary, fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold }]} numberOfLines={1}>
                  {label}
                </Text>
              </Pressable>
            );
          }

          const onPress = () => {
            const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!isFocused && !event.defaultPrevented) navigateToTab(route.key);
          };
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              style={styles.tabSlot}
            >
              <View style={styles.iconWrap}>
                {route.name === "index" ? <HomeIcon size={22} color={color} /> : <ChartIcon color={color} />}
              </View>
              <Text
                style={[styles.navLabel, { color, fontFamily: isHindi ? (isFocused ? FONTS.hindiSemibold : FONTS.hindiRegular) : isFocused ? FONTS.semibold : FONTS.medium }]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ChartIcon({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round">
      <Path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </Svg>
  );
}

export default function TabsLayout() {
  const { t, isHindi } = useTranslation();
  return (
    <Tabs tabBar={(props) => <AppTabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: t.tabs.home }} />
      <Tabs.Screen name="speak" options={{ title: t.tabs.speak }} />
      <Tabs.Screen name="dashboard" options={{ title: isHindi ? "डैशबोर्ड" : "Dashboard" }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  barOuter: {
    backgroundColor: COLORS.canvasPrimary,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
    paddingTop: 4,
  },
  barInner: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 60,
  },
  tabSlot: {
    flex: 1,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as Record<string, unknown>) : null),
  },
  speakSlot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: 2,
    gap: 2,
    marginTop: Platform.OS === "web" ? -28 : -30,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as Record<string, unknown>) : null),
  },
  speakButton: {
    width: 64,
    height: 64,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
    borderWidth: 4,
    borderColor: COLORS.canvasPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  speakButtonListening: {
    backgroundColor: COLORS.warning,
  },
  speakLabel: {
    color: COLORS.inkPrimary,
    fontFamily: FONTS.semibold,
  },
  iconWrap: {
    height: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  suggestionIconRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  badge: {
    marginLeft: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.accentPrimary,
  },
  badgeText: {
    fontFamily: FONTS.mono,
    fontSize: 10,
    lineHeight: 13,
    color: COLORS.accentInk,
  },
  navLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.3,
  },
});
