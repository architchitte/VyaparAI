import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type TextInputProps,
} from "react-native";
import { Snackbar } from "@/components/FoundationUI";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";

/** Hindi-primary text with the English label in brackets, for inline UI strings. */
export function useBi() {
  const { isHindi } = useTranslation();
  return (hi: string, en: string) => (isHindi ? hi : en);
}

export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10}><Text style={styles.close}>✕</Text></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Field({ label, error, ...input }: TextInputProps & { label: string; error?: string | null }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={COLORS.inkMuted} {...input} style={[styles.input, !!error && styles.inputError]} />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: 4 }}>
      {!!label && <Text style={styles.label}>{label}</Text>}
      <View style={styles.segRow}>
        {options.map((o) => (
          <Pressable key={o.value} onPress={() => onChange(o.value)} style={[styles.seg, value === o.value && styles.segActive]}>
            <Text style={[styles.segText, value === o.value && { color: COLORS.white }]}>{o.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && { color: COLORS.white }]}>{label}</Text>
    </Pressable>
  );
}

export function confirmDelete(title: string, message: string, confirmLabel: string, cancelLabel: string, onConfirm: () => void) {
  if (Platform.OS === "web") {
    if (globalThis.confirm?.(`${title}\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: cancelLabel, style: "cancel" },
    { text: confirmLabel, style: "destructive", onPress: onConfirm },
  ]);
}

export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = useCallback((m: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMsg(m);
    timer.current = setTimeout(() => setMsg(null), 2500);
  }, []);
  const node = msg ? <Snackbar message={msg} /> : null;
  return [node, show] as const;
}

/** +91 mobile: accepts 10 digits (6-9 first) with optional +91 / 91 / 0 prefix. Returns "+91XXXXXXXXXX" or null. */
export function normalizeIndianPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(28, 25, 23, 0.45)" },
  sheet: { maxHeight: "88%", backgroundColor: COLORS.white, borderTopLeftRadius: RADII.lg, borderTopRightRadius: RADII.lg, padding: SPACING.md, gap: 12 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { fontFamily: FONTS.hindiBold, fontSize: 18, color: COLORS.inkPrimary },
  close: { fontSize: 18, color: COLORS.inkSecondary, paddingHorizontal: 6 },
  label: { fontFamily: FONTS.medium, fontSize: 12, letterSpacing: 0.4, color: COLORS.inkSecondary },
  input: { minHeight: 46, borderRadius: RADII.md, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.white, paddingHorizontal: 12, fontFamily: FONTS.regular, fontSize: 16, color: COLORS.inkPrimary },
  inputError: { borderColor: COLORS.warning },
  error: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.errorInk },
  segRow: { flexDirection: "row", gap: 6 },
  seg: { flex: 1, minHeight: 40, borderRadius: RADII.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.canvasAlt, borderWidth: 1, borderColor: COLORS.borderDefault },
  segActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  segText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkSecondary },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: RADII.full, backgroundColor: COLORS.canvasAlt, borderWidth: 1, borderColor: COLORS.borderDefault },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkPrimary, textTransform: "capitalize" },
});
