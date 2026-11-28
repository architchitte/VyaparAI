import React from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Tabs, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BookIcon, BoxIcon, BulbIcon, HomeIcon, MicIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII } from "@/theme/tokens";

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

function EditorialTabBar({ state, emitter, navigateToTab }: TabBarProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { pendingSuggestions } = useApp();
  const { t, isHindi } = useTranslation();

  const tabLabels: Record<string, string> = {
    index: t.tabs.home,
    khata: t.tabs.khata,
    speak: t.tabs.speak,
    suggestions: t.tabs.suggestions,
    stock: t.tabs.stock,
  };

  return (
    <View
      style={[
        styles.barOuter,
        { paddingBottom: Math.max(insets.bottom, 6) },
      ]}
    >
      <View style={styles.barInner}>
        {state.routes.map((route, index) => {
          const isFocused = state.index === index;
          const label = tabLabels[route.name] ?? route.name;
          const color = isFocused ? COLORS.inkPrimary : COLORS.inkSecondary;

          const onPress = () => {
            const event = emitter.emit({
              type: "tabPress",
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          if (route.name === "speak") {
            return (
              <Pressable
                key={route.key}
                onPress={() => router.push("/voice")}
                accessibilityRole="button"
                accessibilityLabel={t.tabs.speakAccessibility}
                style={styles.speakSlot}
              >
                <View style={[styles.speakButton, CARD_SHADOW, isFocused && styles.speakButtonActive]}>
                  <MicIcon size={20} color={COLORS.white} />
                </View>
                <Text
                  style={[
                    styles.navLabel,
                    styles.speakLabel,
                    { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                  ]}
                  numberOfLines={1}
                >
                  {label}
                </Text>
              </Pressable>
            );
          }

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              style={styles.tabSlot}
            >
              <View style={styles.iconWrap}>
                {route.name === "index" && <HomeIcon size={20} color={color} />}
                {route.name === "khata" && <BookIcon size={20} color={color} />}
                {route.name === "suggestions" && (
                  <View style={styles.suggestionIconRow}>
                    <BulbIcon size={20} color={color} />
                    {pendingSuggestions > 0 && (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{pendingSuggestions}</Text>
                      </View>
                    )}
                  </View>
                )}
                {route.name === "stock" && <BoxIcon size={20} color={color} />}
              </View>
              <Text
                style={[
                  styles.navLabel,
                  {
                    color,
                    fontFamily: isHindi
                      ? isFocused
                        ? FONTS.hindiSemibold
                        : FONTS.hindiRegular
                      : isFocused
                        ? FONTS.semibold
                        : FONTS.medium,
                  },
                ]}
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

export default function TabsLayout() {
  const { t } = useTranslation();

  return (
    <Tabs
      tabBar={(props) => <EditorialTabBar {...props} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: t.tabs.home }} />
      <Tabs.Screen name="khata" options={{ title: t.tabs.khata }} />
      <Tabs.Screen name="speak" options={{ title: t.tabs.speak }} />
      <Tabs.Screen name="suggestions" options={{ title: t.tabs.suggestions }} />
      <Tabs.Screen name="stock" options={{ title: t.tabs.stock }} />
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
  },
  speakSlot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: 2,
    gap: 2,
    marginTop: Platform.OS === "web" ? -18 : -20,
  },
  speakButton: {
    width: 48,
    height: 48,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
    borderWidth: 2,
    borderColor: COLORS.canvasPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  speakButtonActive: {
    borderColor: COLORS.primary,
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
