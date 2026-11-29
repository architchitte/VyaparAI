import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInUp } from "react-native-reanimated";
import { useRouter } from "expo-router";
import { api } from "@/api/client";
import { EditorialCard } from "@/components/EditorialUI";
import { VolumeIcon } from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII } from "@/theme/tokens";
import { hapticLight } from "@/utils/haptics";
import { playVoiceReply } from "@/utils/audio";

/** Highlighted 7 PM summary card at the top of the Home feed (socket summary:ready / evening open). */
export function EveningSummaryCard({ text }: { text: string }) {
  const router = useRouter();
  const { t, isHindi } = useTranslation();
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const [note, setNote] = useState<string | null>(null);

  const play = async () => {
    hapticLight();
    setNote(null);
    setState("loading");
    let audio: { audioBase64: string | null; mimeType: string | null } = { audioBase64: null, mimeType: null };
    try {
      audio = await api.briefingAudio();
    } catch {
      setNote(t.summary.loadError);
    }
    await playVoiceReply({
      audioBase64: audio.audioBase64,
      mimeType: audio.mimeType,
      fallbackText: text,
      language: "hi",
      onStatus: (playing) => setState(playing ? "playing" : "idle"),
    });
  };

  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={COLORS.saffron} style={styles.card}>
        <View style={styles.header}>
          <Text style={styles.label}>🌙 {t.summary.cardTitle}</Text>
          <Pressable onPress={() => router.push("/briefing")} hitSlop={8}>
            <Text style={styles.link}>{t.summary.open}</Text>
          </Pressable>
        </View>
        <Text style={[styles.body, { fontFamily: isHindi ? FONTS.hindiRegular : FONTS.regular }]}>{text}</Text>
        <Pressable
          onPress={() => void play()}
          disabled={state !== "idle"}
          accessibilityRole="button"
          accessibilityLabel={t.summary.play}
          style={({ pressed }) => [styles.playBtn, pressed && { opacity: 0.8 }]}
        >
          {state === "loading" ? (
            <ActivityIndicator color={COLORS.white} />
          ) : (
            <VolumeIcon size={20} color={COLORS.white} />
          )}
          <Text style={styles.playText}>{state === "playing" ? t.summary.playing : t.summary.play}</Text>
        </Pressable>
        {note && <Text style={styles.note}>{note}</Text>}
      </EditorialCard>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, backgroundColor: COLORS.accentSoft },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  label: { fontFamily: FONTS.semibold, fontSize: 12, letterSpacing: 0.8, color: COLORS.accentInk },
  link: { fontFamily: FONTS.semibold, fontSize: 13, color: COLORS.primary, textDecorationLine: "underline" },
  body: { fontSize: 16, lineHeight: 24, color: COLORS.inkPrimary },
  playBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
    minHeight: 48, borderRadius: RADII.full, backgroundColor: COLORS.primary,
  },
  playText: { fontFamily: FONTS.hindiSemibold, fontSize: 16, color: COLORS.white },
  note: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkSecondary },
});
