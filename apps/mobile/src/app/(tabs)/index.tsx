import React, { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppTopBar } from "@/components/AppTopBar";
import { ErrorBanner } from "@/components/EditorialUI";
import { Snackbar } from "@/components/FoundationUI";
import { KeyboardIcon } from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { AgentOrb } from "@/voice/AgentOrb";
import {
  ActionFeedCard,
  CashSaleCard,
  LivePaymentCard,
  PaymentCheckCard,
  ReplyCard,
  SummaryCard,
  UserBubble,
} from "@/voice/FeedCards";
import { EveningSummaryCard } from "@/voice/EveningSummaryCard";
import { KhataDraftCard } from "@/voice/KhataDraftCard";
import { ReminderDraftCard } from "@/voice/ReminderDraftCard";
import { useVoiceAgent, type FeedItem } from "@/voice/VoiceAgentProvider";

const CHIPS = ["Aaj ki bikri", "₹500 aaya kya?", "Stock update", "Udhaar likho"];

export default function HomeScreen() {
  useKeepAwake();
  const insets = useSafeAreaInsets();
  const { t, isHindi } = useTranslation();
  const agent = useVoiceAgent();
  const [typed, setTyped] = useState("");

  const statusLabel = {
    idle: isHindi ? "बोलने के लिए माइक दबाएँ" : "Tap the mic to speak",
    listening: isHindi ? "सुन रहा हूँ…" : "Listening…",
    thinking: isHindi ? "सोच रहा हूँ…" : "Thinking…",
    speaking: isHindi ? "बोल रहा हूँ…" : "Speaking…",
  }[agent.status];

  const renderItem = ({ item }: { item: FeedItem }) => {
    const remove = () => agent.removeItem(item.id);
    switch (item.type) {
      case "user": return <UserBubble text={item.text} />;
      case "action":
        return (
          <ActionFeedCard
            action={item.action}
            res={item.res}
            state={item.state}
            confirmedReplyText={item.confirmedReplyText}
          />
        );
      case "live_payment": return <LivePaymentCard payment={item.payment} />;
      case "khata_draft": return <KhataDraftCard res={item.res} onCancel={remove} />;
      case "cash_sale": return <CashSaleCard res={item.res} onCancel={remove} />;
      case "reminder_draft": return <ReminderDraftCard res={item.res} onCancel={remove} />;
      case "payment_check": return <PaymentCheckCard res={item.res} />;
      case "summary": return <SummaryCard res={item.res} />;
      case "evening_summary": return <EveningSummaryCard text={item.text} />;
      case "reply": return <ReplyCard res={item.res} />;
      default: return null;
    }
  };

  const submit = () => {
    void agent.sendText(typed);
    setTyped("");
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <AppTopBar />

      {agent.summaryBanner && (
        <Pressable onPress={agent.dismissSummaryBanner} style={styles.banner} accessibilityRole="button">
          <Text style={styles.bannerText}>🌙 {t.summary.banner}</Text>
          <Text style={styles.bannerSub}>{t.summary.bannerSub}  ✕</Text>
        </Pressable>
      )}

      <View style={[styles.orbArea, agent.feed.length > 0 && styles.orbAreaCompact]}>
        <Pressable onPress={() => void agent.toggleListening()} accessibilityRole="button" accessibilityLabel={statusLabel}>
          <AgentOrb status={agent.status} level={agent.level} />
        </Pressable>
        <Text style={[styles.status, { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold }]}>{statusLabel}</Text>
        {agent.status === "listening" && (
          <Text style={styles.sub}>{Math.round(agent.durationMs / 1000)}s · {isHindi ? "रोकने के लिए फिर दबाएँ" : "tap again to stop"}</Text>
        )}
        <Pressable
          onPress={() => agent.setKeyboardOpen(!agent.keyboardOpen)}
          accessibilityLabel="Type instead"
          style={[styles.kbBtn, agent.keyboardOpen && styles.kbBtnActive]}
        >
          <KeyboardIcon size={20} color={agent.keyboardOpen ? COLORS.white : COLORS.primary} />
        </Pressable>
      </View>

      {agent.keyboardOpen && (
        <View style={styles.typeRow}>
          <TextInput
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={submit}
            placeholder={isHindi ? "लिखिए… जैसे: Suresh ka 200 udhaar" : "Type… e.g. Suresh ka 200 udhaar"}
            placeholderTextColor={COLORS.inkMuted}
            style={styles.input}
            returnKeyType="send"
            autoFocus
          />
          <Pressable onPress={submit} style={styles.sendBtn} disabled={!typed.trim()}>
            <Text style={styles.sendText}>{isHindi ? "भेजें" : "Send"}</Text>
          </Pressable>
        </View>
      )}

      <FlatList
        horizontal
        data={CHIPS}
        keyExtractor={(c) => c}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={styles.chipsList}
        renderItem={({ item }) => (
          <Pressable onPress={() => void agent.sendText(item)} style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}>
            <Text style={styles.chipText}>{item}</Text>
          </Pressable>
        )}
      />

      {agent.error && <View style={{ paddingHorizontal: SPACING.md }}><ErrorBanner message={agent.error} /></View>}

      <FlatList
        data={agent.feed}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        contentContainerStyle={styles.feed}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.empty}>
            {isHindi ? "बोलिए: “Suresh ka 200 udhaar likh do” या “500 aaya kya?”" : "Try: “Suresh ka 200 udhaar likh do” or “500 aaya kya?”"}
          </Text>
        }
      />

      {agent.snackbar && (
        <Snackbar
          message={agent.snackbar.message}
          onUndo={agent.snackbar.onUndo ? () => { const u = agent.snackbar?.onUndo; agent.showSnackbar(null); u?.(); } : undefined}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvasPrimary },
  banner: { marginHorizontal: SPACING.md, marginTop: 4, paddingVertical: 10, paddingHorizontal: 14, borderRadius: RADII.md, backgroundColor: COLORS.saffron, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  bannerText: { fontFamily: FONTS.hindiSemibold, fontSize: 15, color: COLORS.inkPrimary, flexShrink: 1 },
  bannerSub: { fontFamily: FONTS.regular, fontSize: 11, color: COLORS.inkPrimary },
  orbArea: { minHeight: 220, paddingVertical: 10, alignItems: "center", justifyContent: "center", gap: 6 },
  orbAreaCompact: { minHeight: 185, paddingVertical: 6 },
  status: { fontSize: 16, color: COLORS.inkPrimary },
  sub: { fontFamily: FONTS.regular, fontSize: 13, color: COLORS.inkSecondary },
  kbBtn: { position: "absolute", right: SPACING.md, bottom: 8, width: 44, height: 44, borderRadius: RADII.full, borderWidth: 1.5, borderColor: COLORS.primary, backgroundColor: COLORS.white, alignItems: "center", justifyContent: "center" },
  kbBtnActive: { backgroundColor: COLORS.primary },
  typeRow: { flexDirection: "row", gap: 8, paddingHorizontal: SPACING.md, paddingBottom: 8 },
  input: { flex: 1, minHeight: 46, borderRadius: RADII.md, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.white, paddingHorizontal: 12, fontFamily: FONTS.regular, fontSize: 16, color: COLORS.inkPrimary },
  sendBtn: { paddingHorizontal: 16, borderRadius: RADII.md, backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  sendText: { fontFamily: FONTS.hindiSemibold, fontSize: 15, color: COLORS.white },
  chipsList: { minHeight: 48, maxHeight: 48, flexGrow: 0, flexShrink: 0 },
  chips: { gap: 8, paddingHorizontal: SPACING.md, paddingVertical: 6, alignItems: "center" },
  chip: { minHeight: 34, paddingHorizontal: 14, paddingVertical: 6, borderRadius: RADII.full, backgroundColor: COLORS.canvasAlt, borderWidth: 1, borderColor: COLORS.borderDefault, justifyContent: "center", alignItems: "center" },
  chipText: { fontFamily: FONTS.medium, fontSize: 13, lineHeight: 18, color: COLORS.inkPrimary },
  feed: { padding: SPACING.md, paddingTop: 6, paddingBottom: 180, gap: 12 },
  empty: { fontFamily: FONTS.regular, fontSize: 14, color: COLORS.inkSecondary, textAlign: "center", marginTop: 24 },
});
