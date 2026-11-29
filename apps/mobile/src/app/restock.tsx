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
  useApproveProposal,
  useInventory,
  usePreviewReceiveStock,
  useProposals,
  useProposeRestock,
  useReceiveRestock,
  useRestock,
  useRestockOrder,
  useVendors,
} from "@/api/hooks";
import type {
  InventoryItem,
  ProposalView,
  ReceivePricingPreview,
  RestockItem,
  RestockResponse,
} from "@/api/types";
import { EditorialCard, ErrorBanner, SubScreenHeader } from "@/components/EditorialUI";
import {
  Amount,
  BilingualLabel,
  Chip,
  EmptyState,
  ErrorState,
  PrimaryButton,
  SecondaryButton,
  Skeleton,
  Tag,
  TextLink,
} from "@/components/FoundationUI";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  KiteIllustrationSvg,
  SearchIcon,
  StoreIcon,
} from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticLight, hapticSuccess } from "@/utils/haptics";

type SupplierGroup = RestockResponse["suppliers"][number];
type RestockSectionFilter = "all" | "festive" | "database";

const RestockSupplierSection = memo(function RestockSupplierSection({
  supplier,
  subtotal,
  subtotalLabel,
  qtyOverrides,
  stockLineFn,
  unitRateFn,
  onStep,
}: {
  supplier: SupplierGroup;
  subtotal: number;
  subtotalLabel: string;
  qtyOverrides: Record<string, number>;
  stockLineFn: (currentStock: number, unit: string) => string;
  unitRateFn: (unitCost: string, unit: string, packSize: number) => string;
  onStep: (item: RestockItem, direction: -1 | 1) => void;
}) {
  return (
    <View style={styles.supplierGroup}>
      <View style={styles.supplierHeader}>
        <View style={styles.supplierNameRow}>
          <StoreIcon size={18} color={COLORS.primary} />
          <Text style={styles.supplierName}>{supplier.name}</Text>
        </View>
        <View style={styles.subtotalRow}>
          <Text style={styles.subtotalLabel}>{subtotalLabel}:</Text>
          <Amount value={subtotal} size={16} />
        </View>
      </View>

      {supplier.items.map((item) => {
        const qty = qtyOverrides[item.itemId] ?? item.suggestedQty;
        const lineTotal = qty * item.unitCost;
        return (
          <EditorialCard key={item.itemId} style={styles.itemCard}>
            <View style={styles.itemTopRow}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.itemName}>{item.name}</Text>
                <Text style={styles.stockLine}>{stockLineFn(item.currentStock, item.unit)}</Text>
              </View>
              <Amount value={lineTotal} size={17} />
            </View>

            <Text style={styles.reasonText}>{item.reason}</Text>

            <View style={styles.itemBottomRow}>
              <Text style={styles.unitRateText}>
                {unitRateFn(formatINR(item.unitCost), item.unit, Math.max(1, item.packSize || 1))}
              </Text>

              <View style={styles.stepper}>
                <Pressable
                  onPress={() => onStep(item, -1)}
                  disabled={qty === 0}
                  accessibilityRole="button"
                  accessibilityLabel={`Decrease ${item.name}`}
                  style={[styles.stepBtn, qty === 0 && styles.stepBtnDisabled]}
                >
                  <Text style={styles.stepBtnText}>−</Text>
                </Pressable>
                <Text style={styles.stepQtyText}>
                  {qty} {item.unit}
                </Text>
                <Pressable
                  onPress={() => onStep(item, 1)}
                  accessibilityRole="button"
                  accessibilityLabel={`Increase ${item.name}`}
                  style={styles.stepBtn}
                >
                  <Text style={styles.stepBtnText}>+</Text>
                </Pressable>
              </View>
            </View>
          </EditorialCard>
        );
      })}
    </View>
  );
});

type DeliveryLineState = {
  itemId: string;
  name: string;
  unit: string;
  qtyText: string;
  costText: string;
  applySuggested: boolean;
  pricing: ReceivePricingPreview | null;
};

export default function RestockScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { bumpDataVersion } = useApp();
  const { t, isHindi } = useTranslation();

  const restockQuery = useRestock();
  const inventoryQuery = useInventory();
  const vendorsQuery = useVendors();
  const sentOrdersQuery = useProposals({ type: "restock_order", status: "sent", limit: 20 });
  const proposeMutation = useProposeRestock();
  const approveMutation = useApproveProposal();
  const singleOrderMutation = useRestockOrder();
  const previewMutation = usePreviewReceiveStock();
  const receiveRestockMutation = useReceiveRestock();

  const [sectionFilter, setSectionFilter] = useState<RestockSectionFilter>("all");
  const [dbSearch, setDbSearch] = useState("");
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentSuppliers, setSentSuppliers] = useState<string[] | null>(null);

  // Delivery received modal for sent orders
  const [receivingProposal, setReceivingProposal] = useState<ProposalView | null>(null);
  const [deliveryLines, setDeliveryLines] = useState<DeliveryLineState[]>([]);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);

  // Modal for ordering DB items that do not have a default supplier
  const [manualItem, setManualItem] = useState<InventoryItem | null>(null);
  const [manualVendorId, setManualVendorId] = useState<string | null>(null);
  const [manualQty, setManualQty] = useState("10");
  const [manualError, setManualError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void restockQuery.refetch();
      void inventoryQuery.refetch();
      void sentOrdersQuery.refetch();
    }, [restockQuery, inventoryQuery, sentOrdersQuery]),
  );

  const sentOrders = sentOrdersQuery.data?.proposals ?? [];

  const data = restockQuery.data;
  const allDbItems = inventoryQuery.data?.items ?? [];
  const vendors = vendorsQuery.data?.vendors ?? [];

  const recommendedById = useMemo(() => {
    const map = new Map<string, { item: RestockItem; supplierName: string }>();
    for (const sup of data?.suppliers ?? []) {
      for (const it of sup.items) map.set(it.itemId, { item: it, supplierName: sup.name });
    }
    return map;
  }, [data]);

  const stepFestiveQty = useCallback((item: RestockItem, direction: -1 | 1) => {
    hapticLight();
    const step = Math.max(1, item.packSize || 1);
    setQtyOverrides((prev) => {
      const current = prev[item.itemId] ?? item.suggestedQty;
      const next = Math.max(0, current + direction * step);
      return { ...prev, [item.itemId]: next };
    });
  }, []);

  const stepDbQty = useCallback(
    (item: InventoryItem, direction: -1 | 1) => {
      hapticLight();
      const step = Math.max(1, item.packSize || 1);
      const rec = recommendedById.get(item.id)?.item.suggestedQty ?? 0;
      setQtyOverrides((prev) => {
        const current = prev[item.id] ?? rec;
        const next = Math.max(0, current + direction * step);
        return { ...prev, [item.id]: next };
      });
    },
    [recommendedById],
  );

  const filteredDbItems = useMemo(() => {
    const q = dbSearch.trim().toLowerCase();
    return allDbItems.filter(
      (i) => !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q) || (i.vendorName ?? "").toLowerCase().includes(q),
    );
  }, [allDbItems, dbSearch]);

  const { supplierTotals, grandTotal, selectedItems, orderedSupplierNames } = useMemo(() => {
    const totals: Record<string, number> = {};
    const itemsToOrder: { itemId: string; qty: number }[] = [];
    const supNames = new Set<string>();
    let grand = 0;

    for (const item of allDbItems) {
      if (!item.vendorId) continue;
      const rec = recommendedById.get(item.id)?.item;
      const q = qtyOverrides[item.id] ?? rec?.suggestedQty ?? 0;
      if (q <= 0) continue;
      const cost = rec?.unitCost ?? item.costPrice ?? 0;
      const lineTotal = q * cost;
      itemsToOrder.push({ itemId: item.id, qty: q });
      grand += lineTotal;
      totals[item.vendorId] = (totals[item.vendorId] ?? 0) + lineTotal;
      if (item.vendorName) supNames.add(item.vendorName);
    }

    // Also count any recommended items not yet in allDbItems (fallback)
    for (const sup of data?.suppliers ?? []) {
      for (const item of sup.items) {
        if (allDbItems.some((dbIt) => dbIt.id === item.itemId)) continue;
        const q = qtyOverrides[item.itemId] ?? item.suggestedQty;
        if (q <= 0) continue;
        const lineTotal = q * item.unitCost;
        itemsToOrder.push({ itemId: item.itemId, qty: q });
        grand += lineTotal;
        totals[sup.supplierId] = (totals[sup.supplierId] ?? 0) + lineTotal;
        supNames.add(sup.name);
      }
    }

    return {
      supplierTotals: totals,
      grandTotal: grand,
      selectedItems: itemsToOrder,
      orderedSupplierNames: [...supNames],
    };
  }, [allDbItems, data, recommendedById, qtyOverrides]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  };

  const handleApproveOrder = async () => {
    if (selectedItems.length === 0) {
      setSubmitError(t.restock.selectOneItemError);
      return;
    }
    setSubmitError(null);
    try {
      const { proposalIds } = await proposeMutation.mutateAsync(selectedItems);
      await Promise.all(proposalIds.map((id) => approveMutation.mutateAsync({ id })));
      hapticSuccess();
      bumpDataVersion();
      setSentSuppliers(orderedSupplierNames);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t.restock.approveError);
    }
  };

  const handleManualVendorOrder = async () => {
    if (!manualItem || !manualVendorId) {
      setManualError(isHindi ? "सप्लायर चुनें" : "Select a supplier");
      return;
    }
    const qty = Number(manualQty);
    if (!(qty > 0)) {
      setManualError(isHindi ? "सही मात्रा लिखें" : "Enter valid quantity");
      return;
    }
    setManualError(null);
    try {
      const out = await singleOrderMutation.mutateAsync({
        vendorId: manualVendorId,
        itemId: manualItem.id,
        qty,
      });
      hapticSuccess();
      bumpDataVersion();
      setManualItem(null);
      setSentSuppliers([out.supplierName]);
    } catch (err) {
      setManualError(err instanceof Error ? err.message : t.restock.approveError);
    }
  };

  const selectAllLowStock = () => {
    hapticLight();
    setQtyOverrides((prev) => {
      const next = { ...prev };
      for (const item of allDbItems) {
        if (item.vendorId && item.status === "low" && (next[item.id] ?? 0) === 0) {
          const pack = Math.max(1, item.packSize || 1);
          next[item.id] = Math.max(pack, Math.ceil(Math.max(item.dailyAvg * 7, pack) / pack) * pack);
        }
      }
      return next;
    });
  };

  const openDeliveryModal = (p: ProposalView) => {
    const items = p.preview.items ?? [];
    const initial: DeliveryLineState[] = items.map((it) => {
      const inv = allDbItems.find((x) => x.id === it.item_id);
      const baseCost = it.unit_cost ?? inv?.lastCost ?? inv?.costPrice ?? 0;
      return {
        itemId: it.item_id,
        name: it.name,
        unit: it.unit ?? inv?.unit ?? "",
        qtyText: String(it.qty),
        costText: baseCost > 0 ? String(baseCost) : "0",
        applySuggested: false,
        pricing: null,
      };
    });
    setDeliveryLines(initial);
    setDeliveryError(null);
    setReceivingProposal(p);
    for (const line of initial) {
      const q = Number(line.qtyText);
      const c = Number(line.costText);
      if (q > 0 && Number.isFinite(c) && c >= 0) {
        previewMutation
          .mutateAsync({ itemId: line.itemId, qty: q, unitCost: c, vendorId: p.supplier?.id ?? null })
          .then((res) => {
            setDeliveryLines((prev) =>
              prev.map((x) =>
                x.itemId === line.itemId
                  ? {
                      ...x,
                      pricing: res.pricing,
                      applySuggested: res.pricing.flags.marginDrop && res.pricing.suggestedSellPrice !== null,
                    }
                  : x,
              ),
            );
          })
          .catch(() => {});
      }
    }
  };

  const updateDeliveryLine = (itemId: string, field: "qtyText" | "costText", value: string) => {
    setDeliveryLines((prev) => {
      const next = prev.map((x) => (x.itemId === itemId ? { ...x, [field]: value } : x));
      const target = next.find((x) => x.itemId === itemId);
      if (target) {
        const q = Number(target.qtyText);
        const c = Number(target.costText);
        if (q > 0 && Number.isFinite(c) && c >= 0 && receivingProposal) {
          previewMutation
            .mutateAsync({ itemId, qty: q, unitCost: c, vendorId: receivingProposal.supplier?.id ?? null })
            .then((res) => {
              setDeliveryLines((curr) =>
                curr.map((x) =>
                  x.itemId === itemId
                    ? {
                        ...x,
                        pricing: res.pricing,
                        applySuggested: res.pricing.flags.marginDrop && res.pricing.suggestedSellPrice !== null,
                      }
                    : x,
                ),
              );
            })
            .catch(() => {});
        }
      }
      return next;
    });
  };

  const submitDeliveryReceived = async () => {
    if (!receivingProposal) return;
    const payload: Array<{ itemId: string; qty?: number; unitCost?: number; newSellPrice?: number }> = [];
    for (const line of deliveryLines) {
      const q = Number(line.qtyText);
      const c = Number(line.costText);
      if (!(q > 0)) {
        setDeliveryError(isHindi ? `${line.name} की सही मात्रा लिखें` : `Enter valid quantity for ${line.name}`);
        return;
      }
      if (!Number.isFinite(c) || c < 0) {
        setDeliveryError(isHindi ? `${line.name} का सही खरीद भाव लिखें` : `Enter valid rate for ${line.name}`);
        return;
      }
      const newSell =
        line.applySuggested && line.pricing?.suggestedSellPrice !== null && line.pricing?.suggestedSellPrice !== undefined
          ? line.pricing.suggestedSellPrice
          : undefined;
      payload.push({
        itemId: line.itemId,
        qty: q,
        unitCost: c,
        ...(newSell !== undefined ? { newSellPrice: newSell } : {}),
      });
    }
    setDeliveryError(null);
    try {
      await receiveRestockMutation.mutateAsync({ id: receivingProposal.id, items: payload });
      hapticSuccess();
      bumpDataVersion();
      setReceivingProposal(null);
      void sentOrdersQuery.refetch();
      void restockQuery.refetch();
    } catch (err) {
      setDeliveryError(err instanceof Error ? err.message : "Failed to mark order received");
    }
  };

  const isSubmitting = proposeMutation.isPending || approveMutation.isPending;
  const cashAvailable = data?.cashAvailable ?? 0;
  const overCash = grandTotal > cashAvailable;
  const showFestive = sectionFilter === "all" || sectionFilter === "festive";
  const showAllDb = sectionFilter === "all" || sectionFilter === "database";

  const listHeader = (
    <View style={{ gap: SPACING.md }}>
      {/* Sent orders pending delivery */}
      {sentOrders.length > 0 && (
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 8, backgroundColor: COLORS.canvasAlt }}>
          <Text style={styles.sentHead}>
            {isHindi ? `भेजे गए ऑर्डर (${sentOrders.length}) — माल मिलने पर दर्ज करें` : `Sent Orders (${sentOrders.length}) — Mark Received`}
          </Text>
          {sentOrders.map((ord) => (
            <View key={ord.id} style={styles.sentRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemName}>{ord.supplier?.name ?? ord.title}</Text>
                <Text style={styles.stockLine}>
                  {(ord.preview.items ?? []).map((x) => `${x.qty} ${x.unit ?? ""} ${x.name}`).join(", ")}
                </Text>
              </View>
              <Pressable onPress={() => openDeliveryModal(ord)} style={styles.receiveActionBtn}>
                <Text style={styles.receiveActionText}>{isHindi ? "माल मिला ✓" : "Mark Received"}</Text>
              </Pressable>
            </View>
          ))}
        </EditorialCard>
      )}
      {/* Section switcher: Festive & Smart vs All DB Items */}
      <View style={styles.segmentRow}>
        {([
          ["all", isHindi ? "दोनों / All" : "Festive + All DB"],
          ["festive", isHindi ? "त्यौहार सुझाव" : "Festive Section"],
          ["database", isHindi ? `सभी आइटम (${allDbItems.length})` : `All DB Items (${allDbItems.length})`],
        ] as const).map(([key, label]) => (
          <Pressable
            key={key}
            onPress={() => setSectionFilter(key)}
            style={[styles.segmentBtn, sectionFilter === key && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentText, sectionFilter === key && styles.segmentTextActive]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      {showFestive && data && (
        <View style={{ gap: SPACING.sm }}>
          <BilingualLabel hi="खंड 1: त्यौहार एवं स्मार्ट रीस्टॉक" en="Section 1: Festive & Recommended Restock" />
          {data.festival ? (
            <EditorialCard style={styles.festivalBanner} borderColor={COLORS.saffron}>
              <View style={styles.festivalRow}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[styles.festivalTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                    {t.restock.festivalSoon(data.festival.name, data.festival.daysLeft)}
                  </Text>
                  <Text style={styles.festivalSub}>{t.restock.orderBy(data.festival.orderBy)}</Text>
                </View>
                <KiteIllustrationSvg size={58} />
              </View>
            </EditorialCard>
          ) : (
            <EditorialCard style={styles.noFestivalBanner}>
              <Text style={styles.noFestivalText}>{t.restock.noFestivalBanner}</Text>
            </EditorialCard>
          )}
        </View>
      )}
    </View>
  );

  const listFooter = (
    <View style={{ gap: SPACING.md, marginTop: SPACING.xs }}>
      {showFestive && data && data.deadStock.length > 0 && (
        <EditorialCard style={styles.deadStockCard} borderColor={COLORS.borderStrong}>
          <BilingualLabel hi="मत मंगवाओ" en="Don't reorder" />
          <View style={styles.deadStockList}>
            {data.deadStock.map((dead) => (
              <View key={dead.itemId} style={styles.deadRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.deadName}>{dead.name}</Text>
                  <Text style={styles.deadMeta}>{t.restock.deadStockQty(dead.stock)}</Text>
                </View>
                <Tag label={t.restock.deadStockTag(dead.daysSinceLastSale)} tone="neutral" />
              </View>
            ))}
          </View>
        </EditorialCard>
      )}

      {showAllDb && (
        <View style={{ gap: SPACING.sm }}>
          <View style={styles.dbSectionHead}>
            <View style={{ flex: 1 }}>
              <BilingualLabel
                hi="खंड 2: डेटाबेस के सभी आइटम"
                en="Section 2: All Database Items"
              />
            </View>
            <Pressable onPress={selectAllLowStock} style={styles.quickSelectBtn}>
              <Text style={styles.quickSelectText}>
                {isHindi ? "+ कम स्टॉक भरें" : "+ Fill Low Stock"}
              </Text>
            </Pressable>
          </View>

          <View style={styles.searchWrap}>
            <SearchIcon size={18} color={COLORS.inkMuted} />
            <TextInput
              value={dbSearch}
              onChangeText={setDbSearch}
              placeholder={isHindi ? "डेटाबेस से कोई भी आइटम चुनें…" : "Search any item in database…"}
              placeholderTextColor={COLORS.inkMuted}
              style={styles.searchInput}
            />
          </View>

          {filteredDbItems.length === 0 ? (
            <EmptyState title={isHindi ? "कोई आइटम नहीं मिला" : "No database items found"} />
          ) : (
            filteredDbItems.map((item) => {
              const rec = recommendedById.get(item.id)?.item;
              const qty = qtyOverrides[item.id] ?? rec?.suggestedQty ?? 0;
              const lineTotal = qty * (rec?.unitCost ?? item.costPrice ?? 0);
              const statusTone = item.status === "low" ? "red" : item.status === "dead" ? "saffron" : "neutral";

              return (
                <EditorialCard key={item.id} style={styles.itemCard} borderColor={qty > 0 ? COLORS.primary : COLORS.borderDefault}>
                  <View style={styles.itemTopRow}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Text style={styles.itemName}>{item.name}</Text>
                        {item.status !== "ok" && (
                          <Chip tone={statusTone} label={item.status === "low" ? (isHindi ? "कम" : "Low") : (isHindi ? "धीमा" : "Dead")} />
                        )}
                        {rec && <Chip tone="green" label={isHindi ? "त्यौहार सुझाव" : "Festive"} />}
                      </View>
                      <Text style={styles.stockLine}>
                        {isHindi ? "मौजूदा" : "In stock"}: {item.stock} {item.unit} ·{" "}
                        {item.vendorName ?? (isHindi ? "कोई डिफ़ॉल्ट सप्लायर नहीं" : "No default vendor")}
                      </Text>
                    </View>
                    {qty > 0 && <Amount value={lineTotal} size={16} />}
                  </View>

                  <View style={styles.itemBottomRow}>
                    <Text style={styles.unitRateText}>
                      {t.restock.unitRate(formatINR(item.costPrice ?? 0), item.unit, Math.max(1, item.packSize || 1))}
                    </Text>

                    {item.vendorId ? (
                      <View style={styles.stepper}>
                        <Pressable
                          onPress={() => stepDbQty(item, -1)}
                          disabled={qty === 0}
                          style={[styles.stepBtn, qty === 0 && styles.stepBtnDisabled]}
                        >
                          <Text style={styles.stepBtnText}>−</Text>
                        </Pressable>
                        <Text style={styles.stepQtyText}>
                          {qty} {item.unit}
                        </Text>
                        <Pressable onPress={() => stepDbQty(item, 1)} style={styles.stepBtn}>
                          <Text style={styles.stepBtnText}>+</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <SecondaryButton
                        title={isHindi ? "सप्लायर से मँगवाएँ" : "Order via Vendor"}
                        onPress={() => {
                          setManualError(null);
                          setManualVendorId(vendors[0]?.id ?? null);
                          setManualQty(String(Math.max(1, item.packSize || 1) * 5));
                          setManualItem(item);
                        }}
                        style={{ paddingHorizontal: 12, minHeight: 38, width: "auto" }}
                      />
                    )}
                  </View>
                </EditorialCard>
              );
            })
          )}
        </View>
      )}
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.restock.title}
        subtitle={t.restock.subtitle}
        onBack={handleBack}
        right={
          <Pressable onPress={() => router.push("/inventory")} style={styles.inventoryLinkBtn}>
            <Text style={styles.inventoryLinkText}>{isHindi ? "इन्वेंटरी →" : "Inventory →"}</Text>
          </Pressable>
        }
      />

      {sentSuppliers !== null ? (
        <View style={styles.successContainer}>
          <EditorialCard style={styles.successCard} borderColor={COLORS.successBorder}>
            <View style={styles.successIconBadge}>
              <CheckCircleIcon size={40} color={COLORS.moneyIn} />
            </View>
            <Text style={[styles.successTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
              {t.restock.orderSentTitle}
            </Text>
            <Text style={styles.successBody}>{t.restock.orderSentBody(sentSuppliers)}</Text>
            <View style={styles.supplierChipWrap}>
              {sentSuppliers.map((supName) => (
                <Chip key={supName} label={`${supName} ✓`} tone="green" />
              ))}
            </View>
            <PrimaryButton title={t.restock.doneBackHome} onPress={handleBack} style={{ marginTop: SPACING.sm }} />
          </EditorialCard>
        </View>
      ) : (
        <>
          {(restockQuery.isLoading || inventoryQuery.isLoading) && !data ? (
            <View style={styles.content}>
              <Skeleton height={96} />
              <Skeleton height={160} />
              <Skeleton height={160} />
            </View>
          ) : restockQuery.isError && !data ? (
            <View style={styles.content}>
              <ErrorState
                title={t.restock.loadError}
                detail={restockQuery.error instanceof Error ? restockQuery.error.message : undefined}
                onRetry={() => {
                  void restockQuery.refetch();
                  void inventoryQuery.refetch();
                }}
              />
            </View>
          ) : !data ? (
            <View style={styles.content}>
              <EmptyState title={t.restock.empty} />
            </View>
          ) : (
            <FlatList
              data={showFestive ? data.suppliers : []}
              keyExtractor={(item) => item.supplierId}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              refreshControl={
                <RefreshControl
                  refreshing={restockQuery.isRefetching || inventoryQuery.isRefetching}
                  onRefresh={() => {
                    void restockQuery.refetch();
                    void inventoryQuery.refetch();
                  }}
                  tintColor={COLORS.primary}
                />
              }
              ListHeaderComponent={listHeader}
              ListFooterComponent={listFooter}
              ListEmptyComponent={
                showFestive ? <EmptyState title={t.restock.empty} /> : undefined
              }
              renderItem={({ item }) => (
                <RestockSupplierSection
                  supplier={item}
                  subtotal={supplierTotals[item.supplierId] ?? item.subtotal}
                  subtotalLabel={t.restock.supplierSubtotal}
                  qtyOverrides={qtyOverrides}
                  stockLineFn={t.restock.stockLine}
                  unitRateFn={t.restock.unitRate}
                  onStep={stepFestiveQty}
                />
              )}
            />
          )}

          {data && (
            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, SPACING.md) }]}>
              <View style={[styles.cashBar, overCash && styles.cashBarWarn]}>
                {overCash && <AlertTriangleIcon size={16} color={COLORS.errorInk} />}
                <Text style={[styles.cashBarText, overCash && styles.cashBarTextWarn]}>
                  {t.restock.cashCheck(formatINR(grandTotal), formatINR(cashAvailable))}
                  {selectedItems.length > 0 ? ` · ${selectedItems.length} items` : ""}
                </Text>
              </View>
              {overCash && <Text style={styles.cashWarnNote}>{t.restock.cashOverWarning}</Text>}
              {submitError && <ErrorBanner message={submitError} />}
              <PrimaryButton
                title={t.restock.approveAndSend}
                disabled={selectedItems.length === 0}
                loading={isSubmitting}
                onPress={() => void handleApproveOrder()}
              />
              <View style={styles.laterWrap}>
                <TextLink title={t.restock.saveForLater} onPress={handleBack} />
              </View>
            </View>
          )}
        </>
      )}

      {/* Order vendor-less DB item modal */}
      <Modal visible={Boolean(manualItem)} transparent animationType="fade" onRequestClose={() => setManualItem(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12, backgroundColor: COLORS.white }} borderColor={COLORS.inkPrimary}>
            <Text style={styles.supplierName}>
              {isHindi ? "सप्लायर से ऑर्डर करें" : "Order from Vendor"} — {manualItem?.name}
            </Text>
            <View style={{ gap: 6 }}>
              <Text style={styles.stockLine}>{isHindi ? "सप्लायर चुनें" : "Pick supplier"}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {vendors.map((v) => (
                  <Pressable
                    key={v.id}
                    onPress={() => setManualVendorId(v.id)}
                    style={[styles.segmentBtn, manualVendorId === v.id && styles.segmentBtnActive, { flex: 0, paddingHorizontal: 12 }]}
                  >
                    <Text style={[styles.segmentText, manualVendorId === v.id && styles.segmentTextActive]}>{v.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View style={{ gap: 4 }}>
              <Text style={styles.stockLine}>
                {isHindi ? `मात्रा (${manualItem?.unit ?? ""})` : `Quantity (${manualItem?.unit ?? ""})`}
              </Text>
              <TextInput
                value={manualQty}
                onChangeText={setManualQty}
                keyboardType="numeric"
                style={styles.modalInput}
              />
            </View>
            {manualError && <Text style={styles.cashWarnNote}>{manualError}</Text>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <SecondaryButton title={isHindi ? "रद्द करें" : "Cancel"} onPress={() => setManualItem(null)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={isHindi ? "ऑर्डर भेजें" : "Send Order"}
                loading={singleOrderMutation.isPending}
                onPress={() => void handleManualVendorOrder()}
                style={{ flex: 1.3, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {/* Delivery Received (Sent Restock Order) Modal with actual unitCost */}
      <Modal visible={Boolean(receivingProposal)} transparent animationType="slide" onRequestClose={() => setReceivingProposal(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12, backgroundColor: COLORS.white }} borderColor={COLORS.inkPrimary}>
            <Text style={styles.supplierName}>
              {isHindi ? "माल प्राप्त हुआ" : "Mark Delivery Received"} — {receivingProposal?.supplier?.name ?? ""}
            </Text>
            <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
              {deliveryLines.map((line) => (
                <View key={line.itemId} style={styles.deliveryLineCard}>
                  <Text style={styles.itemName}>{line.name}</Text>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={styles.stockLine}>{isHindi ? `मिली मात्रा (${line.unit})` : `Qty (${line.unit})`}</Text>
                      <TextInput
                        value={line.qtyText}
                        onChangeText={(v) => updateDeliveryLine(line.itemId, "qtyText", v)}
                        keyboardType="numeric"
                        style={styles.modalInput}
                      />
                    </View>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={styles.stockLine}>{isHindi ? `असली भाव (₹/${line.unit})` : `Actual Cost (₹/${line.unit})`}</Text>
                      <TextInput
                        value={line.costText}
                        onChangeText={(v) => updateDeliveryLine(line.itemId, "costText", v)}
                        keyboardType="numeric"
                        style={styles.modalInput}
                      />
                    </View>
                  </View>
                  {line.pricing && (
                    <View style={{ gap: 4 }}>
                      <Text style={styles.stockLine}>
                        {isHindi ? "औसत लागत" : "Avg cost"}: {formatINR(line.pricing.oldAvgCost)} → {formatINR(line.pricing.newAvgCost)}
                        {line.pricing.changePct !== 0 ? ` (${line.pricing.changePct > 0 ? "+" : ""}${line.pricing.changePct}%)` : ""}
                        {line.pricing.oldSellPrice !== null ? ` · Margin ${line.pricing.oldMarginPct}% → ${line.pricing.newMarginPct}%` : ""}
                      </Text>
                      {line.pricing.suggestedSellPrice !== null && line.pricing.suggestedSellPrice !== line.pricing.oldSellPrice && (
                        <Pressable
                          onPress={() =>
                            setDeliveryLines((prev) =>
                              prev.map((x) => (x.itemId === line.itemId ? { ...x, applySuggested: !x.applySuggested } : x)),
                            )
                          }
                          style={[styles.toggleDeliveryBtn, line.applySuggested && styles.toggleDeliveryBtnActive]}
                        >
                          <Text style={[styles.toggleDeliveryText, line.applySuggested && styles.toggleDeliveryTextActive]}>
                            {line.applySuggested
                              ? `✓ ${isHindi ? "बिक्री भाव बदलें" : "Update sell rate"} → ${formatINR(line.pricing.suggestedSellPrice)}`
                              : `${isHindi ? "सुझाव अपनाएँ" : "Apply suggested"} ${formatINR(line.pricing.suggestedSellPrice)}`}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              ))}
            </ScrollView>
            {deliveryError && <Text style={styles.cashWarnNote}>{deliveryError}</Text>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <SecondaryButton title={isHindi ? "रद्द करें" : "Cancel"} onPress={() => setReceivingProposal(null)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={isHindi ? "माल जोड़ें" : "Confirm Received"}
                loading={receiveRestockMutation.isPending}
                onPress={() => void submitDeliveryReceived()}
                style={{ flex: 1.4, width: "auto" }}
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
  content: { padding: SPACING.md, paddingBottom: 210, gap: SPACING.md },
  inventoryLinkBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.full,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  inventoryLinkText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkPrimary },
  segmentRow: { flexDirection: "row", gap: 6 },
  segmentBtn: {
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
  segmentBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  segmentText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkSecondary },
  segmentTextActive: { color: COLORS.white },
  dbSectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  quickSelectBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.full,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
  },
  quickSelectText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.accentInk },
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
  festivalBanner: { backgroundColor: COLORS.accentSoft },
  festivalRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  festivalTitle: { fontSize: 18, lineHeight: 24, color: COLORS.accentInk },
  festivalSub: { fontFamily: FONTS.semibold, fontSize: 14, color: COLORS.inkSecondary },
  noFestivalBanner: { backgroundColor: COLORS.canvasAlt },
  noFestivalText: { fontFamily: FONTS.medium, fontSize: 14, color: COLORS.inkSecondary },
  supplierGroup: { gap: SPACING.sm },
  supplierHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2, marginTop: 4 },
  supplierNameRow: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  supplierName: { fontFamily: FONTS.bold, fontSize: 16, color: COLORS.inkPrimary },
  subtotalRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  subtotalLabel: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkSecondary },
  itemCard: { gap: 8 },
  itemTopRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  itemName: { fontFamily: FONTS.semibold, fontSize: 16, color: COLORS.inkPrimary },
  stockLine: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkSecondary },
  reasonText: { fontFamily: FONTS.regular, fontSize: 13, lineHeight: 18, color: COLORS.inkSecondary, backgroundColor: COLORS.canvasAlt, borderRadius: RADII.sm, paddingHorizontal: 10, paddingVertical: 6 },
  itemBottomRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 2 },
  unitRateText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.inkMuted, flex: 1 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepBtn: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.white, alignItems: "center", justifyContent: "center" },
  stepBtnDisabled: { opacity: 0.4 },
  stepBtnText: { fontFamily: FONTS.bold, fontSize: 20, color: COLORS.primary, lineHeight: 22 },
  stepQtyText: { minWidth: 56, textAlign: "center", fontFamily: FONTS.bold, fontSize: 15, color: COLORS.inkPrimary },
  deadStockCard: { backgroundColor: COLORS.canvasAlt, gap: 10 },
  deadStockList: { gap: 10, borderTopWidth: 1, borderTopColor: COLORS.borderDefault, paddingTop: 10 },
  deadRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  deadName: { fontFamily: FONTS.semibold, fontSize: 15, color: COLORS.inkSecondary },
  deadMeta: { fontFamily: FONTS.regular, fontSize: 12, color: COLORS.inkMuted },
  footer: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: COLORS.white, borderTopWidth: 1, borderTopColor: COLORS.borderDefault, paddingHorizontal: SPACING.md, paddingTop: 12, gap: 8 },
  cashBar: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: RADII.sm, backgroundColor: COLORS.canvasAlt },
  cashBarWarn: { backgroundColor: COLORS.errorBg, borderWidth: 1, borderColor: COLORS.errorBorder },
  cashBarText: { fontFamily: FONTS.semibold, fontSize: 14, color: COLORS.inkPrimary },
  cashBarTextWarn: { color: COLORS.errorInk },
  cashWarnNote: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.errorInk, textAlign: "center" },
  laterWrap: { alignItems: "center", paddingVertical: 4 },
  successContainer: { flex: 1, justifyContent: "center", padding: SPACING.lg },
  successCard: { alignItems: "center", paddingVertical: SPACING.xl, paddingHorizontal: SPACING.lg, gap: SPACING.sm },
  successIconBadge: { width: 72, height: 72, borderRadius: 36, backgroundColor: COLORS.successBg, alignItems: "center", justifyContent: "center" },
  successTitle: { fontSize: 24, color: COLORS.successInk, textAlign: "center" },
  successBody: { fontFamily: FONTS.regular, fontSize: 15, lineHeight: 22, color: COLORS.inkSecondary, textAlign: "center" },
  supplierChipWrap: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 4 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center", padding: SPACING.md },
  modalCard: { backgroundColor: COLORS.white },
  modalInput: { minHeight: 42, borderRadius: RADII.md, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.white, paddingHorizontal: 10, fontFamily: FONTS.regular, fontSize: 15, color: COLORS.inkPrimary },
  sentHead: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.primary },
  sentRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 6, borderTopWidth: 1, borderTopColor: COLORS.borderDefault },
  receiveActionBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: RADII.md, backgroundColor: COLORS.primary },
  receiveActionText: { fontFamily: FONTS.bold, fontSize: 12, color: COLORS.white },
  deliveryLineCard: { padding: SPACING.sm, borderRadius: RADII.md, backgroundColor: COLORS.canvasAlt, borderWidth: 1, borderColor: COLORS.borderDefault, gap: 8 },
  toggleDeliveryBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADII.md, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.white, alignSelf: "flex-start" },
  toggleDeliveryBtnActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  toggleDeliveryText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkPrimary },
  toggleDeliveryTextActive: { color: COLORS.white },
});
