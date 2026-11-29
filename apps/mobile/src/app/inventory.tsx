import React, { memo, useCallback, useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  useAdjustStock,
  useCreateItem,
  useDeleteItem,
  useInventory,
  useUndoReceiveStock,
  useUpdateItem,
  useVendors,
} from "@/api/hooks";
import type { InventoryFilter, InventoryItem } from "@/api/types";
import {
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SubScreenHeader,
} from "@/components/EditorialUI";
import {
  Chip,
  EmptyState,
  ErrorState,
  PrimaryButton,
  SecondaryButton,
  Skeleton,
  Snackbar,
} from "@/components/FoundationUI";
import { SearchIcon } from "@/components/Icons";
import { ReceiveStockModal } from "@/components/ReceiveStockModal";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticLight, hapticSuccess } from "@/utils/haptics";

const UNIT_OPTIONS = ["kg", "pouch", "pack", "pcs", "bottle", "bag", "tray", "box", "roll"];

const InventoryRowCard = memo(function InventoryRowCard({
  item,
  isHindi,
  busyAdjust,
  onQuickDelta,
  onOpenReceive,
  onOpenAdjust,
  onOpenEdit,
  onOpenDelete,
  onOpenDetail,
}: {
  item: InventoryItem;
  isHindi: boolean;
  busyAdjust: boolean;
  onQuickDelta: (item: InventoryItem, delta: number) => void;
  onOpenReceive: (item: InventoryItem) => void;
  onOpenAdjust: (item: InventoryItem) => void;
  onOpenEdit: (item: InventoryItem) => void;
  onOpenDelete: (item: InventoryItem) => void;
  onOpenDetail: (item: InventoryItem) => void;
}) {
  const statusTone = item.status === "low" ? "red" : item.status === "dead" ? "saffron" : "green";
  const statusLabel =
    item.status === "low"
      ? isHindi ? "कम स्टॉक" : "Low"
      : item.status === "dead"
        ? isHindi ? "धीमा स्टॉक" : "Dead"
        : "OK";
  const effCost = item.avgCost ?? item.costPrice;

  return (
    <EditorialCard
      borderColor={item.status === "low" ? COLORS.errorBorder : item.status === "dead" ? COLORS.warningBorder : COLORS.borderDefault}
      style={{ gap: 10 }}
    >
      <Pressable onPress={() => onOpenDetail(item)} style={styles.itemTopRow}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.titleLine}>
            <Text style={styles.itemName}>{item.name}</Text>
            <Chip tone={statusTone} label={statusLabel} />
            {item.costChangePct !== null && item.costChangePct !== 0 && (
              <Chip
                tone={item.costTrend === "up" ? "red" : "green"}
                label={`${item.costTrend === "up" ? "↑ +" : "↓ "}${item.costChangePct}%`}
              />
            )}
          </View>
          <Text style={styles.itemMeta}>
            {item.category} · {item.vendorName ?? (isHindi ? "दैनिक / बिना सप्लायर" : "Daily / No vendor")} ·{" "}
            {isHindi ? `औसत ${item.dailyAvg}/दिन` : `Avg ${item.dailyAvg}/day`}
          </Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.stockQty}>
            {item.stock} {item.unit}
          </Text>
          <Text style={styles.priceMeta}>
            {isHindi ? "बिक्री" : "Sell"} {item.sellPrice !== null ? formatINR(item.sellPrice) : "—"} ·{" "}
            {isHindi ? "लागत" : "Avg"} {effCost !== null ? formatINR(effCost) : "—"}
          </Text>
          <Text style={styles.marginMeta}>
            {item.marginPct !== null ? `${isHindi ? "मार्जिन" : "Margin"} ${item.marginPct}%` : ""}
            {item.mrp !== null ? `${item.marginPct !== null ? " · " : ""}MRP ${formatINR(item.mrp)}` : ""}
          </Text>
        </View>
      </Pressable>

      <View style={styles.actionsRow}>
        <View style={styles.stepperRow}>
          <Pressable
            onPress={() => onQuickDelta(item, -1)}
            disabled={busyAdjust || item.stock <= 0}
            style={[styles.stepBtn, (busyAdjust || item.stock <= 0) && styles.disabledBtn]}
            accessibilityLabel={`Decrease ${item.name}`}
          >
            <Text style={styles.stepText}>−</Text>
          </Pressable>
          <Pressable
            onPress={() => onQuickDelta(item, 1)}
            disabled={busyAdjust}
            style={[styles.stepBtn, busyAdjust && styles.disabledBtn]}
            accessibilityLabel={`Increase ${item.name}`}
          >
            <Text style={styles.stepText}>+</Text>
          </Pressable>
          <Pressable onPress={() => onOpenReceive(item)} style={styles.receiveBtn}>
            <Text style={styles.receiveBtnText}>{isHindi ? "+ माल" : "+ Receive"}</Text>
          </Pressable>
          <Pressable onPress={() => onOpenAdjust(item)} style={styles.chipBtn}>
            <Text style={styles.chipBtnText}>{isHindi ? "बदलें" : "Adjust"}</Text>
          </Pressable>
        </View>

        <View style={styles.editDeleteRow}>
          <Pressable onPress={() => onOpenEdit(item)} style={styles.chipBtn}>
            <Text style={styles.chipBtnText}>{isHindi ? "एडिट" : "Edit"}</Text>
          </Pressable>
          <Pressable onPress={() => onOpenDelete(item)} style={[styles.chipBtn, styles.deleteBtn]}>
            <Text style={styles.deleteBtnText}>{isHindi ? "हटाएँ" : "Del"}</Text>
          </Pressable>
        </View>
      </View>
    </EditorialCard>
  );
});

export default function InventoryScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { isHindi } = useTranslation();

  const inventoryQuery = useInventory();
  const vendorsQuery = useVendors();
  const adjustMutation = useAdjustStock();
  const createMutation = useCreateItem();
  const updateMutation = useUpdateItem();
  const deleteMutation = useDeleteItem();
  const undoReceiveMutation = useUndoReceiveStock();

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InventoryFilter>("all");
  const [category, setCategory] = useState<string>("all");
  const [snackbar, setSnackbar] = useState<string | null>(null);
  const [lastPurchaseId, setLastPurchaseId] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [receivingItem, setReceivingItem] = useState<InventoryItem | null>(null);

  // Stock Adjust Modal
  const [adjusting, setAdjusting] = useState<InventoryItem | null>(null);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustReason, setAdjustReason] = useState<"restock" | "correction">("restock");
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Add / Edit Item Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [fName, setFName] = useState("");
  const [fCategory, setFCategory] = useState("general");
  const [fUnit, setFUnit] = useState("kg");
  const [fPackSize, setFPackSize] = useState("1");
  const [fCost, setFCost] = useState("");
  const [fSell, setFSell] = useState("");
  const [fMrp, setFMrp] = useState("");
  const [fRoundTo, setFRoundTo] = useState("1");
  const [fStock, setFStock] = useState("0");
  const [fVendorId, setFVendorId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirm modal
  const [deleting, setDeleting] = useState<InventoryItem | null>(null);

  const refetchAll = useCallback(async () => {
    await Promise.all([inventoryQuery.refetch(), vendorsQuery.refetch()]);
  }, [inventoryQuery, vendorsQuery]);

  useFocusEffect(
    useCallback(() => {
      void inventoryQuery.refetch();
    }, [inventoryQuery]),
  );

  const showToast = (msg: string, purchaseId?: string) => {
    setSnackbar(msg);
    setLastPurchaseId(purchaseId ?? null);
    setTimeout(() => setSnackbar(null), 5000);
  };

  const handleUndoReceive = async () => {
    if (!lastPurchaseId) return;
    try {
      const res = await undoReceiveMutation.mutateAsync(lastPurchaseId);
      hapticSuccess();
      setLastPurchaseId(null);
      showToast(isHindi ? `${res.item.name} का रिसीव वापस ले लिया` : `Undid stock receive for ${res.item.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not undo");
    }
  };

  const allItems = inventoryQuery.data?.items ?? [];
  const categories = inventoryQuery.data?.categories ?? [];
  const vendors = vendorsQuery.data?.vendors ?? [];

  const counts = useMemo(() => {
    let low = 0;
    let dead = 0;
    for (const i of allItems) {
      if (i.status === "low") low++;
      if (i.status === "dead") dead++;
    }
    return { total: allItems.length, low, dead };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (filter !== "all" && item.status !== filter) return false;
      if (category !== "all" && item.category !== category) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q) && !(item.vendorName ?? "").toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allItems, filter, category, search]);

  const handleQuickDelta = async (item: InventoryItem, delta: number) => {
    hapticLight();
    setBusyItemId(item.id);
    try {
      await adjustMutation.mutateAsync({
        itemId: item.id,
        delta,
        reason: delta > 0 ? "restock" : "correction",
      });
      hapticSuccess();
      showToast(isHindi ? `${item.name} का स्टॉक अपडेट हुआ` : `Updated ${item.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update stock");
    } finally {
      setBusyItemId(null);
    }
  };

  const openAdjustModal = (item: InventoryItem) => {
    setAdjustError(null);
    setAdjustDelta("10");
    setAdjustReason("restock");
    setAdjusting(item);
  };

  const submitAdjust = async () => {
    if (!adjusting) return;
    const delta = Number(adjustDelta);
    if (!Number.isFinite(delta) || delta === 0) {
      setAdjustError(isHindi ? "सही संख्या लिखें (+ या -)" : "Enter a non-zero quantity (+ or -)");
      return;
    }
    setAdjustError(null);
    try {
      await adjustMutation.mutateAsync({ itemId: adjusting.id, delta, reason: adjustReason });
      hapticSuccess();
      setAdjusting(null);
      showToast(isHindi ? `${adjusting.name} अपडेट हो गया ✓` : `${adjusting.name} adjusted ✓`);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : "Failed");
    }
  };

  const openCreateModal = () => {
    setEditingItem(null);
    setFName("");
    setFCategory("general");
    setFUnit("kg");
    setFPackSize("1");
    setFCost("");
    setFSell("");
    setFMrp("");
    setFRoundTo("1");
    setFStock("0");
    setFVendorId(vendors[0]?.id ?? null);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setFName(item.name);
    setFCategory(item.category);
    setFUnit(item.unit);
    setFPackSize(String(item.packSize || 1));
    setFCost(item.costPrice ? String(item.costPrice) : "");
    setFSell(item.sellPrice ? String(item.sellPrice) : "");
    setFMrp(item.mrp ? String(item.mrp) : "");
    setFRoundTo(String(item.priceRoundTo || 1));
    setFStock(String(item.stock));
    setFVendorId(item.vendorId);
    setFormError(null);
    setFormOpen(true);
  };

  const submitItemForm = async () => {
    if (!fName.trim()) {
      setFormError(isHindi ? "आइटम का नाम ज़रूरी है" : "Item name is required");
      return;
    }
    const costPrice = Number(fCost || 0);
    const sellPrice = Number(fSell || 0);
    const mrp = fMrp.trim() ? Number(fMrp) : null;
    const priceRoundTo = fRoundTo === "5" ? 5 : 1;
    const packSize = Math.max(1, Number(fPackSize || 1));
    const stock = Math.max(0, Number(fStock || 0));
    setFormError(null);

    try {
      if (editingItem) {
        await updateMutation.mutateAsync({
          id: editingItem.id,
          body: {
            name: fName.trim(),
            category: fCategory.trim() || "general",
            unit: fUnit.trim() || "kg",
            packSize,
            costPrice,
            sellPrice,
            mrp,
            priceRoundTo,
            vendorId: fVendorId,
          },
        });
        showToast(isHindi ? `${fName.trim()} अपडेट हो गया ✓` : `${fName.trim()} updated ✓`);
      } else {
        await createMutation.mutateAsync({
          name: fName.trim(),
          category: fCategory.trim() || "general",
          unit: fUnit.trim() || "kg",
          packSize,
          costPrice,
          sellPrice,
          mrp,
          priceRoundTo,
          vendorId: fVendorId,
          stock,
        });
        showToast(isHindi ? `${fName.trim()} जुड़ गया ✓` : `${fName.trim()} added ✓`);
      }
      hapticSuccess();
      setFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Save failed");
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteMutation.mutateAsync(deleting.id);
      hapticSuccess();
      setDeleting(null);
      showToast(isHindi ? `${deleting.name} हटाया गया` : `${deleting.name} removed`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Delete failed");
      setDeleting(null);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={isHindi ? "मौजूदा इन्वेंटरी" : "Store Inventory"}
        subtitle={isHindi ? "दुकान में अभी कितना सामान है" : "Existing items & live stock levels"}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/dashboard"))}
        right={
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Pressable onPress={() => router.push("/restock")} style={styles.restockLinkBtn}>
              <Text style={styles.restockLinkText}>{isHindi ? "रीस्टॉक →" : "Restock →"}</Text>
            </Pressable>
            <Pressable onPress={openCreateModal} style={styles.addBtn}>
              <Text style={styles.addBtnText}>{isHindi ? "+ आइटम" : "+ Add"}</Text>
            </Pressable>
          </View>
        }
      />

      {inventoryQuery.isLoading && !inventoryQuery.data ? (
        <View style={styles.content}>
          <Skeleton height={80} />
          <Skeleton height={110} />
          <Skeleton height={110} />
        </View>
      ) : inventoryQuery.isError && !inventoryQuery.data ? (
        <View style={styles.content}>
          <ErrorState
            title={isHindi ? "स्टॉक लोड नहीं हो सका" : "Could not load inventory"}
            detail={inventoryQuery.error instanceof Error ? inventoryQuery.error.message : undefined}
            onRetry={() => void refetchAll()}
          />
        </View>
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={inventoryQuery.isRefetching}
              onRefresh={() => void refetchAll()}
              tintColor={COLORS.primary}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {inventoryQuery.isError && (
                <ErrorBanner
                  message={inventoryQuery.error instanceof Error ? inventoryQuery.error.message : "Refresh failed"}
                  onRetry={() => void refetchAll()}
                />
              )}

              {/* Status summary & filter pills */}
              <View style={styles.filterRow}>
                {([
                  ["all", isHindi ? `सभी (${counts.total})` : `All (${counts.total})`],
                  ["low", isHindi ? `कम (${counts.low})` : `Low (${counts.low})`],
                  ["dead", isHindi ? `धीमा (${counts.dead})` : `Dead (${counts.dead})`],
                ] as const).map(([key, label]) => (
                  <Pressable
                    key={key}
                    onPress={() => setFilter(key)}
                    style={[styles.filterPill, filter === key && styles.filterPillActive]}
                  >
                    <Text style={[styles.filterText, filter === key && styles.filterTextActive]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {/* Search */}
              <View style={styles.searchWrap}>
                <SearchIcon size={18} color={COLORS.inkMuted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder={isHindi ? "आइटम या सप्लायर खोजें…" : "Search item, category, or vendor…"}
                  placeholderTextColor={COLORS.inkMuted}
                  style={styles.searchInput}
                />
              </View>

              {/* Category pills */}
              {categories.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
                  <Pressable
                    onPress={() => setCategory("all")}
                    style={[styles.catChip, category === "all" && styles.catChipActive]}
                  >
                    <Text style={[styles.catText, category === "all" && styles.catTextActive]}>
                      {isHindi ? "सभी श्रेणियाँ" : "All categories"}
                    </Text>
                  </Pressable>
                  {categories.map((cat) => (
                    <Pressable
                      key={cat}
                      onPress={() => setCategory(cat)}
                      style={[styles.catChip, category === cat && styles.catChipActive]}
                    >
                      <Text style={[styles.catText, category === cat && styles.catTextActive]}>{cat}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              title={isHindi ? "कोई आइटम नहीं मिला" : "No inventory items found"}
              detail={isHindi ? "सर्च साफ़ करें या नया आइटम जोड़ें" : "Clear search or tap + Add to create an item"}
            />
          }
          renderItem={({ item }) => (
            <InventoryRowCard
              item={item}
              isHindi={isHindi}
              busyAdjust={busyItemId === item.id}
              onQuickDelta={(it, d) => void handleQuickDelta(it, d)}
              onOpenReceive={setReceivingItem}
              onOpenAdjust={openAdjustModal}
              onOpenEdit={openEditModal}
              onOpenDelete={setDeleting}
              onOpenDetail={(it) => router.push({ pathname: "/item/[id]", params: { id: it.id } })}
            />
          )}
        />
      )}

      {snackbar && (
        <Snackbar
          message={snackbar}
          onUndo={lastPurchaseId ? () => void handleUndoReceive() : undefined}
        />
      )}

      <ReceiveStockModal
        item={receivingItem}
        vendors={vendors}
        isHindi={isHindi}
        onClose={() => setReceivingItem(null)}
        onReceived={(res) => {
          showToast(
            isHindi
              ? `${res.item.name} +${res.purchase.qty} ${res.item.unit} जुड़ा · औसत ${formatINR(res.pricing.newAvgCost)}`
              : `${res.item.name} +${res.purchase.qty} ${res.item.unit} · Avg cost ${formatINR(res.pricing.newAvgCost)}`,
            res.purchase.id,
          );
        }}
      />

      {/* Stock Adjust Modal */}
      <Modal visible={Boolean(adjusting)} transparent animationType="fade" onRequestClose={() => setAdjusting(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalCard} borderColor={COLORS.inkPrimary}>
            <Text style={styles.modalTitle}>
              {isHindi ? "स्टॉक अपडेट करें" : "Adjust stock"} — {adjusting?.name}
            </Text>
            <Text style={styles.itemMeta}>
              {isHindi ? "मौजूदा स्टॉक" : "Current stock"}: {adjusting?.stock} {adjusting?.unit}
            </Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>
                {isHindi ? "कितना जोड़ें / घटाएँ (जैसे 10 या -2)" : "Delta quantity (e.g. 10 or -2)"}
              </Text>
              <TextInput
                value={adjustDelta}
                onChangeText={setAdjustDelta}
                keyboardType="numeric"
                style={styles.input}
                autoFocus
              />
            </View>
            <View style={styles.filterRow}>
              <Pressable
                onPress={() => setAdjustReason("restock")}
                style={[styles.filterPill, adjustReason === "restock" && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, adjustReason === "restock" && styles.filterTextActive]}>
                  {isHindi ? "नया माल आया" : "Restock"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setAdjustReason("correction")}
                style={[styles.filterPill, adjustReason === "correction" && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, adjustReason === "correction" && styles.filterTextActive]}>
                  {isHindi ? "गिनती सुधार" : "Correction"}
                </Text>
              </Pressable>
            </View>
            {adjustError && <Text style={styles.errorText}>{adjustError}</Text>}
            <View style={styles.modalBtnRow}>
              <SecondaryButton title={isHindi ? "रद्द करें" : "Cancel"} onPress={() => setAdjusting(null)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={isHindi ? "सेव करें" : "Save"}
                loading={adjustMutation.isPending}
                onPress={() => void submitAdjust()}
                style={{ flex: 1.3, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {/* Add / Edit Item Modal */}
      <Modal visible={formOpen} transparent animationType="slide" onRequestClose={() => setFormOpen(false)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalCard} borderColor={COLORS.inkPrimary}>
            <Text style={styles.modalTitle}>
              {editingItem
                ? isHindi ? "आइटम बदलें" : "Edit Item"
                : isHindi ? "नया आइटम जोड़ें" : "Add Store Item"}
            </Text>
            <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ gap: 10 }}>
              <View style={{ gap: 4 }}>
                <Text style={styles.fieldLabel}>{isHindi ? "नाम" : "Name"}</Text>
                <TextInput value={fName} onChangeText={setFName} placeholder="e.g. Basmati Rice (1kg)" style={styles.input} />
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "श्रेणी" : "Category"}</Text>
                  <TextInput value={fCategory} onChangeText={setFCategory} placeholder="rice" style={styles.input} />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "पैक साइज" : "Pack size"}</Text>
                  <TextInput value={fPackSize} onChangeText={setFPackSize} keyboardType="numeric" style={styles.input} />
                </View>
              </View>
              <View style={{ gap: 4 }}>
                <Text style={styles.fieldLabel}>{isHindi ? "इकाई" : "Unit"}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
                  {UNIT_OPTIONS.map((u) => (
                    <Pressable key={u} onPress={() => setFUnit(u)} style={[styles.catChip, fUnit === u && styles.catChipActive]}>
                      <Text style={[styles.catText, fUnit === u && styles.catTextActive]}>{u}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "खरीद भाव (₹)" : "Cost price (₹)"}</Text>
                  <TextInput value={fCost} onChangeText={setFCost} keyboardType="numeric" placeholder="0" style={styles.input} />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "बिक्री भाव (₹)" : "Sell price (₹)"}</Text>
                  <TextInput value={fSell} onChangeText={setFSell} keyboardType="numeric" placeholder="0" style={styles.input} />
                </View>
              </View>
              <View style={styles.twoCol}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "MRP (वैकल्पिक)" : "MRP (optional)"}</Text>
                  <TextInput value={fMrp} onChangeText={setFMrp} keyboardType="numeric" placeholder="—" style={styles.input} />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "राउंड ऑफ (₹)" : "Price rounding"}</Text>
                  <View style={styles.filterRow}>
                    {["1", "5"].map((r) => (
                      <Pressable
                        key={r}
                        onPress={() => setFRoundTo(r)}
                        style={[styles.filterPill, fRoundTo === r && styles.filterPillActive]}
                      >
                        <Text style={[styles.filterText, fRoundTo === r && styles.filterTextActive]}>₹{r}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>
              {!editingItem && (
                <View style={{ gap: 4 }}>
                  <Text style={styles.fieldLabel}>{isHindi ? "शुरुआती स्टॉक" : "Initial stock"}</Text>
                  <TextInput value={fStock} onChangeText={setFStock} keyboardType="numeric" style={styles.input} />
                </View>
              )}
              <View style={{ gap: 4 }}>
                <Text style={styles.fieldLabel}>{isHindi ? "डिफ़ॉल्ट सप्लायर" : "Default supplier"}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.catRow}>
                  <Pressable onPress={() => setFVendorId(null)} style={[styles.catChip, fVendorId === null && styles.catChipActive]}>
                    <Text style={[styles.catText, fVendorId === null && styles.catTextActive]}>
                      {isHindi ? "कोई नहीं" : "None"}
                    </Text>
                  </Pressable>
                  {vendors.map((v) => (
                    <Pressable key={v.id} onPress={() => setFVendorId(v.id)} style={[styles.catChip, fVendorId === v.id && styles.catChipActive]}>
                      <Text style={[styles.catText, fVendorId === v.id && styles.catTextActive]}>{v.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            </ScrollView>
            {formError && <Text style={styles.errorText}>{formError}</Text>}
            <View style={styles.modalBtnRow}>
              <SecondaryButton title={isHindi ? "रद्द करें" : "Cancel"} onPress={() => setFormOpen(false)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={isHindi ? "सेव करें" : "Save"}
                loading={createMutation.isPending || updateMutation.isPending}
                onPress={() => void submitItemForm()}
                style={{ flex: 1.3, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal visible={Boolean(deleting)} transparent animationType="fade" onRequestClose={() => setDeleting(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalCard} borderColor={COLORS.errorBorder}>
            <Text style={styles.modalTitle}>
              {isHindi ? `"${deleting?.name}" हटाएँ?` : `Remove "${deleting?.name}"?`}
            </Text>
            <Text style={styles.itemMeta}>
              {isHindi ? "यह आइटम सक्रिय इन्वेंटरी सूची से हट जाएगा।" : "This item will be archived from active inventory."}
            </Text>
            <View style={styles.modalBtnRow}>
              <SecondaryButton title={isHindi ? "नहीं" : "Cancel"} onPress={() => setDeleting(null)} style={{ flex: 1, width: "auto" }} />
              <EditorialButton
                title={isHindi ? "हाँ, हटाएँ" : "Delete"}
                loading={deleteMutation.isPending}
                onPress={() => void confirmDelete()}
                style={{ flex: 1, backgroundColor: COLORS.warning }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.canvasPrimary },
  content: { padding: SPACING.md, paddingBottom: 110, gap: SPACING.sm },
  addBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
  },
  addBtnText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.white },
  restockLinkBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADII.full,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
  },
  restockLinkText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.accentInk },
  filterRow: { flexDirection: "row", gap: 8 },
  filterPill: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.canvasAlt,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  filterPillActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  filterText: { fontFamily: FONTS.semibold, fontSize: 13, color: COLORS.inkSecondary },
  filterTextActive: { color: COLORS.white },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: { flex: 1, fontFamily: FONTS.regular, fontSize: 15, color: COLORS.inkPrimary },
  catRow: { flexDirection: "row", gap: 8 },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADII.full,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
  },
  catChipActive: { backgroundColor: COLORS.inkPrimary, borderColor: COLORS.inkPrimary },
  catText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.inkPrimary },
  catTextActive: { color: COLORS.white },
  itemTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  itemName: { fontFamily: FONTS.semibold, fontSize: 16, color: COLORS.inkPrimary },
  itemMeta: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkSecondary },
  stockQty: { fontFamily: FONTS.bold, fontSize: 18, color: COLORS.inkPrimary },
  priceMeta: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkMuted },
  marginMeta: { fontFamily: FONTS.medium, fontSize: 11, color: COLORS.inkSecondary },
  actionsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 2 },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  receiveBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
  },
  receiveBtnText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.accentInk },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.full,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.white,
  },
  stepText: { fontFamily: FONTS.bold, fontSize: 18, color: COLORS.primary },
  disabledBtn: { opacity: 0.4 },
  editDeleteRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  chipBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.canvasAlt,
  },
  chipBtnText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkPrimary },
  deleteBtn: { backgroundColor: COLORS.errorBg, borderColor: COLORS.errorBorder },
  deleteBtnText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.errorInk },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  modalCard: { gap: 12, backgroundColor: COLORS.white },
  modalTitle: { fontFamily: FONTS.bold, fontSize: 18, color: COLORS.inkPrimary },
  fieldLabel: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkSecondary },
  input: {
    minHeight: 42,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
    fontFamily: FONTS.regular,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  twoCol: { flexDirection: "row", gap: 10 },
  modalBtnRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  errorText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.errorInk },
});
