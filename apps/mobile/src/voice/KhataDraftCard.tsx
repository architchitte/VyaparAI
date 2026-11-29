import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api } from "@/api/client";
import { useAddKhataEntry, useUndoKhataEntry } from "@/api/hooks";
import type { CustomerCandidate, KhataDraftResult, VoiceCommandResponse } from "@/api/types";
import { EditorialCard } from "@/components/EditorialUI";
import { Amount, Avatar, Chip, PrimaryButton, SecondaryButton, TextLink } from "@/components/FoundationUI";
import { VolumeIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";
import { useDraftVoiceReply, useVoiceAgent } from "./VoiceAgentProvider";

type Phase = "draft" | "saved" | "undone" | "cancelled";

export function KhataDraftCard({ res, onCancel }: { res: VoiceCommandResponse; onCancel: () => void }) {
  const draft = res.result as KhataDraftResult;
  const { t, isHindi } = useTranslation();
  const { bumpDataVersion } = useApp();
  const { replay, showSnackbar } = useVoiceAgent();
  const addKhata = useAddKhataEntry();
  const undoKhata = useUndoKhataEntry();

  const [customer, setCustomer] = useState<CustomerCandidate>(draft.customer);
  const [amount, setAmount] = useState(draft.amount);
  const [type, setType] = useState<"credit" | "payment">(draft.entryType);
  const [note, setNote] = useState(draft.save.body.note);
  const [phase, setPhase] = useState<Phase>("draft");
  const [err, setErr] = useState<string | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<CustomerCandidate[]>(draft.candidates);

  const [editOpen, setEditOpen] = useState(false);
  const [editAmt, setEditAmt] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editType, setEditType] = useState<"credit" | "payment">("credit");

  useEffect(() => {
    if (!pickerOpen) return;
    const q = search.trim();
    let active = true;
    const timer = setTimeout(() => {
      if (!q) return setResults(draft.candidates);
      api.searchCustomers(q).then((r) => active && setResults(r.candidates)).catch(() => active && setResults([]));
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pickerOpen, search, draft.candidates]);

  const preview = customer.balance + (type === "credit" ? amount : -amount);
  const exceeds = type === "payment" && preview < 0;

  const save = async () => {
    setErr(null);
    try {
      const saved = await addKhata.mutateAsync({
        customerId: customer.customerId, type, amount,
        note: note || res.transcript || t.speak.voiceNoteFallback, source: "voice",
      });
      hapticSuccess();
      setPhase("saved");
      bumpDataVersion();
      showSnackbar({
        message: t.speak.savedSnackbar(formatINR(amount), saved.customerName),
        onUndo: () => {
          undoKhata
            .mutateAsync(saved.entry.id)
            .then(() => {
              setPhase("undone");
              bumpDataVersion();
              showSnackbar({ message: t.speak.undoneSnackbar }, 3000);
            })
            .catch((e) => showSnackbar({ message: e instanceof Error ? e.message : t.common.undoFailed }, 4000));
        },
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.speak.saveEntryError);
    }
  };

  const cancelDraft = () => { setPhase("cancelled"); onCancel(); };
  // "Haan, save karo" / "nahi" by voice; not while saving, editing or picking a customer
  useDraftVoiceReply(phase === "draft" && !exceeds && !addKhata.isPending && !editOpen && !pickerOpen, save, cancelDraft);

  const title = { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold };

  return (
    <EditorialCard borderColor={COLORS.inkPrimary} style={{ gap: 12 }}>
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, title]}>{t.speak.confirmCardTitle}</Text>
          <Text style={styles.label}>{t.speak.confirmCardSub}</Text>
        </View>
        <Pressable onPress={() => replay(res)} accessibilityLabel={t.speak.replayAccessibility} style={styles.iconBtn}>
          <VolumeIcon size={18} color={COLORS.primary} />
        </Pressable>
      </View>

      <View style={styles.row}>
        <View style={styles.identity}>
          <Avatar name={customer.name} size={40} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{customer.name}</Text>
            {phase === "draft" && (
              <Pressable onPress={() => { setSearch(""); setPickerOpen(true); }}>
                <Text style={styles.link}>{t.speak.notThisCustomer(customer.name.split(" ")[0])}</Text>
              </Pressable>
            )}
          </View>
        </View>
        <Chip tone={type === "credit" ? "saffron" : "green"} label={type === "credit" ? t.speak.creditChip : t.speak.paidChip} />
      </View>

      <View style={styles.amountBox}>
        <View>
          <Text style={styles.label}>{t.common.amount}</Text>
          <Amount value={amount} size={28} />
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.label}>{t.speak.newBalance}</Text>
          <Text style={styles.bal}>{t.speak.totalDueInline(formatINR(preview))}</Text>
        </View>
      </View>

      {exceeds && <Text style={styles.warn}>{res.replyText}</Text>}
      {err && <Text style={styles.warn}>{err}</Text>}

      {phase === "draft" ? (
        <>
          <View style={styles.btnRow}>
            <SecondaryButton
              title={t.speak.editBtn}
              onPress={() => { setEditAmt(String(amount)); setEditNote(note); setEditType(type); setEditOpen(true); }}
              style={{ flex: 1, width: "auto" }}
            />
            <PrimaryButton title={t.speak.confirmSaveBtn} loading={addKhata.isPending} disabled={exceeds}
              onPress={() => void save()} style={{ flex: 1.4, width: "auto" }} />
          </View>
          <View style={styles.center}>
            <TextLink title={t.speak.wrongCancel} onPress={cancelDraft} />
          </View>
        </>
      ) : (
        <Chip tone={phase === "saved" ? "green" : "neutral"}
          label={phase === "saved" ? (isHindi ? "सेव हो गया ✓" : "Saved ✓") : isHindi ? "वापस लिया" : "Undone"} />
      )}

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <View style={styles.backdrop}>
          <EditorialCard style={styles.sheet} borderColor={COLORS.inkPrimary}>
            <View style={styles.header}>
              <Text style={[styles.title, title]}>{t.speak.changeCustomerTitle}</Text>
              <Pressable onPress={() => setPickerOpen(false)} hitSlop={8}><Text style={styles.close}>✕</Text></Pressable>
            </View>
            <TextInput value={search} onChangeText={setSearch} placeholder={t.speak.searchCustomerPlaceholder}
              placeholderTextColor={COLORS.inkMuted} style={styles.input} autoFocus />
            <ScrollView style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled">
              {results.length ? results.map((c) => (
                <Pressable key={c.customerId} onPress={() => { setCustomer(c); setPickerOpen(false); }} style={styles.candidate}>
                  <View style={styles.identity}><Avatar name={c.name} size={32} /><Text style={styles.candName}>{c.name}</Text></View>
                  <Text style={styles.candBal}>{formatINR(c.balance)}</Text>
                </Pressable>
              )) : <Text style={styles.hint}>{t.speak.noCustomersFound}</Text>}
            </ScrollView>
          </EditorialCard>
        </View>
      </Modal>

      <Modal visible={editOpen} transparent animationType="slide" onRequestClose={() => setEditOpen(false)}>
        <View style={styles.backdrop}>
          <EditorialCard style={styles.sheet} borderColor={COLORS.inkPrimary}>
            <Text style={[styles.title, title]}>{t.speak.editModalTitle}</Text>
            <View style={styles.btnRow}>
              {(["credit", "payment"] as const).map((v) => (
                <Pressable key={v} onPress={() => setEditType(v)} style={[styles.seg, editType === v && styles.segActive]}>
                  <Text style={[styles.segText, editType === v && { color: COLORS.white }]}>
                    {v === "credit" ? t.speak.creditChip : t.speak.paidChip}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput value={editAmt} onChangeText={setEditAmt} keyboardType="numeric" placeholder={t.common.amountInRupees} style={styles.input} />
            <TextInput value={editNote} onChangeText={setEditNote} placeholder={t.speak.notePlaceholder} style={styles.input} />
            <View style={styles.btnRow}>
              <SecondaryButton title={t.common.cancel} onPress={() => setEditOpen(false)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={t.common.apply}
                onPress={() => {
                  const n = Number(editAmt);
                  if (!Number.isFinite(n) || n <= 0) return;
                  setAmount(n); setType(editType); setNote(editNote.trim()); setEditOpen(false);
                }}
                style={{ flex: 1, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>
    </EditorialCard>
  );
}

export const cardStyles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { fontSize: 17, color: COLORS.inkPrimary },
  label: { fontFamily: FONTS.medium, fontSize: 11, letterSpacing: 0.9, textTransform: "uppercase", color: COLORS.inkSecondary },
  iconBtn: { width: 40, height: 40, borderRadius: RADII.md, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.borderDefault, alignItems: "center", justifyContent: "center" },
  amountBox: { borderRadius: RADII.lg, backgroundColor: COLORS.canvasAlt, borderWidth: 1, borderColor: COLORS.borderDefault, padding: SPACING.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  btnRow: { flexDirection: "row", gap: 10 },
  warn: { fontFamily: FONTS.medium, fontSize: 14, color: COLORS.warningInk, backgroundColor: COLORS.warningBg, borderRadius: RADII.md, padding: 10 },
});

const styles = StyleSheet.create({
  ...cardStyles,
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  identity: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  name: { fontFamily: FONTS.bold, fontSize: 17, color: COLORS.inkPrimary },
  link: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.primary, textDecorationLine: "underline" },
  bal: { fontFamily: FONTS.bold, fontSize: 16, color: COLORS.inkPrimary },
  center: { minHeight: 36, alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(28, 25, 23, 0.45)", justifyContent: "flex-end" },
  sheet: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, gap: 12, paddingBottom: 28 },
  close: { fontSize: 18, color: COLORS.inkSecondary, paddingHorizontal: 6 },
  input: { minHeight: 46, borderRadius: RADII.md, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.white, paddingHorizontal: 12, fontFamily: FONTS.regular, fontSize: 16, color: COLORS.inkPrimary },
  candidate: { paddingHorizontal: 12, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: COLORS.borderSubtle },
  candName: { fontFamily: FONTS.medium, fontSize: 15, color: COLORS.inkPrimary },
  candBal: { fontFamily: FONTS.mono, fontSize: 13, color: COLORS.inkSecondary },
  hint: { fontFamily: FONTS.regular, fontSize: 14, color: COLORS.inkSecondary, textAlign: "center", padding: 12 },
  seg: { flex: 1, minHeight: 40, borderRadius: RADII.sm, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.canvasAlt },
  segActive: { backgroundColor: COLORS.primary },
  segText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkSecondary },
});
