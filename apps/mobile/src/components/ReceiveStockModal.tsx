import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { usePreviewReceiveStock, useReceiveStock } from "@/api/hooks";
import type { InventoryItem, ReceivePreviewResponse, ReceiveStockResponse, Vendor } from "@/api/types";
import { EditorialCard } from "@/components/EditorialUI";
import { Chip, PrimaryButton, SecondaryButton } from "@/components/FoundationUI";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";

type PriceChoice = "suggested" | "keep" | "custom";

export function ReceiveStockModal({
  item,
  vendors,
  isHindi,
  onClose,
  onReceived,
}: {
  item: InventoryItem | null;
  vendors: Vendor[];
  isHindi: boolean;
  onClose: () => void;
  onReceived: (res: ReceiveStockResponse) => void;
}) {
  const previewMutation = usePreviewReceiveStock();
  const receiveMutation = useReceiveStock();

  const [qty, setQty] = useState("10");
  const [unitCost, setUnitCost] = useState("");
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [choice, setChoice] = useState<PriceChoice>("keep");
  const [customSell, setCustomSell] = useState("");
  const [preview, setPreview] = useState<ReceivePreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setQty("10");
    const baseCost = item.lastCost ?? item.costPrice ?? 0;
    setUnitCost(baseCost > 0 ? String(baseCost) : "");
    setVendorId(item.vendorId);
    setChoice("keep");
    setCustomSell(item.sellPrice !== null ? String(item.sellPrice) : "");
    setPreview(null);
    setError(null);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const qNum = Number(qty);
    const cNum = Number(unitCost);
    if (!(qNum > 0) || unitCost.trim() === "" || !Number.isFinite(cNum) || cNum < 0) {
      setPreview(null);
      return;
    }
    const timer = setTimeout(() => {
      previewMutation
        .mutateAsync({ itemId: item.id, qty: qNum, unitCost: cNum, vendorId })
        .then((res) => {
          setPreview(res);
          setError(null);
          if (res.pricing.flags.marginDrop && res.pricing.suggestedSellPrice !== null) {
            setChoice((prev) => (prev === "custom" ? prev : "suggested"));
          }
        })
        .catch(() => {
          setPreview(null);
        });
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, qty, unitCost, vendorId]);

  if (!item) return null;

  const p = preview?.pricing;
  const resolvedNewSellPrice =
    choice === "suggested" && p?.suggestedSellPrice !== null && p?.suggestedSellPrice !== undefined
      ? p.suggestedSellPrice
      : choice === "custom" && Number(customSell) > 0
        ? Number(customSell)
        : undefined;

  const submit = async () => {
    const qNum = Number(qty);
    const cNum = Number(unitCost);
    if (!(qNum > 0)) {
      setError(isHindi ? "सही मात्रा लिखें" : "Enter a valid positive quantity");
      return;
    }
    if (unitCost.trim() === "" || !Number.isFinite(cNum) || cNum < 0) {
      setError(isHindi ? "खरीद भाव लिखें" : "Enter purchase rate per unit");
      return;
    }
    if (choice === "custom" && (!(Number(customSell) > 0) || (item.mrp && Number(customSell) > item.mrp))) {
      setError(
        item.mrp && Number(customSell) > item.mrp
          ? isHindi
            ? `बिक्री भाव MRP ${formatINR(item.mrp)} से ज्यादा नहीं हो सकता`
            : `Selling price cannot exceed MRP ${formatINR(item.mrp)}`
          : isHindi
            ? "सही बिक्री भाव लिखें"
            : "Enter valid selling price",
      );
      return;
    }
    setError(null);
    try {
      const res = await receiveMutation.mutateAsync({
        itemId: item.id,
        qty: qNum,
        unitCost: cNum,
        vendorId,
        ...(resolvedNewSellPrice !== undefined ? { newSellPrice: resolvedNewSellPrice } : {}),
      });
      hapticSuccess();
      onReceived(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save purchase");
    }
  };

  return (
    <Modal visible={Boolean(item)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <EditorialCard style={styles.card} borderColor={COLORS.inkPrimary}>
          <Text style={styles.title}>
            {isHindi ? `माल आया: ${item.name}` : `Receive Stock: ${item.name}`}
          </Text>
          <Text style={styles.sub}>
            {isHindi ? "मौजूदा स्टॉक" : "Current"}: {item.stock} {item.unit}
            {item.sellPrice !== null ? ` · ${isHindi ? "बिक्री" : "Sell"} ${formatINR(item.sellPrice)}` : ""}
            {item.mrp !== null ? ` · MRP ${formatINR(item.mrp)}` : ""}
          </Text>

          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
            <View style={styles.twoCol}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.label}>{isHindi ? `मात्रा (${item.unit})` : `Qty (${item.unit})`}</Text>
                <TextInput value={qty} onChangeText={setQty} keyboardType="numeric" style={styles.input} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.label}>
                  {isHindi ? `खरीद भाव (₹/${item.unit})` : `Purchase Rate (₹/${item.unit})`}
                </Text>
                <TextInput
                  value={unitCost}
                  onChangeText={setUnitCost}
                  keyboardType="numeric"
                  placeholder="0"
                  style={styles.input}
                />
              </View>
            </View>

            {vendors.length > 0 && (
              <View style={{ gap: 4 }}>
                <Text style={styles.label}>{isHindi ? "सप्लायर" : "Vendor"}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
                  <Pressable onPress={() => setVendorId(null)} style={[styles.pill, vendorId === null && styles.pillActive]}>
                    <Text style={[styles.pillText, vendorId === null && styles.pillTextActive]}>
                      {isHindi ? "कोई नहीं" : "None"}
                    </Text>
                  </Pressable>
                  {vendors.map((v) => (
                    <Pressable key={v.id} onPress={() => setVendorId(v.id)} style={[styles.pill, vendorId === v.id && styles.pillActive]}>
                      <Text style={[styles.pillText, vendorId === v.id && styles.pillTextActive]}>{v.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}

            {p && (
              <View style={styles.previewBox}>
                <View style={styles.previewHead}>
                  <Text style={styles.previewHeadText}>
                    {formatINR(p.oldCost)} → {formatINR(p.newCost)} / {item.unit}
                  </Text>
                  {p.changePct !== 0 && (
                    <Chip
                      tone={p.changePct > 0 ? "red" : "green"}
                      label={`${p.changePct > 0 ? "↑ +" : "↓ "}${p.changePct}%`}
                    />
                  )}
                </View>

                <Text style={styles.previewLine}>
                  {isHindi ? "औसत लागत" : "Weighted avg"}: {formatINR(p.oldAvgCost)} → {formatINR(p.newAvgCost)}
                </Text>

                {p.oldSellPrice !== null && (
                  <Text style={[styles.previewLine, p.flags.marginDrop && { color: COLORS.errorInk }]}>
                    {isHindi ? "मार्जिन" : "Margin"}: {p.oldMarginPct}% → {p.newMarginPct}%
                    {choice === "suggested" && p.suggestedMarginPct !== null
                      ? ` (${isHindi ? "सुझाव पर" : "w/ suggested"} ${p.suggestedMarginPct}%)`
                      : ""}
                  </Text>
                )}

                {p.flags.bigJump && (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>
                      ⚠{" "}
                      {isHindi
                        ? `भाव ${p.changePct}% बदला — कहीं टाइपिंग गलती तो नहीं?`
                        : `Purchase rate jumped ${p.changePct}% — verify no typo`}
                    </Text>
                  </View>
                )}

                {p.capped && p.mrp !== null && (
                  <Text style={styles.warnText}>
                    ⓘ MRP {formatINR(p.mrp)} {isHindi ? "पर कैप किया गया" : "cap applied"}
                  </Text>
                )}

                {p.oldSellPrice !== null && (
                  <View style={{ gap: 6, marginTop: 4 }}>
                    <Text style={styles.label}>{isHindi ? "बिक्री भाव चुनें" : "Selling price action"}</Text>
                    <View style={styles.choiceRow}>
                      {p.suggestedSellPrice !== null && p.suggestedSellPrice !== p.oldSellPrice && (
                        <Pressable
                          onPress={() => setChoice("suggested")}
                          style={[styles.choiceBtn, choice === "suggested" && styles.choiceBtnActive]}
                        >
                          <Text style={[styles.choiceText, choice === "suggested" && styles.choiceTextActive]}>
                            {isHindi ? "नया सुझाव" : "Approve"} {formatINR(p.suggestedSellPrice)}
                          </Text>
                        </Pressable>
                      )}
                      <Pressable
                        onPress={() => setChoice("keep")}
                        style={[styles.choiceBtn, choice === "keep" && styles.choiceBtnActive]}
                      >
                        <Text style={[styles.choiceText, choice === "keep" && styles.choiceTextActive]}>
                          {isHindi ? "पुराना रखें" : "Keep"} {formatINR(p.oldSellPrice)}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setChoice("custom")}
                        style={[styles.choiceBtn, choice === "custom" && styles.choiceBtnActive]}
                      >
                        <Text style={[styles.choiceText, choice === "custom" && styles.choiceTextActive]}>
                          {isHindi ? "कस्टम" : "Edit"}
                        </Text>
                      </Pressable>
                    </View>
                    {choice === "custom" && (
                      <TextInput
                        value={customSell}
                        onChangeText={setCustomSell}
                        keyboardType="numeric"
                        placeholder={String(p.suggestedSellPrice ?? p.oldSellPrice)}
                        style={styles.input}
                      />
                    )}
                  </View>
                )}
              </View>
            )}
          </ScrollView>

          {error && <Text style={styles.errorText}>{error}</Text>}
          <View style={styles.btnRow}>
            <SecondaryButton title={isHindi ? "रद्द करें" : "Cancel"} onPress={onClose} style={{ flex: 1, width: "auto" }} />
            <PrimaryButton
              title={isHindi ? "स्टॉक जोड़ें" : "Save Receive"}
              loading={receiveMutation.isPending}
              onPress={() => void submit()}
              style={{ flex: 1.4, width: "auto" }}
            />
          </View>
        </EditorialCard>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: SPACING.md },
  card: { gap: 10, backgroundColor: COLORS.white },
  title: { fontFamily: FONTS.bold, fontSize: 18, color: COLORS.inkPrimary },
  sub: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkSecondary },
  twoCol: { flexDirection: "row", gap: 10 },
  label: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkSecondary },
  input: {
    minHeight: 42,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
    fontFamily: FONTS.medium,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  rowGap: { flexDirection: "row", gap: 8 },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.full,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
  },
  pillActive: { backgroundColor: COLORS.inkPrimary, borderColor: COLORS.inkPrimary },
  pillText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.inkPrimary },
  pillTextActive: { color: COLORS.white },
  previewBox: {
    padding: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    gap: 6,
  },
  previewHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  previewHeadText: { fontFamily: FONTS.bold, fontSize: 14, color: COLORS.inkPrimary },
  previewLine: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkSecondary },
  warnBox: {
    padding: 8,
    borderRadius: RADII.md,
    backgroundColor: COLORS.warningBg,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
  },
  warnText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.warningInk },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  choiceBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
  },
  choiceBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  choiceText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkPrimary },
  choiceTextActive: { color: COLORS.white },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.errorInk },
  btnRow: { flexDirection: "row", gap: 10, marginTop: 4 },
});
