import React, { useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMerchant, useUpdateMerchant } from "@/api/hooks";
import type { AppLanguage } from "@/api/types";
import { SubScreenHeader } from "@/components/EditorialUI";
import { Field, normalizeIndianPhone, Segmented, useBi, useToast } from "@/components/FormSheet";
import { Card, ErrorState, PrimaryButton, Skeleton } from "@/components/FoundationUI";
import { COLORS, FONTS, SPACING } from "@/theme/tokens";

export default function ProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const L = useBi();
  const [toast, showToast] = useToast();
  const merchant = useMerchant();
  const update = useUpdateMerchant();

  const [shopName, setShopName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState<AppLanguage>("hi");
  const [errors, setErrors] = useState<{ shopName?: string; ownerName?: string; phone?: string }>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  // Load server values into the form whenever they (re)arrive.
  useEffect(() => {
    const m = merchant.data;
    if (!m) return;
    const timer = setTimeout(() => {
      setShopName(m.shopName);
      setOwnerName(m.ownerName);
      setPhone(m.phone);
      setLanguage(m.language);
    }, 0);
    return () => clearTimeout(timer);
  }, [merchant.data]);

  const save = async () => {
    const e: typeof errors = {};
    const normalized = normalizeIndianPhone(phone);
    if (shopName.trim().length < 2) e.shopName = L("दुकान का नाम ज़रूरी है", "Shop name is required");
    if (ownerName.trim().length < 2) e.ownerName = L("मालिक का नाम ज़रूरी है", "Owner name is required");
    if (!normalized) e.phone = L("+91 के बाद 10 अंक का मोबाइल नंबर", "Enter a 10-digit +91 mobile number");
    setErrors(e);
    if (Object.keys(e).length || !normalized) return;
    setSaveError(null);
    try {
      await update.mutateAsync({ shopName: shopName.trim(), ownerName: ownerName.trim(), phone: normalized, language });
      showToast(L("प्रोफ़ाइल सेव हुई ✓", "Profile saved ✓"));
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed");
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader title={L("प्रोफ़ाइल", "Profile")} subtitle={L("Profile", "")} onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      {merchant.isLoading ? (
        <View style={{ padding: SPACING.md }}><Skeleton height={280} /></View>
      ) : merchant.isError ? (
        <ErrorState title={L("प्रोफ़ाइल लोड नहीं हुई", "Could not load profile")} detail={merchant.error?.message} onRetry={() => void merchant.refetch()} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={merchant.isRefetching} onRefresh={() => void merchant.refetch()} tintColor={COLORS.primary} />}
        >
          <Card style={{ gap: 12 }}>
            <Field label={L("दुकान का नाम / Shop name", "Shop name")} value={shopName} onChangeText={setShopName} error={errors.shopName} />
            <Field label={L("मालिक का नाम / Owner", "Owner name")} value={ownerName} onChangeText={setOwnerName} error={errors.ownerName} />
            <Field label={L("फ़ोन / Phone", "Phone")} value={phone} onChangeText={setPhone} error={errors.phone} keyboardType="phone-pad" />
            <Segmented label={L("भाषा / Language", "Language")} value={language} onChange={setLanguage}
              options={[{ value: "hi", label: "हिंदी" }, { value: "mr", label: "मराठी" }, { value: "en", label: "English" }]} />
            {!!saveError && <Text style={styles.error}>{saveError}</Text>}
            <PrimaryButton title={L("सेव करें", "Save")} loading={update.isPending} onPress={() => void save()} />
          </Card>
        </ScrollView>
      )}
      {toast}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvasPrimary },
  content: { padding: SPACING.md, paddingBottom: 140 },
  error: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.errorInk },
});
