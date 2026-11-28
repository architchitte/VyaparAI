import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "@/i18n";
import { BilingualLabel, Card, EmptyState, ScreenHeader } from "./FoundationUI";
import { COLORS, SPACING } from "@/theme/tokens";

export function PlaceholderScreen({ titleHi, titleEn, noteHi, noteEn }: { titleHi: string; titleEn: string; noteHi?: string; noteEn?: string }) {
  const insets = useSafeAreaInsets();
  const { isHindi } = useTranslation();
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScreenHeader
        variant="sub-screen-with-back"
        title={isHindi ? titleHi : titleEn}
        subtitle={isHindi ? titleEn : undefined}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Card>
          <BilingualLabel hi={titleHi} en={titleEn} />
          <EmptyState
            title={isHindi ? (noteHi ?? "यह स्क्रीन तैयार हो रही है") : (noteEn ?? "Coming soon")}
            detail={isHindi ? (noteEn ?? "This screen is coming soon") : undefined}
          />
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: COLORS.canvasPrimary }, content: { padding: SPACING.md } });
