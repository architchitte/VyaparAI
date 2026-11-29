import React, { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCreateVendor, useDeleteVendor, useUpdateVendor, useVendors } from "@/api/hooks";
import type { AppLanguage, Vendor } from "@/api/types";
import { SubScreenHeader } from "@/components/EditorialUI";
import { confirmDelete, Field, normalizeIndianPhone, Segmented, Sheet, useBi, useToast } from "@/components/FormSheet";
import { Avatar, Chip, EmptyState, ErrorState, PrimaryButton, SecondaryButton, Skeleton } from "@/components/FoundationUI";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";

const LANGS: { value: AppLanguage; label: string }[] = [
  { value: "hi", label: "हिंदी" }, { value: "mr", label: "मराठी" }, { value: "en", label: "English" },
];

export default function VendorsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const L = useBi();
  const [toast, showToast] = useToast();
  const vendors = useVendors();
  const create = useCreateVendor();
  const update = useUpdateVendor();
  const del = useDeleteVendor();

  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState<AppLanguage>("hi");
  const [leadDays, setLeadDays] = useState("1");
  const [errors, setErrors] = useState<{ name?: string; phone?: string; leadDays?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);

  const open = (v: Vendor | "new") => {
    setEditing(v);
    setErrors({});
    setFormError(null);
    setName(v === "new" ? "" : v.name);
    setPhone(v === "new" ? "+91 " : v.phone ?? "+91 ");
    setLanguage(v === "new" ? "hi" : v.language);
    setLeadDays(v === "new" ? "1" : String(v.leadDays));
  };

  const save = async () => {
    if (!editing) return;
    const e: typeof errors = {};
    const normalized = normalizeIndianPhone(phone);
    const lead = Number(leadDays);
    if (name.trim().length < 2) e.name = L("नाम ज़रूरी है", "Name is required");
    if (!normalized) e.phone = L("+91 के बाद 10 अंक का मोबाइल नंबर", "Enter a 10-digit +91 mobile number");
    if (!Number.isInteger(lead) || lead < 0 || lead > 30) e.leadDays = L("0 से 30 दिन", "0 to 30 days");
    setErrors(e);
    if (Object.keys(e).length || !normalized) return;
    const body = { name: name.trim(), phone: normalized, language, leadDays: lead };
    setFormError(null);
    try {
      if (editing === "new") await create.mutateAsync(body);
      else await update.mutateAsync({ id: editing.id, body });
      setEditing(null);
      showToast(L("सेव हो गया ✓", "Saved ✓"));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Save failed");
    }
  };

  const remove = (v: Vendor) =>
    confirmDelete(
      L("सप्लायर हटाएँ?", "Delete vendor?"),
      v.itemCount > 0 ? L(`${v.name} के ${v.itemCount} आइटम हैं, इसे आर्काइव किया जाएगा।`, `${v.name} has ${v.itemCount} items; it will be archived.`) : v.name,
      L("हटाएँ", "Delete"), L("रद्द", "Cancel"),
      () => {
        del.mutateAsync(v.id)
          .then((r) => { setEditing(null); showToast(r.soft ? L("सप्लायर आर्काइव हुआ", "Vendor archived") : L("सप्लायर हटाया", "Vendor deleted")); })
          .catch((err) => setFormError(err instanceof Error ? err.message : "Delete failed"));
      },
    );

  const list = vendors.data?.vendors ?? [];

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader title={L("सप्लायर", "Vendors")} subtitle={L("Vendors", "")} onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} />

      {vendors.isLoading ? (
        <View style={{ padding: SPACING.md }}><Skeleton /><Skeleton /></View>
      ) : vendors.isError ? (
        <ErrorState title={L("सप्लायर लोड नहीं हुए", "Could not load vendors")} detail={L("इंटरनेट या API देखें, फिर कोशिश करें", "Check the connection or API, then retry")} onRetry={() => void vendors.refetch()} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(v) => v.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={vendors.isRefetching} onRefresh={() => void vendors.refetch()} tintColor={COLORS.primary} />}
          ListEmptyComponent={<EmptyState title={L("कोई सप्लायर नहीं", "No vendors yet")} detail={L("+ सप्लायर से जोड़ें", "Add one with + Vendor")} />}
          renderItem={({ item }) => (
            <Pressable onPress={() => open(item)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}>
              <Avatar name={item.name} size={42} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.meta}>{item.phone ? `${item.phone} · ` : ""}{L(`${item.leadDays} दिन में माल`, `${item.leadDays}-day delivery`)}</Text>
              </View>
              <Chip label={L(`${item.itemCount} आइटम`, `${item.itemCount} items`)} />
            </Pressable>
          )}
        />
      )}

      <Pressable onPress={() => open("new")} style={[styles.fab, CARD_SHADOW]} accessibilityLabel="Add vendor">
        <Text style={styles.fabText}>+ {L("सप्लायर", "Vendor")}</Text>
      </Pressable>

      {toast}

      <Sheet visible={!!editing} title={editing === "new" ? L("नया सप्लायर", "New vendor") : L("सप्लायर बदलें", "Edit vendor")} onClose={() => setEditing(null)}>
        <Field label={L("नाम / Name", "Name")} value={name} onChangeText={setName} error={errors.name} placeholder="Gupta Traders" />
        <Field label={L("फ़ोन / Phone", "Phone")} value={phone} onChangeText={setPhone} error={errors.phone} keyboardType="phone-pad" placeholder="+91 98xxxxxx10" />
        <Segmented label={L("भाषा / Language", "Language")} value={language} onChange={setLanguage} options={LANGS} />
        <Field label={L("माल आने में दिन / Lead days", "Lead days")} value={leadDays} onChangeText={setLeadDays} error={errors.leadDays} keyboardType="numeric" />
        {!!formError && <Text style={styles.error}>{formError}</Text>}
        <PrimaryButton title={L("सेव करें", "Save")} loading={create.isPending || update.isPending} onPress={() => void save()} />
        {editing && editing !== "new" && (
          <SecondaryButton title={L("सप्लायर हटाएँ", "Delete vendor")} loading={del.isPending} onPress={() => remove(editing)} />
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvasPrimary },
  list: { padding: SPACING.md, paddingBottom: 120, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: RADII.lg, borderWidth: 1, borderColor: COLORS.borderDefault, backgroundColor: COLORS.white },
  name: { fontFamily: FONTS.semibold, fontSize: 16, color: COLORS.inkPrimary },
  meta: { fontFamily: FONTS.regular, fontSize: 13, color: COLORS.inkSecondary },
  fab: { position: "absolute", right: SPACING.md, bottom: 32, paddingHorizontal: 20, height: 52, borderRadius: RADII.full, backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  fabText: { fontFamily: FONTS.hindiSemibold, fontSize: 16, color: COLORS.white },
  error: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.errorInk },
});
