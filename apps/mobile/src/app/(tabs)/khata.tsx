import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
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
import { api } from "@/api/client";
import { queryKeys, useKhata } from "@/api/hooks";
import { queryClient } from "@/api/queryClient";
import type {
  CustomerCandidate,
  KhataCustomerDue,
  KhataOverview,
  PaymentLinkResponse,
} from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  TabHeader,
  UndoSnackbar,
} from "@/components/EditorialUI";
import { ChatBubbleIcon, SearchIcon } from "@/components/Icons";
import { PaymentLinkModal } from "@/components/PaymentLinkModal";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";

export default function KhataScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { dataVersion, bumpDataVersion } = useApp();
  const { t, isHindi } = useTranslation();

  const [sort, setSort] = useState<"oldest" | "highest">("oldest");
  const [search, setSearch] = useState("");
  const khataQuery = useKhata(sort, search);
  const [localOverview, setOverview] = useState<KhataOverview | null>(null);
  const overview = khataQuery.data ?? localOverview;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Payment link modal for row reminder
  const [activeLink, setActiveLink] = useState<{ link: PaymentLinkResponse; name: string } | null>(null);
  const [creatingLinkFor, setCreatingLinkFor] = useState<string | null>(null);

  // Overdue summary modal ("Remind all overdue")
  const [overdueOpen, setOverdueOpen] = useState(false);

  // Add entry modal
  const [addOpen, setAddOpen] = useState(false);
  const [custQuery, setCustQuery] = useState("");
  const [candidates, setCandidates] = useState<CustomerCandidate[]>([]);
  const [selectedCust, setSelectedCust] = useState<CustomerCandidate | null>(null);
  const [newCustMode, setNewCustMode] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [entryType, setEntryType] = useState<"credit" | "payment">("credit");
  const [entryAmount, setEntryAmount] = useState("");
  const [entryNote, setEntryNote] = useState("");
  const [savingEntry, setSavingEntry] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Undo snackbar after adding entry
  const [undoBanner, setUndoBanner] = useState<{ entryId: string; message: string } | null>(null);
  const [undoing, setUndoing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const data = await queryClient.fetchQuery({ queryKey: queryKeys.khata(sort, search), queryFn: () => api.khataOverview(sort, search), staleTime: 0 });
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khata.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [sort, search, t.khata.loadError]);

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void load(false);
    }, 180);
    return () => clearTimeout(t);
  }, [sort, search, dataVersion, load]);

  useEffect(() => {
    if (!addOpen || newCustMode) return;
    const q = custQuery.trim();
    if (!q) return;
    const timer = setTimeout(() => {
      api
        .searchCustomers(q)
        .then((res) => setCandidates(res.candidates))
        .catch(() => setCandidates([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [custQuery, addOpen, newCustMode]);

  const handleSendReminderLink = async (customer: KhataCustomerDue) => {
    setCreatingLinkFor(customer.customerId);
    try {
      const link = await api.createPaymentLink({
        amount: customer.balance,
        purpose: "udhaar",
        description: `Udhaar ${customer.name}`.slice(0, 30),
        customerId: customer.customerId,
      });
      setOverdueOpen(false);
      setActiveLink({ link, name: customer.name });
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khata.linkError);
    } finally {
      setCreatingLinkFor(null);
    }
  };

  const resetAddForm = () => {
    setCustQuery("");
    setCandidates([]);
    setSelectedCust(null);
    setNewCustMode(false);
    setNewCustName("");
    setNewCustPhone("");
    setEntryType("credit");
    setEntryAmount("");
    setEntryNote("");
    setFormError(null);
  };

  const handleSaveEntry = async () => {
    setFormError(null);
    const amt = Number(entryAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError(t.common.invalidPositiveAmount);
      return;
    }

    setSavingEntry(true);
    try {
      let customerId = selectedCust?.customerId;
      let customerName = selectedCust?.name ?? "";

      if (newCustMode) {
        if (!newCustName.trim()) {
          setFormError(t.khata.enterCustomerName);
          setSavingEntry(false);
          return;
        }
        const created = await api.createCustomer({
          name: newCustName.trim(),
          ...(newCustPhone.trim() ? { phone: newCustPhone.trim() } : {}),
          language: "hi",
        });
        customerId = created.id;
        customerName = created.name;
      }

      if (!customerId) {
        setFormError(t.khata.selectCustomer);
        setSavingEntry(false);
        return;
      }

      const res = await api.createKhataEntry({
        customerId,
        type: entryType,
        amount: amt,
        note: entryNote.trim() || t.khata.defaultEntryNote(entryType, formatINR(amt)),
        source: "manual",
      });

      setAddOpen(false);
      resetAddForm();
      setUndoBanner({
        entryId: res.entry.id,
        message: t.khata.entrySnackbar(entryType, formatINR(amt), customerName || res.customerName),
      });
      bumpDataVersion();
      await load(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t.khata.saveError);
    } finally {
      setSavingEntry(false);
    }
  };

  const handleUndo = async () => {
    if (!undoBanner) return;
    setUndoing(true);
    try {
      await api.undoKhataEntry(undoBanner.entryId);
      setUndoBanner(null);
      bumpDataVersion();
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.undoFailed);
    } finally {
      setUndoing(false);
    }
  };

  const overdueCustomers = (overview?.customers ?? []).filter((c) => c.isOld);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <TabHeader
        title={t.khata.title}
        right={
          <EditorialButton
            title={t.khata.addEntry}
            onPress={() => {
              resetAddForm();
              setAddOpen(true);
            }}
            style={styles.headerAddBtn}
          />
        }
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={COLORS.inkPrimary} />
        }
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {error && <ErrorBanner message={error} onRetry={() => void load(true)} />}

        {/* Summary Card */}
        <EditorialCard>
          <View style={styles.summaryTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {t.khata.totalDueTitle}
              </Text>
              <Text style={styles.uppercaseLabel}>{t.khata.totalDueSubtitle}</Text>
            </View>
            <Pressable
              onPress={() => setOverdueOpen(true)}
              style={({ pressed }) => [styles.remindAllBtn, pressed && styles.pressedSurface]}
            >
              <Text style={styles.remindAllText}>{t.khata.remindAllOverdue}</Text>
            </Pressable>
          </View>

          <Text style={styles.totalDueValue}>
            {loading && !overview ? t.common.loadingAmount : formatINR(overview?.totalDue ?? 0)}
          </Text>

          <View style={styles.recoveredRow}>
            <Text style={styles.recoveredLabel}>{t.khata.recoveredThisMonth}</Text>
            <Text style={styles.recoveredValue}>{formatINR(overview?.recoveredThisMonth ?? 0)}</Text>
          </View>
        </EditorialCard>

        {/* Search Input */}
        <View style={styles.searchWrap}>
          <View style={styles.searchIcon}>
            <SearchIcon size={18} color={COLORS.inkMuted} />
          </View>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={t.khata.searchPlaceholder}
            placeholderTextColor={COLORS.inkMuted}
            style={styles.searchInput}
          />
        </View>

        {/* Segmented Control */}
        <View style={styles.segmentWrap}>
          <Pressable
            onPress={() => setSort("oldest")}
            style={[styles.segmentBtn, sort === "oldest" && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentText, sort === "oldest" && styles.segmentTextActive]}>
              {t.khata.sortOldest}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setSort("highest")}
            style={[styles.segmentBtn, sort === "highest" && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentText, sort === "highest" && styles.segmentTextActive]}>
              {t.khata.sortHighest}
            </Text>
          </Pressable>
        </View>

        {/* Customer Due List */}
        <View style={[styles.listCard, CARD_SHADOW]}>
          {overview?.customers && overview.customers.length > 0 ? (
            overview.customers.map((c, idx) => (
              <View key={c.customerId} style={[styles.customerRow, idx > 0 && styles.rowDivider]}>
                <Pressable
                  onPress={() => router.push({ pathname: "/customer/[id]", params: { id: c.customerId } })}
                  style={({ pressed }) => [styles.customerRowLeft, pressed && styles.pressedSurface]}
                >
                  <View style={styles.initialsBox}>
                    <Text style={styles.initialsText}>{c.initials}</Text>
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.nameBadgeRow}>
                      <Text style={styles.customerName} numberOfLines={1}>
                        {c.name}
                      </Text>
                      {c.isOld && <EditorialBadge label={t.khata.oldBadge} tone="warning" />}
                    </View>
                    <Text style={styles.daysText}>{t.khata.daysSince(c.daysOverdue)}</Text>
                  </View>
                </Pressable>

                <View style={styles.customerRowRight}>
                  <Text style={styles.dueAmount}>{formatINR(c.balance)}</Text>
                  <Pressable
                    onPress={() => void handleSendReminderLink(c)}
                    disabled={creatingLinkFor === c.customerId}
                    accessibilityLabel={t.khata.sendWaReminder(c.name)}
                    style={({ pressed }) => [styles.waBtn, pressed && styles.pressedSurface]}
                  >
                    {creatingLinkFor === c.customerId ? (
                      <ActivityIndicator size="small" color={COLORS.inkSecondary} />
                    ) : (
                      <ChatBubbleIcon size={18} color={COLORS.inkSecondary} />
                    )}
                  </Pressable>
                </View>
              </View>
            ))
          ) : (
            <View style={styles.emptyBox}>
              <Text style={styles.daysText}>
                {loading
                  ? t.khata.loading
                  : search
                    ? t.khata.noMatchingCustomers
                    : t.khata.allAccountsClear}
              </Text>
            </View>
          )}
        </View>
      </ScrollView>

      {undoBanner && <View style={{ position: "absolute", bottom: 48, left: 16, right: 16, zIndex: 20 }}><UndoSnackbar message={undoBanner.message} onAction={handleUndo} busy={undoing} /></View>}

      {/* Overdue Customers Batch Reminder Modal */}
      <Modal visible={overdueOpen} transparent animationType="fade" onRequestClose={() => setOverdueOpen(false)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalSheet} borderColor={COLORS.inkPrimary}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                  {t.khata.overdueTitle(overdueCustomers.length)}
                </Text>
                <Text style={styles.uppercaseLabel}>{t.khata.overdueSubtitle}</Text>
              </View>
              <Pressable
                onPress={() => setOverdueOpen(false)}
                accessibilityLabel={t.common.close}
                style={styles.closeBtn}
              >
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            {overdueCustomers.length === 0 ? (
              <Text style={styles.daysText}>{t.khata.noOverdue}</Text>
            ) : (
              <ScrollView style={{ maxHeight: 300 }}>
                {overdueCustomers.map((c, i) => (
                  <View key={c.customerId} style={[styles.overdueRow, i > 0 && styles.rowDivider]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.customerName}>{c.name}</Text>
                      <Text style={styles.daysText}>
                        {t.khata.overdueRowSub(formatINR(c.balance), c.daysOverdue)}
                      </Text>
                    </View>
                    <EditorialButton
                      title={t.khata.linkAndRemind}
                      loading={creatingLinkFor === c.customerId}
                      onPress={() => void handleSendReminderLink(c)}
                      style={{ paddingHorizontal: 12 }}
                    />
                  </View>
                ))}
              </ScrollView>
            )}
          </EditorialCard>
        </View>
      </Modal>

      {/* Add Khata Entry Modal */}
      <Modal visible={addOpen} transparent animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={styles.modalSheet} borderColor={COLORS.inkPrimary}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.cardTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                  {t.khata.addModalTitle}
                </Text>
                <Text style={styles.uppercaseLabel}>{t.khata.addModalSubtitle}</Text>
              </View>
              <Pressable
                onPress={() => setAddOpen(false)}
                accessibilityLabel={t.common.close}
                style={styles.closeBtn}
              >
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            {formError && <ErrorBanner message={formError} />}

            {/* Toggle Credit vs Payment */}
            <View style={styles.segmentWrap}>
              <Pressable
                onPress={() => setEntryType("credit")}
                style={[styles.segmentBtn, entryType === "credit" && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, entryType === "credit" && styles.segmentTextActive]}>
                  {t.khata.creditOption}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setEntryType("payment")}
                style={[styles.segmentBtn, entryType === "payment" && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, entryType === "payment" && styles.segmentTextActive]}>
                  {t.khata.paymentOption}
                </Text>
              </Pressable>
            </View>

            {/* Customer Picker / New Customer */}
            {!newCustMode ? (
              <View style={{ gap: 8 }}>
                <View style={styles.custHeaderRow}>
                  <Text style={styles.uppercaseLabel}>{t.khata.customerLabel}</Text>
                  <Pressable onPress={() => { setNewCustMode(true); setSelectedCust(null); }}>
                    <Text style={styles.linkAction}>{t.khata.newCustomerBtn}</Text>
                  </Pressable>
                </View>

                {selectedCust ? (
                  <View style={styles.selectedCustBox}>
                    <View>
                      <Text style={styles.customerName}>{selectedCust.name}</Text>
                      <Text style={styles.daysText}>
                        {t.khata.currentBalance(formatINR(selectedCust.balance))}
                      </Text>
                    </View>
                    <Pressable onPress={() => setSelectedCust(null)}>
                      <Text style={styles.linkAction}>{t.common.change}</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <TextInput
                      value={custQuery}
                      onChangeText={(text) => {
                        setCustQuery(text);
                        if (!text.trim()) setCandidates([]);
                      }}
                      placeholder={t.khata.typeCustomerName}
                      placeholderTextColor={COLORS.inkMuted}
                      style={styles.input}
                    />
                    {candidates.length > 0 && (
                      <View style={styles.candidateList}>
                        {candidates.slice(0, 4).map((cand) => (
                          <Pressable
                            key={cand.customerId}
                            onPress={() => {
                              setSelectedCust(cand);
                              setCandidates([]);
                            }}
                            style={styles.candidateRow}
                          >
                            <Text style={styles.customerName}>{cand.name}</Text>
                            <Text style={styles.daysText}>{formatINR(cand.balance)}</Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </>
                )}
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                <View style={styles.custHeaderRow}>
                  <Text style={styles.uppercaseLabel}>{t.khata.newCustomerLabel}</Text>
                  <Pressable onPress={() => setNewCustMode(false)}>
                    <Text style={styles.linkAction}>{t.khata.searchExisting}</Text>
                  </Pressable>
                </View>
                <TextInput
                  value={newCustName}
                  onChangeText={setNewCustName}
                  placeholder={t.khata.customerNamePlaceholder}
                  placeholderTextColor={COLORS.inkMuted}
                  style={styles.input}
                />
                <TextInput
                  value={newCustPhone}
                  onChangeText={setNewCustPhone}
                  placeholder={t.khata.phonePlaceholder}
                  keyboardType="phone-pad"
                  placeholderTextColor={COLORS.inkMuted}
                  style={styles.input}
                />
              </View>
            )}

            <View style={{ gap: 6 }}>
              <Text style={styles.uppercaseLabel}>{t.khata.amountLabel}</Text>
              <TextInput
                value={entryAmount}
                onChangeText={setEntryAmount}
                placeholder="200"
                keyboardType="numeric"
                placeholderTextColor={COLORS.inkMuted}
                style={styles.input}
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text style={styles.uppercaseLabel}>{t.khata.noteLabel}</Text>
              <TextInput
                value={entryNote}
                onChangeText={setEntryNote}
                placeholder={t.khata.notePlaceholder}
                placeholderTextColor={COLORS.inkMuted}
                style={styles.input}
              />
            </View>

            <EditorialButton
              title={savingEntry ? t.common.saving : t.khata.saveEntry}
              loading={savingEntry}
              onPress={handleSaveEntry}
            />
          </EditorialCard>
        </View>
      </Modal>

      <PaymentLinkModal
        link={activeLink?.link ?? null}
        customerName={activeLink?.name}
        onClose={() => setActiveLink(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  headerAddBtn: {
    paddingHorizontal: 14,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 36,
    gap: SPACING.md,
  },
  summaryTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  cardTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 20,
    lineHeight: 28,
    color: COLORS.inkPrimary,
  },
  uppercaseLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 0.9,
    textTransform: "uppercase",
    color: COLORS.inkSecondary,
  },
  remindAllBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    justifyContent: "center",
  },
  remindAllText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkPrimary,
  },
  totalDueValue: {
    marginTop: 6,
    fontFamily: FONTS.display,
    fontSize: 36,
    lineHeight: 40,
    letterSpacing: -1,
    color: COLORS.inkPrimary,
  },
  recoveredRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  recoveredLabel: {
    fontFamily: FONTS.serifItalic,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  recoveredValue: {
    fontFamily: FONTS.bold,
    fontSize: 18,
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
  segmentWrap: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: RADII.sm,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  segmentBtnActive: {
    backgroundColor: COLORS.inkPrimary,
  },
  segmentText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  segmentTextActive: {
    color: COLORS.white,
  },
  listCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
    overflow: "hidden",
  },
  customerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 68,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  customerRowLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: SPACING.md,
    paddingVertical: 10,
  },
  initialsBox: {
    width: 40,
    height: 40,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  initialsText: {
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  nameBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  customerName: {
    fontFamily: FONTS.medium,
    fontSize: 16,
    color: COLORS.inkPrimary,
  },
  daysText: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  customerRowRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: SPACING.md,
    paddingVertical: 10,
  },
  dueAmount: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.errorInk,
  },
  waBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  pressedSurface: {
    backgroundColor: COLORS.canvasAlt,
  },
  emptyBox: {
    padding: SPACING.md,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  modalSheet: {
    gap: 12,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    fontSize: 16,
    color: COLORS.inkSecondary,
  },
  overdueRow: {
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  custHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  linkAction: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.accentInk,
    textDecorationLine: "underline",
  },
  input: {
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  candidateList: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.canvasAlt,
    overflow: "hidden",
  },
  candidateRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderDefault,
  },
  selectedCustBox: {
    padding: 12,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.inkPrimary,
    backgroundColor: COLORS.canvasAlt,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
});
