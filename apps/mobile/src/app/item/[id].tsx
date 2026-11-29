import React, { useMemo, useState } from "react";
import { Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Polyline } from "react-native-svg";
import {
  useItemPriceHistory,
  useUndoReceiveStock,
  useUpdateItemSellPrice,
  useVendors,
} from "@/api/hooks";
import type { PriceHistoryEntry } from "@/api/types";
import { EditorialCard, SubScreenHeader } from "@/components/EditorialUI";
import { Chip, ErrorState, PrimaryButton, SecondaryButton, Skeleton, Snackbar, TextLink } from "@/components/FoundationUI";
import { ReceiveStockModal } from "@/components/ReceiveStockModal";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, formatShortTime } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";

function PriceMiniChart({
  title,
  entries,
  color,
  isHindi,
}: {
  title: string;
  entries: PriceHistoryEntry[];
  color: string;
  isHindi: boolean;
}) {
  const width = 260;
  const height = 74;
  const padX = 12;
  const padY = 12;

  const { ptsStr, coords, minVal, maxVal, latestVal } = useMemo(() => {
    if (entries.length === 0) {
      return { ptsStr: "", coords: [] as Array<{ x: number; y: number; v: number }>, minVal: 0, maxVal: 0, latestVal: null as number | null };
    }
    const vals = entries.map((e) => e.newValue);
    const mn = Math.min(...vals);
    const mx = Math.max(...vals);
    const span = mx - mn || 1;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;
    const points = vals.map((v, idx) => {
      const x = vals.length === 1 ? width / 2 : padX + (idx / (vals.length - 1)) * innerW;
      const y = vals.length === 1 || mx === mn ? height / 2 : padY + (1 - (v - mn) / span) * innerH;
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, v };
    });
    return {
      ptsStr: points.map((p) => `${p.x},${p.y}`).join(" "),
      coords: points,
      minVal: mn,
      maxVal: mx,
      latestVal: vals[vals.length - 1] ?? null,
    };
  }, [entries]);

  return (
    <EditorialCard style={styles.chartCard}>
      <View style={styles.chartHead}>
        <Text style={styles.chartTitle}>{title}</Text>
        {latestVal !== null && <Text style={[styles.chartLatest, { color }]}>{formatINR(latestVal)}</Text>}
      </View>

      {entries.length === 0 ? (
        <Text style={styles.emptyChart}>{isHindi ? "अभी कोई बदलाव नहीं" : "No changes recorded yet"}</Text>
      ) : (
        <>
          <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
            <Line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke={COLORS.borderDefault} strokeWidth={1} strokeDasharray="3,3" />
            <Line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke={COLORS.borderDefault} strokeWidth={1} strokeDasharray="3,3" />
            {coords.length >= 2 && (
              <Polyline fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" points={ptsStr} />
            )}
            {coords.map((pt, idx) => (
              <Circle key={idx} cx={pt.x} cy={pt.y} r={3.5} fill={color} />
            ))}
          </Svg>
          <View style={styles.chartFooter}>
            <Text style={styles.chartAxis}>Min {formatINR(minVal)}</Text>
            <Text style={styles.chartAxis}>
              {entries.length} {isHindi ? "अपडेट" : entries.length === 1 ? "entry" : "entries"}
            </Text>
            <Text style={styles.chartAxis}>Max {formatINR(maxVal)}</Text>
          </View>
        </>
      )}
    </EditorialCard>
  );
}

export default function ItemDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const itemId = Array.isArray(id) ? id[0] : (id ?? "");
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isHindi } = useTranslation();

  const detailQuery = useItemPriceHistory(itemId);
  const vendorsQuery = useVendors();
  const updateSellMutation = useUpdateItemSellPrice();
  const undoReceiveMutation = useUndoReceiveStock();

  const [receiveOpen, setReceiveOpen] = useState(false);
  const [sellModalOpen, setSellModalOpen] = useState(false);
  const [newSellInput, setNewSellInput] = useState("");
  const [sellError, setSellError] = useState<string | null>(null);
  const [lastPurchaseId, setLastPurchaseId] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<string | null>(null);

  const showToast = (msg: string, purchaseId?: string) => {
    setSnackbar(msg);
    if (purchaseId) setLastPurchaseId(purchaseId);
    setTimeout(() => setSnackbar(null), 5000);
  };

  const data = detailQuery.data;
  const item = data?.item ?? null;
  const history = data?.history ?? [];
  const purchases = data?.purchases ?? [];
  const vendors = vendorsQuery.data?.vendors ?? [];

  const costHistory = useMemo(() => history.filter((h) => h.field === "cost"), [history]);
  const sellHistory = useMemo(() => history.filter((h) => h.field === "sell"), [history]);

  const openSellModal = () => {
    if (!item) return;
    setNewSellInput(item.sellPrice !== null ? String(item.sellPrice) : "");
    setSellError(null);
    setSellModalOpen(true);
  };

  const submitSellPrice = async () => {
    if (!item) return;
    const val = Number(newSellInput);
    if (!(val > 0)) {
      setSellError(isHindi ? "सही बिक्री भाव लिखें" : "Enter a valid positive price");
      return;
    }
    if (item.mrp !== null && item.mrp > 0 && val > item.mrp) {
      setSellError(isHindi ? `MRP ${formatINR(item.mrp)} से ज्यादा नहीं रख सकते` : `Cannot exceed MRP ${formatINR(item.mrp)}`);
      return;
    }
    setSellError(null);
    try {
      await updateSellMutation.mutateAsync({ itemId: item.id, sellPrice: val, reason: "manual_item_detail" });
      hapticSuccess();
      setSellModalOpen(false);
      showToast(isHindi ? `बिक्री भाव ${formatINR(val)} अपडेट हुआ ✓` : `Selling rate updated to ${formatINR(val)} ✓`);
    } catch (err) {
      setSellError(err instanceof Error ? err.message : "Failed to update price");
    }
  };

  const handleUndoPurchase = async (purchaseId: string) => {
    try {
      const res = await undoReceiveMutation.mutateAsync(purchaseId);
      hapticSuccess();
      setLastPurchaseId(null);
      showToast(isHindi ? `${res.item.name} का रिसीव वापस लिया गया` : `Reverted purchase for ${res.item.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not undo");
    }
  };

  const effCost = item ? (item.avgCost ?? item.costPrice ?? 0) : 0;
  const liveEditMargin =
    item && Number(newSellInput) > 0
      ? Math.round(((Number(newSellInput) - effCost) / Number(newSellInput)) * 1000) / 10
      : null;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={item?.name ?? (isHindi ? "आइटम विवरण" : "Item Details")}
        subtitle={item ? `${item.category} · ${item.stock} ${item.unit}` : undefined}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/inventory"))}
        right={
          item ? (
            <Pressable onPress={() => setReceiveOpen(true)} style={styles.receiveHeadBtn}>
              <Text style={styles.receiveHeadText}>{isHindi ? "+ माल आया" : "+ Receive"}</Text>
            </Pressable>
          ) : undefined
        }
      />

      {detailQuery.isLoading && !data ? (
        <View style={styles.content}>
          <Skeleton height={110} />
          <Skeleton height={130} />
          <Skeleton height={130} />
        </View>
      ) : detailQuery.isError || !item ? (
        <View style={styles.content}>
          <ErrorState
            title={isHindi ? "आइटम लोड नहीं हो सका" : "Could not load item"}
            detail={detailQuery.error instanceof Error ? detailQuery.error.message : undefined}
            onRetry={() => void detailQuery.refetch()}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom + 24, 48) }]}
          refreshControl={
            <RefreshControl
              refreshing={detailQuery.isRefetching}
              onRefresh={() => void detailQuery.refetch()}
              tintColor={COLORS.primary}
            />
          }
        >
          {/* KPI Summary */}
          <EditorialCard style={{ gap: 12 }}>
            <View style={styles.kpiRow}>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>{isHindi ? "स्टॉक" : "In stock"}</Text>
                <Text style={styles.kpiValue}>
                  {item.stock} {item.unit}
                </Text>
                <Text style={styles.kpiSub}>
                  {item.vendorName ?? (isHindi ? "सप्लायर सेट नहीं" : "No vendor")}
                </Text>
              </View>

              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>{isHindi ? "बिक्री भाव" : "Selling rate"}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <Text style={styles.kpiValue}>
                    {item.sellPrice !== null ? formatINR(item.sellPrice) : "—"}
                  </Text>
                  <Pressable onPress={openSellModal} style={styles.editMiniBtn}>
                    <Text style={styles.editMiniText}>{isHindi ? "रेट बदलें" : "Rate badlo"}</Text>
                  </Pressable>
                </View>
                <Text style={styles.kpiSub}>
                  {item.mrp !== null ? `MRP ${formatINR(item.mrp)}` : `${isHindi ? "मार्जिन" : "Margin"} ${item.marginPct ?? 0}%`}
                </Text>
              </View>
            </View>

            <View style={styles.costStrip}>
              <View style={{ flex: 1 }}>
                <Text style={styles.kpiLabel}>{isHindi ? "औसत खरीद लागत" : "Weighted avg cost"}</Text>
                <Text style={styles.costBig}>
                  {item.avgCost !== null ? formatINR(item.avgCost) : "—"} / {item.unit}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.kpiLabel}>{isHindi ? "आखिरी खरीद भाव" : "Last purchase cost"}</Text>
                <Text style={styles.costBig}>
                  {item.lastCost !== null ? formatINR(item.lastCost) : "—"} / {item.unit}
                </Text>
              </View>
              {item.costChangePct !== null && item.costChangePct !== 0 && (
                <Chip
                  tone={item.costTrend === "up" ? "red" : "green"}
                  label={`${item.costTrend === "up" ? "↑ +" : "↓ "}${item.costChangePct}%`}
                />
              )}
            </View>
          </EditorialCard>

          {/* Mini SVG Charts */}
          <PriceMiniChart
            title={isHindi ? "खरीद भाव ग्राफ (Cost)" : "Purchase Cost History"}
            entries={costHistory}
            color={COLORS.saffron}
            isHindi={isHindi}
          />
          <PriceMiniChart
            title={isHindi ? "बिक्री भाव ग्राफ (Sell)" : "Selling Price History"}
            entries={sellHistory}
            color={COLORS.moneyIn}
            isHindi={isHindi}
          />

          {/* Recent Purchases */}
          <View style={{ gap: 8 }}>
            <Text style={styles.sectionTitle}>
              {isHindi ? `हाल की खरीद (${purchases.length})` : `Recent Purchases (${purchases.length})`}
            </Text>
            {purchases.length === 0 ? (
              <EditorialCard>
                <Text style={styles.emptyChart}>
                  {isHindi ? "अभी कोई खरीद दर्ज नहीं है।" : "No stock purchases logged yet."}
                </Text>
              </EditorialCard>
            ) : (
              purchases.map((p) => {
                const ageMin = (Date.now() - new Date(p.receivedAt).getTime()) / 60_000;
                const canUndo = !p.undone && ageMin <= 10;
                return (
                  <EditorialCard key={p.id} style={styles.rowCard}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.rowTitle}>
                        +{p.qty} {item.unit} @ {formatINR(p.unitCost)} = {formatINR(p.totalCost)}
                      </Text>
                      <Text style={styles.rowMeta}>
                        {formatShortTime(p.receivedAt, isHindi ? "hi" : "en")}
                        {p.vendorName ? ` · ${p.vendorName}` : ""} · {p.source}
                        {p.newSellPrice !== null ? ` · Sell → ${formatINR(p.newSellPrice)}` : ""}
                      </Text>
                    </View>
                    {canUndo && (
                      <TextLink
                        title={isHindi ? "वापस लें" : "Undo"}
                        onPress={() => void handleUndoPurchase(p.id)}
                      />
                    )}
                  </EditorialCard>
                );
              })
            )}
          </View>

          {/* Price Change Log */}
          <View style={{ gap: 8 }}>
            <Text style={styles.sectionTitle}>
              {isHindi ? `रेट बदलाव इतिहास (${history.length})` : `Price Changes (${history.length})`}
            </Text>
            {history.length === 0 ? (
              <EditorialCard>
                <Text style={styles.emptyChart}>{isHindi ? "कोई बदलाव नहीं" : "No price shifts recorded."}</Text>
              </EditorialCard>
            ) : (
              [...history].reverse().slice(0, 20).map((h) => (
                <EditorialCard key={h.id} style={styles.rowCard}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.rowTitle}>
                      {h.field === "cost" ? (isHindi ? "खरीद" : "Cost") : isHindi ? "बिक्री" : "Sell"}:{" "}
                      {h.oldValue !== null ? formatINR(h.oldValue) : "—"} → {formatINR(h.newValue)}
                    </Text>
                    <Text style={styles.rowMeta}>
                      {formatShortTime(h.createdAt, isHindi ? "hi" : "en")} · {h.reason}
                    </Text>
                  </View>
                  <Chip tone={h.field === "cost" ? "saffron" : "green"} label={h.field.toUpperCase()} />
                </EditorialCard>
              ))
            )}
          </View>
        </ScrollView>
      )}

      {/* Receive Stock Modal */}
      <ReceiveStockModal
        item={receiveOpen ? item : null}
        vendors={vendors}
        isHindi={isHindi}
        onClose={() => setReceiveOpen(false)}
        onReceived={(res) => {
          showToast(
            isHindi
              ? `${res.item.name} +${res.purchase.qty} ${res.item.unit} जुड़ा · औसत ${formatINR(res.pricing.newAvgCost)}`
              : `Received +${res.purchase.qty} ${res.item.unit} · Avg cost ${formatINR(res.pricing.newAvgCost)}`,
            res.purchase.id,
          );
        }}
      />

      {/* Rate badlo (Edit Sell Price) Modal */}
      <Modal visible={sellModalOpen} transparent animationType="fade" onRequestClose={() => setSellModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalCard} borderColor={COLORS.inkPrimary}>
            <Text style={styles.modalTitle}>
              {isHindi ? `${item?.name ?? ""} का बिक्री भाव बदलें` : `Change Sell Rate — ${item?.name ?? ""}`}
            </Text>
            <Text style={styles.kpiSub}>
              {isHindi ? "औसत लागत" : "Weighted avg cost"}: {formatINR(effCost)}
              {item?.mrp ? ` · MRP ${formatINR(item.mrp)}` : ""}
            </Text>
            <TextInput
              value={newSellInput}
              onChangeText={setNewSellInput}
              keyboardType="numeric"
              placeholder="0"
              style={styles.input}
            />
            {liveEditMargin !== null && (
              <Text style={styles.kpiSub}>
                {isHindi ? "नया मार्जिन" : "Resulting margin"}: {liveEditMargin}%
              </Text>
            )}
            {sellError && <Text style={styles.errorText}>{sellError}</Text>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <SecondaryButton title={isHindi ? "रद्द करें" : "Cancel"} onPress={() => setSellModalOpen(false)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={isHindi ? "सेव करें" : "Update Rate"}
                loading={updateSellMutation.isPending}
                onPress={() => void submitSellPrice()}
                style={{ flex: 1.3, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {snackbar && (
        <Snackbar
          message={snackbar}
          onUndo={lastPurchaseId ? () => void handleUndoPurchase(lastPurchaseId) : undefined}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvasPrimary },
  content: { padding: SPACING.md, gap: SPACING.md },
  receiveHeadBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
  },
  receiveHeadText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.white },
  kpiRow: { flexDirection: "row", gap: 12 },
  kpiBox: { flex: 1, gap: 4 },
  kpiLabel: { fontFamily: FONTS.semibold, fontSize: 11, color: COLORS.inkMuted, textTransform: "uppercase" },
  kpiValue: { fontFamily: FONTS.bold, fontSize: 20, color: COLORS.inkPrimary },
  kpiSub: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkSecondary },
  editMiniBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.full,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
  },
  editMiniText: { fontFamily: FONTS.semibold, fontSize: 11, color: COLORS.accentInk },
  costStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
  },
  costBig: { fontFamily: FONTS.semibold, fontSize: 14, color: COLORS.inkPrimary, marginTop: 2 },
  chartCard: { gap: 8 },
  chartHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  chartTitle: { fontFamily: FONTS.semibold, fontSize: 14, color: COLORS.inkPrimary },
  chartLatest: { fontFamily: FONTS.bold, fontSize: 15 },
  chartFooter: { flexDirection: "row", justifyContent: "space-between" },
  chartAxis: { fontFamily: FONTS.mono, fontSize: 11, color: COLORS.inkMuted },
  emptyChart: { fontFamily: FONTS.regular, fontSize: 13, color: COLORS.inkMuted, paddingVertical: 8 },
  sectionTitle: { fontFamily: FONTS.bold, fontSize: 16, color: COLORS.inkPrimary },
  rowCard: { flexDirection: "row", alignItems: "center", gap: 10 },
  rowTitle: { fontFamily: FONTS.semibold, fontSize: 14, color: COLORS.inkPrimary },
  rowMeta: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkSecondary },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: SPACING.md },
  modalCard: { gap: 12, backgroundColor: COLORS.white },
  modalTitle: { fontFamily: FONTS.bold, fontSize: 17, color: COLORS.inkPrimary },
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
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.errorInk },
});
