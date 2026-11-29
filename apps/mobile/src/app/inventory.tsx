import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import type { PaymentLinkResponse, ProposalView, StockItem, StockResponse } from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SubScreenHeader,
} from "@/components/EditorialUI";
import {
  EmptyState,
  ErrorState,
  Skeleton,
  Snackbar,
} from "@/components/FoundationUI";
import { CheckCircleIcon, KiteIllustrationSvg, SearchIcon, StoreIcon } from "@/components/Icons";
import { PaymentLinkModal } from "@/components/PaymentLinkModal";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticLight, hapticSuccess } from "@/utils/haptics";

const StockSupplierSection = memo(function StockSupplierSection({
  supplier,
  items,
  qtys,
  itemsCountLabel,
  dailyRateFn,
  stockQtyFn,
  decreaseLabelFn,
  increaseLabelFn,
  onAdjustQty,
}: {
  supplier: string;
  items: StockItem[];
  qtys: Record<string, number>;
  itemsCountLabel: string;
  dailyRateFn: (avg: number, unit: string, mult: number | undefined, cover: number | null) => string;
  stockQtyFn: (qty: number, unit: string) => string;
  decreaseLabelFn: (name: string) => string;
  increaseLabelFn: (name: string) => string;
  onAdjustQty: (itemId: string, delta: number) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.supplierHeader}>
        <View style={styles.supplierTitleRow}>
          <StoreIcon size={18} color={COLORS.inkSecondary} />
          <Text style={styles.supplierName}>{supplier}</Text>
        </View>
        <Text style={styles.uppercaseLabel}>{itemsCountLabel}</Text>
      </View>

      <View style={{ gap: 10 }}>
        {items.map((item) => {
          const qty = qtys[item.itemId] ?? 0;
          const price = item.costPrice ?? 0;
          const lineTotal = qty * price;
          const mult = FESTIVAL_BOOSTS[item.category];
          return (
            <EditorialCard key={item.itemId} style={{ gap: 12 }}>
              <View style={styles.itemTopRow}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  <Text style={styles.itemFormula}>
                    {dailyRateFn(item.avgDailySales, item.unit, mult, item.daysOfCover)}
                  </Text>
                </View>
                <Text style={styles.stockMono}>{stockQtyFn(item.currentQty, item.unit)}</Text>
              </View>

              <View style={styles.itemBottomRow}>
                <View>
                  <Text style={styles.qtyBold}>
                    {qty} {item.unit}
                  </Text>
                  <Text style={styles.costSub}>
                    {formatINR(price)}/{item.unit} · {formatINR(lineTotal)}
                  </Text>
                </View>

                <View style={styles.stepperBtns}>
                  <Pressable
                    onPress={() => onAdjustQty(item.itemId, -1)}
                    accessibilityLabel={decreaseLabelFn(item.name)}
                    style={({ pressed }) => [styles.stepSquare, pressed && styles.pressedSurface]}
                  >
                    <Text style={styles.stepSymbol}>−</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onAdjustQty(item.itemId, 1)}
                    accessibilityLabel={increaseLabelFn(item.name)}
                    style={({ pressed }) => [styles.stepSquare, pressed && styles.pressedSurface]}
                  >
                    <Text style={styles.stepSymbol}>+</Text>
                  </Pressable>
                </View>
              </View>
            </EditorialCard>
          );
        })}
      </View>
    </View>
  );
});

const AllStockRow = memo(function AllStockRow({
  item,
  isFirst,
  isLast,
  deadStockLabel,
  subText,
}: {
  item: StockItem;
  isFirst: boolean;
  isLast: boolean;
  deadStockLabel: string;
  subText: string;
}) {
  return (
    <View
      style={[
        styles.allRow,
        CARD_SHADOW,
        {
          borderLeftWidth: 1,
          borderRightWidth: 1,
          borderColor: COLORS.borderDefault,
          backgroundColor: COLORS.white,
        },
        isFirst && {
          borderTopWidth: 1,
          borderTopLeftRadius: RADII.lg,
          borderTopRightRadius: RADII.lg,
        },
        isLast && {
          borderBottomWidth: 1,
          borderBottomLeftRadius: RADII.lg,
          borderBottomRightRadius: RADII.lg,
        },
        !isFirst && styles.subtleDivider,
      ]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Text style={styles.itemName}>{item.name}</Text>
          {item.deadStock && <EditorialBadge label={deadStockLabel} tone="warning" />}
        </View>
        <Text style={styles.itemFormula}>{subText}</Text>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={styles.qtyBold}>
          {item.currentQty} {item.unit}
        </Text>
        <Text style={styles.stockMono}>{formatINR(item.stockValue)}</Text>
      </View>
    </View>
  );
});

const FESTIVAL_BOOSTS: Record<string, number> = {
  til: 3,
  gud: 2.5,
  moongfali: 2.5,
  kite_thread: 4,
};

function recommendedOrderQty(item: StockItem): number {
  const mult = FESTIVAL_BOOSTS[item.category] ?? 1;
  const horizonDays = 7;
  const needed = Math.ceil(item.avgDailySales * mult * horizonDays - item.currentQty);
  return Math.max(5, needed);
}

export default function StockScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { dataVersion, bumpDataVersion } = useApp();
  const { t, isHindi } = useTranslation();

  const [tabMode, setTabMode] = useState<"restock" | "all">("restock");
  const [stockData, setStockData] = useState<StockResponse | null>(null);
  const [pendingRestock, setPendingRestock] = useState<ProposalView | null>(null);
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [orderPreviewOpen, setOrderPreviewOpen] = useState(false);
  const [snackbar, setSnackbar] = useState<string | null>(null);

  // Dead stock clearance offer link
  const [offerLink, setOfferLink] = useState<{ link: PaymentLinkResponse; title: string } | null>(null);
  const [creatingOfferFor, setCreatingOfferFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([
        api.stock(),
        api.listProposals({ type: "restock_order", status: "pending", limit: 5 }),
      ]);
      setStockData(s);
      const pending = p.proposals[0] ?? null;
      setPendingRestock(pending);

      const nextQtys: Record<string, number> = {};
      if (pending?.preview.items) {
        for (const line of pending.preview.items) {
          nextQtys[line.item_id] = line.qty;
        }
      } else {
        for (const item of s.items) {
          if (!item.deadStock && (item.category in FESTIVAL_BOOSTS || (item.daysOfCover !== null && item.daysOfCover <= 8))) {
            nextQtys[item.itemId] = recommendedOrderQty(item);
          }
        }
      }
      setQtys(nextQtys);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.stock.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.stock.loadError]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (dataVersion === 0) return;
    let active = true;
    Promise.all([
      api.stock(),
      api.listProposals({ type: "restock_order", status: "pending", limit: 5 }),
    ])
      .then(([s, p]) => {
        if (!active) return;
        setStockData(s);
        setPendingRestock(p.proposals[0] ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataVersion]);

  const restockItems = useMemo(() => {
    if (!stockData) return [];
    if (pendingRestock?.preview.items) {
      const ids = new Set(pendingRestock.preview.items.map((i) => i.item_id));
      return stockData.items.filter((i) => ids.has(i.itemId));
    }
    return stockData.items.filter(
      (i) => !i.deadStock && (i.category in FESTIVAL_BOOSTS || (i.daysOfCover !== null && i.daysOfCover <= 8)),
    );
  }, [stockData, pendingRestock]);

  const deadItems = useMemo(
    () => (stockData?.items ?? []).filter((i) => i.deadStock),
    [stockData],
  );

  const groupedBySupplier = useMemo(() => {
    const groups = new Map<string, StockItem[]>();
    for (const item of restockItems) {
      const sup = item.supplier?.name ?? t.stock.fallbackSupplier;
      const arr = groups.get(sup) ?? [];
      arr.push(item);
      groups.set(sup, arr);
    }
    return Array.from(groups.entries());
  }, [restockItems, t.stock.fallbackSupplier]);

  const totalOrderCost = useMemo(() => {
    return restockItems.reduce((sum, item) => {
      const q = qtys[item.itemId] ?? 0;
      return sum + q * (item.costPrice ?? 0);
    }, 0);
  }, [restockItems, qtys]);

  const totalInventoryValue = useMemo(
    () => (stockData?.items ?? []).reduce((s, i) => s + i.stockValue, 0),
    [stockData],
  );

  const adjustQty = useCallback((itemId: string, delta: number) => {
    hapticLight();
    setQtys((prev) => ({
      ...prev,
      [itemId]: Math.max(0, (prev[itemId] ?? 0) + delta),
    }));
  }, []);

  const handleOfferDeadStock = async (item: StockItem) => {
    setCreatingOfferFor(item.itemId);
    try {
      const discounted = Math.max(10, Math.round((item.sellPrice ?? item.costPrice ?? 100) * 0.85));
      const link = await api.createPaymentLink({
        amount: discounted,
        purpose: "offer",
        description: `Offer ${item.name}`.slice(0, 30),
      });
      setOfferLink({ link, title: t.stock.clearanceOfferTitle(item.name) });
    } catch (err) {
      setError(err instanceof Error ? err.message : t.stock.offerLinkError);
    } finally {
      setCreatingOfferFor(null);
    }
  };

  const handleApproveOrPreview = async () => {
    const activeLines = restockItems
      .map((item) => ({ item, qty: qtys[item.itemId] ?? 0 }))
      .filter((x) => x.qty > 0);
    if (activeLines.length === 0) {
      setError(t.stock.selectOneItemError);
      return;
    }

    if (pendingRestock) {
      setSubmitting(true);
      try {
        await api.approveProposal(pendingRestock.id, {
          items: activeLines.map((x) => ({ itemId: x.item.itemId, qty: x.qty })),
        });
        hapticSuccess();
        setSnackbar(t.stock.approvedSnackbar);
        bumpDataVersion();
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : t.stock.approveError);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setOrderPreviewOpen(true);
  };

  const buildOrderMessage = () => {
    const sections = groupedBySupplier
      .map(([supplier, items]) => {
        const lines = items
          .filter((i) => (qtys[i.itemId] ?? 0) > 0)
          .map((i) => `• ${i.name}: ${qtys[i.itemId]} ${i.unit}`);
        if (lines.length === 0) return "";
        return `*${supplier}*\n${lines.join("\n")}`;
      })
      .filter(Boolean);
    return `${t.stock.whatsappOrderHeader}\n\n${sections.join("\n\n")}\n\n${t.stock.whatsappOrderTotal(
      formatINR(totalOrderCost),
    )}`;
  };

  const filteredAllStock = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = stockData?.items ?? [];
    return q ? list.filter((i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)) : list;
  }, [stockData, search]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
        title={t.stock.title}
        right={
          <View style={styles.modeSwitch}>
            <Pressable
              onPress={() => setTabMode("restock")}
              style={[styles.modeBtn, tabMode === "restock" && styles.modeBtnActive]}
            >
              <Text style={[styles.modeText, tabMode === "restock" && styles.modeTextActive]}>
                {t.stock.modeRestock}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setTabMode("all")}
              style={[styles.modeBtn, tabMode === "all" && styles.modeBtnActive]}
            >
              <Text style={[styles.modeText, tabMode === "all" && styles.modeTextActive]}>
                {t.stock.modeAll(stockData?.items.length ?? 0)}
              </Text>
            </Pressable>
          </View>
        }
      />

      {loading && !stockData ? (
        <View style={styles.content}>
          <Skeleton height={110} />
          <Skeleton height={160} />
          <Skeleton height={160} />
        </View>
      ) : error && !stockData ? (
        <View style={styles.content}>
          <ErrorState
            title={t.stock.loadError}
            detail={error}
            onRetry={() => {
              setLoading(true);
              void load();
            }}
          />
        </View>
      ) : tabMode === "restock" ? (
        <FlatList
          data={groupedBySupplier}
          keyExtractor={([supplier]) => supplier}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
              tintColor={COLORS.inkPrimary}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: SPACING.md }}>
              {error && (
                <ErrorBanner
                  message={error}
                  onRetry={() => {
                    setRefreshing(true);
                    void load();
                  }}
                />
              )}

              <EditorialCard borderColor={COLORS.warningBorder} style={styles.festivalBanner}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text
                    style={[
                      styles.festivalTitle,
                      { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                    ]}
                  >
                    {t.stock.festivalTitle}
                  </Text>
                  <Text style={styles.festivalSerif}>{t.stock.festivalSubtitle}</Text>
                  <Text style={styles.festivalSub}>
                    {t.stock.festivalReadyCount(restockItems.length)}
                  </Text>
                </View>
                <KiteIllustrationSvg size={64} />
              </EditorialCard>
            </View>
          }
          ListEmptyComponent={<EmptyState title={t.stock.noItemsFound} />}
          renderItem={({ item: [supplier, items] }) => (
            <StockSupplierSection
              supplier={supplier}
              items={items}
              qtys={qtys}
              itemsCountLabel={t.stock.itemsCount(items.length)}
              dailyRateFn={t.stock.dailyRate}
              stockQtyFn={t.stock.stockQty}
              decreaseLabelFn={t.stock.decreaseQty}
              increaseLabelFn={t.stock.increaseQty}
              onAdjustQty={adjustQty}
            />
          )}
          ListFooterComponent={
            <View style={{ gap: SPACING.md }}>
              {deadItems.length > 0 && (
                <View style={{ gap: 8 }}>
                  <View>
                    <Text
                      style={[
                        styles.deadTitle,
                        { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                      ]}
                    >
                      {t.stock.deadStockTitle}
                    </Text>
                    <Text style={styles.uppercaseLabel}>
                      {t.stock.deadStockStuck(formatINR(stockData?.deadStockValue ?? 0))}
                    </Text>
                  </View>

                  <View style={[styles.deadList, CARD_SHADOW]}>
                    {deadItems.map((item, idx) => (
                      <View key={item.itemId} style={[styles.deadRow, idx > 0 && styles.deadDivider]}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.deadName}>{item.name}</Text>
                          <Text style={styles.deadSub}>
                            {t.stock.noSale30d(item.currentQty, item.unit, formatINR(item.stockValue))}
                          </Text>
                        </View>
                        <EditorialButton
                          title={t.stock.makeOffer}
                          variant="secondary"
                          loading={creatingOfferFor === item.itemId}
                          onPress={() => void handleOfferDeadStock(item)}
                          style={{ paddingHorizontal: 12 }}
                        />
                      </View>
                    ))}
                  </View>
                </View>
              )}

              <EditorialCard style={{ gap: 10 }}>
                <View style={styles.cashCheckBar}>
                  <Text style={styles.cashCheckText}>
                    {t.stock.orderSummaryBar(formatINR(totalOrderCost), formatINR(totalInventoryValue))}
                  </Text>
                  <CheckCircleIcon size={18} color={COLORS.successInk} />
                </View>

                <EditorialButton
                  title={pendingRestock ? t.stock.approveAndSend : t.stock.reviewAndSend}
                  loading={submitting}
                  onPress={() => void handleApproveOrPreview()}
                  style={{ width: "100%" }}
                />
              </EditorialCard>
            </View>
          }
        />
      ) : (
        <FlatList
          data={filteredAllStock}
          keyExtractor={(item) => item.itemId}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
              tintColor={COLORS.inkPrimary}
            />
          }
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {error && (
                <ErrorBanner
                  message={error}
                  onRetry={() => {
                    setRefreshing(true);
                    void load();
                  }}
                />
              )}
              <View style={styles.searchWrap}>
                <View style={styles.searchIcon}>
                  <SearchIcon size={18} color={COLORS.inkMuted} />
                </View>
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder={t.stock.searchPlaceholder}
                  placeholderTextColor={COLORS.inkMuted}
                  style={styles.searchInput}
                />
              </View>
            </View>
          }
          ListEmptyComponent={<EmptyState title={t.stock.noItemsFound} />}
          renderItem={({ item, index }) => (
            <AllStockRow
              item={item}
              isFirst={index === 0}
              isLast={index === filteredAllStock.length - 1}
              deadStockLabel={t.stock.deadStockBadge}
              subText={t.stock.allStockSub(
                item.supplier?.name ?? t.stock.defaultSupplier,
                item.avgDailySales,
                item.daysOfCover,
              )}
            />
          )}
        />
      )}

      {snackbar && <Snackbar message={snackbar} />}

      {/* Supplier Order Preview Sheet */}
      <Modal
        visible={orderPreviewOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setOrderPreviewOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12 }} borderColor={COLORS.inkPrimary}>
            <View style={styles.modalHeader}>
              <View>
                <Text
                  style={[
                    styles.festivalTitle,
                    { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                  ]}
                >
                  {t.stock.orderPreviewTitle}
                </Text>
                <Text style={styles.uppercaseLabel}>{t.stock.orderPreviewSub}</Text>
              </View>
              <Pressable onPress={() => setOrderPreviewOpen(false)} accessibilityLabel={t.common.close}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            <View style={styles.previewBox}>
              <Text style={styles.orderDraftText}>{buildOrderMessage()}</Text>
            </View>

            <EditorialButton
              title={t.stock.sendWhatsApp}
              onPress={async () => {
                const msg = buildOrderMessage();
                const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
                const canOpen = await Linking.canOpenURL(waUrl).catch(() => false);
                if (canOpen) await Linking.openURL(waUrl);
                else await Share.share({ message: msg });
                hapticSuccess();
                setOrderPreviewOpen(false);
                setSnackbar(t.stock.orderPreparedSnackbar);
              }}
            />
          </EditorialCard>
        </View>
      </Modal>

      <PaymentLinkModal
        link={offerLink?.link ?? null}
        customerName={offerLink?.title}
        onClose={() => setOfferLink(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  modeSwitch: {
    flexDirection: "row",
    padding: 3,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    gap: 2,
  },
  modeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.sm,
  },
  modeBtnActive: {
    backgroundColor: COLORS.inkPrimary,
  },
  modeText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  modeTextActive: {
    color: COLORS.white,
  },
  content: {
    padding: SPACING.md,
    paddingBottom: 36,
    gap: SPACING.md,
  },
  festivalBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  festivalTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 19,
    color: COLORS.inkPrimary,
  },
  festivalSerif: {
    fontFamily: FONTS.serifItalic,
    fontSize: 18,
    color: COLORS.warningInk,
  },
  festivalSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  supplierHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  supplierTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  supplierName: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  uppercaseLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.9,
    textTransform: "uppercase",
    color: COLORS.inkSecondary,
  },
  itemTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
  },
  itemName: {
    fontFamily: FONTS.semibold,
    fontSize: 17,
    color: COLORS.inkPrimary,
  },
  itemFormula: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  stockMono: {
    fontFamily: FONTS.mono,
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  itemBottomRow: {
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  qtyBold: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  costSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  stepperBtns: {
    flexDirection: "row",
    gap: 8,
  },
  stepSquare: {
    width: 44,
    height: 44,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: "center",
    justifyContent: "center",
  },
  stepSymbol: {
    fontFamily: FONTS.semibold,
    fontSize: 20,
    color: COLORS.inkPrimary,
  },
  pressedSurface: {
    backgroundColor: COLORS.canvasAlt,
  },
  deadTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 18,
    color: COLORS.inkSecondary,
  },
  deadList: {
    borderRadius: RADII.lg,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    overflow: "hidden",
  },
  deadRow: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  deadDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
  },
  deadName: {
    fontFamily: FONTS.medium,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  deadSub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  cashCheckBar: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.successBg,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cashCheckText: {
    flex: 1,
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.successInk,
  },
  searchWrap: {
    position: "relative",
    justifyContent: "center",
  },
  searchIcon: {
    position: "absolute",
    left: 14,
    zIndex: 1,
  },
  searchInput: {
    minHeight: 46,
    paddingLeft: 42,
    paddingRight: 14,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  allStockCard: {
    borderRadius: RADII.lg,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    overflow: "hidden",
  },
  allRow: {
    padding: SPACING.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  subtleDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  closeText: {
    fontSize: 18,
    color: COLORS.inkSecondary,
    paddingHorizontal: 6,
  },
  previewBox: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    padding: 12,
  },
  orderDraftText: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkPrimary,
  },
});
