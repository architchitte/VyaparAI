import React, { useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isDemoEndpoint, useDemoData } from "@/api/client";
import { useApproveProposal, useProposeRestock, useRestock } from "@/api/hooks";
import type { RestockItem } from "@/api/types";
import { EditorialCard, ErrorBanner, SubScreenHeader } from "@/components/EditorialUI";
import {
  Amount,
  BilingualLabel,
  Chip,
  EmptyState,
  ErrorState,
  PrimaryButton,
  Skeleton,
  Tag,
  TextLink,
} from "@/components/FoundationUI";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  KiteIllustrationSvg,
  StoreIcon,
} from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";

export default function RestockScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, isHindi } = useTranslation();
  const { bumpDataVersion } = useApp();

  const restockQuery = useRestock();
  const proposeMutation = useProposeRestock();
  const approveMutation = useApproveProposal();

  const demoGlobal = useDemoData();
  const isDemo = demoGlobal || isDemoEndpoint("/restock");

  // Overrides keyed by itemId; unedited items fall back cleanly to suggestedQty.
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentSuppliers, setSentSuppliers] = useState<string[] | null>(null);

  const data = restockQuery.data;

  const getQty = (item: RestockItem): number => {
    return qtyOverrides[item.itemId] ?? item.suggestedQty;
  };

  const stepItemQty = (item: RestockItem, direction: -1 | 1) => {
    const step = Math.max(1, item.packSize || 1);
    const current = getQty(item);
    const next = Math.max(0, current + direction * step);
    setSubmitError(null);
    setQtyOverrides((prev) => ({ ...prev, [item.itemId]: next }));
  };

  const { supplierTotals, grandTotal, selectedItems, orderedSupplierNames } = useMemo(() => {
    if (!data) {
      return {
        supplierTotals: {} as Record<string, number>,
        grandTotal: 0,
        selectedItems: [] as { itemId: string; qty: number }[],
        orderedSupplierNames: [] as string[],
      };
    }

    const totals: Record<string, number> = {};
    const itemsToOrder: { itemId: string; qty: number }[] = [];
    const supNames: string[] = [];
    let grand = 0;

    for (const sup of data.suppliers) {
      let sub = 0;
      let hasItem = false;
      for (const item of sup.items) {
        const q = qtyOverrides[item.itemId] ?? item.suggestedQty;
        sub += q * item.unitCost;
        if (q > 0) {
          itemsToOrder.push({ itemId: item.itemId, qty: q });
          hasItem = true;
        }
      }
      totals[sup.supplierId] = sub;
      grand += sub;
      if (hasItem) {
        supNames.push(sup.name);
      }
    }

    return {
      supplierTotals: totals,
      grandTotal: grand,
      selectedItems: itemsToOrder,
      orderedSupplierNames: supNames,
    };
  }, [data, qtyOverrides]);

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
      await Promise.all(
        proposalIds.map((id) => approveMutation.mutateAsync({ id })),
      );
      bumpDataVersion();
      setSentSuppliers(orderedSupplierNames);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : t.restock.approveError);
    }
  };

  const isSubmitting = proposeMutation.isPending || approveMutation.isPending;
  const cashAvailable = data?.cashAvailable ?? 0;
  const overCash = grandTotal > cashAvailable;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={t.restock.title}
        subtitle={t.restock.subtitle}
        onBack={handleBack}
        right={isDemo ? <Chip label={t.home.demoDataBadge} tone="saffron" /> : undefined}
      />

      {sentSuppliers !== null ? (
        <View style={styles.successContainer}>
          <EditorialCard style={styles.successCard} borderColor={COLORS.successBorder}>
            <View style={styles.successIconBadge}>
              <CheckCircleIcon size={40} color={COLORS.moneyIn} />
            </View>
            <Text
              style={[
                styles.successTitle,
                { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
              ]}
            >
              {t.restock.orderSentTitle}
            </Text>
            <Text style={styles.successBody}>{t.restock.orderSentBody(sentSuppliers)}</Text>
            <View style={styles.supplierChipWrap}>
              {sentSuppliers.map((supName) => (
                <Chip key={supName} label={`${supName} ✓`} tone="green" />
              ))}
            </View>
            <PrimaryButton
              title={t.restock.doneBackHome}
              onPress={handleBack}
              style={{ marginTop: SPACING.sm }}
            />
          </EditorialCard>
        </View>
      ) : (
        <>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            refreshControl={
              <RefreshControl
                refreshing={restockQuery.isRefetching}
                onRefresh={() => void restockQuery.refetch()}
                tintColor={COLORS.primary}
              />
            }
          >
            {restockQuery.isLoading ? (
              <View style={{ gap: SPACING.md }}>
                <Skeleton height={96} />
                <Skeleton height={160} />
                <Skeleton height={160} />
              </View>
            ) : restockQuery.isError && !data ? (
              <ErrorState
                title={t.restock.loadError}
                detail={restockQuery.error instanceof Error ? restockQuery.error.message : undefined}
                onRetry={() => void restockQuery.refetch()}
              />
            ) : !data ? (
              <EmptyState title={t.restock.empty} />
            ) : (
              <>
                {/* Festival Saffron Banner */}
                {data.festival ? (
                  <EditorialCard style={styles.festivalBanner} borderColor={COLORS.saffron}>
                    <View style={styles.festivalRow}>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text
                          style={[
                            styles.festivalTitle,
                            { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold },
                          ]}
                        >
                          {t.restock.festivalSoon(data.festival.name, data.festival.daysLeft)}
                        </Text>
                        <Text style={styles.festivalSub}>
                          {t.restock.orderBy(data.festival.orderBy)}
                        </Text>
                      </View>
                      <KiteIllustrationSvg size={58} />
                    </View>
                  </EditorialCard>
                ) : (
                  <EditorialCard style={styles.noFestivalBanner}>
                    <Text style={styles.noFestivalText}>{t.restock.noFestivalBanner}</Text>
                  </EditorialCard>
                )}

                {/* Suppliers & Items */}
                {data.suppliers.length === 0 ? (
                  <EmptyState title={t.restock.empty} />
                ) : (
                  data.suppliers.map((supplier) => {
                    const subtotal = supplierTotals[supplier.supplierId] ?? supplier.subtotal;
                    return (
                      <View key={supplier.supplierId} style={styles.supplierGroup}>
                        <View style={styles.supplierHeader}>
                          <View style={styles.supplierNameRow}>
                            <StoreIcon size={18} color={COLORS.primary} />
                            <Text style={styles.supplierName}>{supplier.name}</Text>
                          </View>
                          <View style={styles.subtotalRow}>
                            <Text style={styles.subtotalLabel}>{t.restock.supplierSubtotal}:</Text>
                            <Amount value={subtotal} size={16} />
                          </View>
                        </View>

                        {supplier.items.map((item) => {
                          const qty = getQty(item);
                          const lineTotal = qty * item.unitCost;
                          return (
                            <EditorialCard key={item.itemId} style={styles.itemCard}>
                              <View style={styles.itemTopRow}>
                                <View style={{ flex: 1, gap: 2 }}>
                                  <Text style={styles.itemName}>{item.name}</Text>
                                  <Text style={styles.stockLine}>
                                    {t.restock.stockLine(item.currentStock, item.unit)}
                                  </Text>
                                </View>
                                <Amount value={lineTotal} size={17} />
                              </View>

                              <Text style={styles.reasonText}>{item.reason}</Text>

                              <View style={styles.itemBottomRow}>
                                <Text style={styles.unitRateText}>
                                  {t.restock.unitRate(
                                    formatINR(item.unitCost),
                                    item.unit,
                                    Math.max(1, item.packSize || 1),
                                  )}
                                </Text>

                                <View style={styles.stepper}>
                                  <Pressable
                                    onPress={() => stepItemQty(item, -1)}
                                    disabled={qty === 0}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Decrease ${item.name}`}
                                    style={[
                                      styles.stepBtn,
                                      qty === 0 && styles.stepBtnDisabled,
                                    ]}
                                  >
                                    <Text style={styles.stepBtnText}>−</Text>
                                  </Pressable>

                                  <Text style={styles.stepQtyText}>
                                    {qty} {item.unit}
                                  </Text>

                                  <Pressable
                                    onPress={() => stepItemQty(item, 1)}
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
                  })
                )}

                {/* Dead Stock Section */}
                {data.deadStock.length > 0 && (
                  <EditorialCard style={styles.deadStockCard} borderColor={COLORS.borderStrong}>
                    <BilingualLabel hi="मत मंगवाओ" en="Don't reorder" />
                    <View style={styles.deadStockList}>
                      {data.deadStock.map((dead) => (
                        <View key={dead.itemId} style={styles.deadRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.deadName}>{dead.name}</Text>
                            <Text style={styles.deadMeta}>
                              {t.restock.deadStockQty(dead.stock)}
                            </Text>
                          </View>
                          <Tag
                            label={t.restock.deadStockTag(dead.daysSinceLastSale)}
                            tone="neutral"
                          />
                        </View>
                      ))}
                    </View>
                  </EditorialCard>
                )}
              </>
            )}
          </ScrollView>

          {data && (
            <View
              style={[
                styles.footer,
                { paddingBottom: Math.max(insets.bottom, SPACING.md) },
              ]}
            >
              <View style={[styles.cashBar, overCash && styles.cashBarWarn]}>
                {overCash && <AlertTriangleIcon size={16} color={COLORS.errorInk} />}
                <Text style={[styles.cashBarText, overCash && styles.cashBarTextWarn]}>
                  {t.restock.cashCheck(formatINR(grandTotal), formatINR(cashAvailable))}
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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: SPACING.md,
    paddingBottom: 200,
    gap: SPACING.md,
  },
  festivalBanner: {
    backgroundColor: COLORS.accentSoft,
  },
  festivalRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  festivalTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: COLORS.accentInk,
  },
  festivalSub: {
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  noFestivalBanner: {
    backgroundColor: COLORS.canvasAlt,
  },
  noFestivalText: {
    fontFamily: FONTS.medium,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  supplierGroup: {
    gap: SPACING.sm,
  },
  supplierHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
    marginTop: 4,
  },
  supplierNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  supplierName: {
    fontFamily: FONTS.bold,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  subtotalRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  subtotalLabel: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  itemCard: {
    gap: 8,
  },
  itemTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  itemName: {
    fontFamily: FONTS.semibold,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  stockLine: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  reasonText: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkSecondary,
    backgroundColor: COLORS.canvasAlt,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  itemBottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 2,
  },
  unitRateText: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.inkMuted,
    flex: 1,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  stepBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    color: COLORS.primary,
    lineHeight: 22,
  },
  stepQtyText: {
    minWidth: 56,
    textAlign: "center",
    fontFamily: FONTS.bold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  deadStockCard: {
    backgroundColor: COLORS.canvasAlt,
    gap: 10,
  },
  deadStockList: {
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
    paddingTop: 10,
  },
  deadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  deadName: {
    fontFamily: FONTS.semibold,
    fontSize: 15,
    color: COLORS.inkSecondary,
  },
  deadMeta: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderDefault,
    paddingHorizontal: SPACING.md,
    paddingTop: 12,
    gap: 8,
  },
  cashBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.canvasAlt,
  },
  cashBarWarn: {
    backgroundColor: COLORS.errorBg,
    borderWidth: 1,
    borderColor: COLORS.errorBorder,
  },
  cashBarText: {
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  cashBarTextWarn: {
    color: COLORS.errorInk,
  },
  cashWarnNote: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.errorInk,
    textAlign: "center",
  },
  laterWrap: {
    alignItems: "center",
    paddingVertical: 4,
  },
  successContainer: {
    flex: 1,
    justifyContent: "center",
    padding: SPACING.lg,
  },
  successCard: {
    alignItems: "center",
    paddingVertical: SPACING.xl,
    paddingHorizontal: SPACING.lg,
    gap: SPACING.sm,
  },
  successIconBadge: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: COLORS.successBg,
    alignItems: "center",
    justifyContent: "center",
  },
  successTitle: {
    fontSize: 24,
    color: COLORS.successInk,
    textAlign: "center",
  },
  successBody: {
    fontFamily: FONTS.regular,
    fontSize: 15,
    lineHeight: 22,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  supplierChipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
    marginTop: 4,
  },
});
