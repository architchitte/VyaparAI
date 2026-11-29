import React, { memo, useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import {
  queryKeys,
  useAddKhataEntry,
  useKhata,
  useRemindAll,
  useRemindCustomer,
  useUndoKhataEntry,
  useUndoProposal,
} from "@/api/hooks";
import { queryClient } from "@/api/queryClient";
import type { CustomerCandidate, KhataCustomerDue, KhataOverview } from "@/api/types";
import {
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SubScreenHeader,
} from "@/components/EditorialUI";
import {
  Amount,
  Avatar,
  Chip,
  EmptyState,
  ErrorState,
  PrimaryButton,
  SecondaryButton,
  Skeleton,
  Snackbar,
} from "@/components/FoundationUI";
import { ChatBubbleIcon, SearchIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, isTodayIST } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";

const KhataCustomerRow = memo(function KhataCustomerRow({
  customer,
  isFirst,
  isLast,
  remindedToday,
  isBusy,
  oldBadgeLabel,
  daysSinceLabel,
  remindedTodayLabel,
  waAccessibilityLabel,
  onOpenCustomer,
  onRemind,
}: {
  customer: KhataCustomerDue;
  isFirst: boolean;
  isLast: boolean;
  remindedToday: boolean;
  isBusy: boolean;
  oldBadgeLabel: string;
  daysSinceLabel: string;
  remindedTodayLabel: string;
  waAccessibilityLabel: string;
  onOpenCustomer: (id: string) => void;
  onRemind: (c: KhataCustomerDue) => void;
}) {
  return (
    <View
      style={[
        styles.customerRow,
        CARD_SHADOW,
        styles.rowBorderSides,
        isFirst && styles.rowFirst,
        isLast && styles.rowLast,
        !isFirst && styles.rowDivider,
      ]}
    >
      <Pressable
        onPress={() => onOpenCustomer(customer.customerId)}
        style={({ pressed }) => [styles.customerRowLeft, pressed && styles.pressedSurface]}
      >
        <Avatar name={customer.name} size={42} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.nameBadgeRow}>
            <Text style={styles.customerName} numberOfLines={1}>
              {customer.name}
            </Text>
            {customer.isOld && <Chip label={oldBadgeLabel} tone="saffron" />}
          </View>
          <Text style={styles.daysText}>{daysSinceLabel}</Text>
          {remindedToday && <Text style={styles.remindedTodayText}>{remindedTodayLabel}</Text>}
        </View>
      </Pressable>

      <View style={styles.customerRowRight}>
        <Amount value={customer.balance} variant="out" size={18} />
        <Pressable
          onPress={() => onRemind(customer)}
          disabled={remindedToday || isBusy}
          accessibilityLabel={waAccessibilityLabel}
          style={({ pressed }) => [
            styles.waBtn,
            remindedToday && styles.waBtnDisabled,
            pressed && !remindedToday && styles.pressedSurface,
          ]}
        >
          {isBusy ? (
            <ActivityIndicator size="small" color={COLORS.primary} />
          ) : (
            <ChatBubbleIcon
              size={18}
              color={remindedToday ? COLORS.inkMuted : COLORS.primary}
            />
          )}
        </Pressable>
      </View>
    </View>
  );
});

type KhataSnackbar =
  | { kind: "entry"; id: string; message: string }
  | { kind: "proposal"; id: string; message: string }
  | { kind: "info"; message: string };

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

  const addEntryMutation = useAddKhataEntry();
  const undoEntryMutation = useUndoKhataEntry();
  const remindCustomerMutation = useRemindCustomer();
  const remindAllMutation = useRemindAll();
  const undoProposalMutation = useUndoProposal();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [remindingCustomerId, setRemindingCustomerId] = useState<string | null>(null);
  const [remindedTodayIds, setRemindedTodayIds] = useState<Set<string>>(() => new Set());

  // Add entry bottom-sheet modal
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

  const [snackbar, setSnackbar] = useState<KhataSnackbar | null>(null);

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      try {
        const data = await queryClient.fetchQuery({
          queryKey: queryKeys.khata(sort, search),
          queryFn: () => api.khataOverview(sort, search),
          staleTime: 0,
        });
        setOverview(data);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.khata.loadError);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [sort, search, t.khata.loadError],
  );

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void load(false);
    }, 180);
    return () => clearTimeout(timer);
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

  const handleRemindOne = async (customer: KhataCustomerDue) => {
    setError(null);
    setRemindingCustomerId(customer.customerId);
    try {
      const res = await remindCustomerMutation.mutateAsync(customer.customerId);
      hapticSuccess();
      setRemindedTodayIds((prev) => new Set(prev).add(customer.customerId));
      setSnackbar({
        kind: "proposal",
        id: res.proposalId,
        message: t.khata.remindedCustomerSnackbar(customer.name),
      });
      bumpDataVersion();
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khata.remindError);
    } finally {
      setRemindingCustomerId(null);
    }
  };

  const executeRemindAll = async () => {
    setError(null);
    try {
      const res = await remindAllMutation.mutateAsync();
      hapticSuccess();
      setSnackbar({
        kind: "info",
        message: t.khata.remindAllSuccess(res.count),
      });
      bumpDataVersion();
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khata.remindError);
    }
  };

  const handleRemindAllPress = () => {
    const overdueCount = (overview?.customers ?? []).filter((c) => c.isOld).length;
    if (Platform.OS === "web") {
      if (
        typeof globalThis.confirm === "function" &&
        globalThis.confirm(`${t.khata.remindAllConfirmTitle}\n${t.khata.remindAllConfirmBody(overdueCount)}`)
      ) {
        void executeRemindAll();
      }
      return;
    }
    Alert.alert(t.khata.remindAllConfirmTitle, t.khata.remindAllConfirmBody(overdueCount), [
      { text: t.common.cancel, style: "cancel" },
      { text: t.common.send, onPress: () => void executeRemindAll() },
    ]);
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

      const res = await addEntryMutation.mutateAsync({
        customerId,
        type: entryType,
        amount: amt,
        note: entryNote.trim() || t.khata.defaultEntryNote(entryType, formatINR(amt)),
        source: "manual",
      });

      hapticSuccess();
      setAddOpen(false);
      resetAddForm();
      setSnackbar({
        kind: "entry",
        id: res.entry.id,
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

  const handleUndoSnackbar = async () => {
    if (!snackbar || snackbar.kind === "info") return;
    try {
      if (snackbar.kind === "entry") {
        await undoEntryMutation.mutateAsync(snackbar.id);
      } else {
        await undoProposalMutation.mutateAsync(snackbar.id);
      }
      setSnackbar(null);
      bumpDataVersion();
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.undoFailed);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      {/* Header: tab-title only (no greeting, no bell, no language toggle) */}
      <SubScreenHeader onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} title={t.khata.title} />

      <FlatList
        data={loading && !overview ? [] : (overview?.customers ?? [])}
        keyExtractor={(item) => item.customerId}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={COLORS.primary}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: SPACING.md }}>
            {error && overview && <ErrorBanner message={error} onRetry={() => void load(true)} />}

            {loading && !overview ? (
              <View style={{ gap: SPACING.sm }}>
                <Skeleton height={130} />
                <Skeleton height={52} />
                <Skeleton height={240} />
              </View>
            ) : error && !overview ? (
              <ErrorState title={t.khata.loadError} detail={error} onRetry={() => void load(true)} />
            ) : (
              <>
                <EditorialCard>
                  <View style={{ gap: 2 }}>
                    <Text style={[styles.cardTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                      {t.khata.totalDueTitle}
                    </Text>
                    <Text style={styles.uppercaseLabel}>{t.khata.totalDueSubtitle}</Text>
                  </View>

                  <View style={styles.totalDueWrap}>
                    <Amount value={overview?.totalDue ?? 0} variant="out" size={34} />
                  </View>

                  <View style={styles.recoveredRow}>
                    <Text style={styles.recoveredLabel}>{t.khata.recoveredThisMonth}</Text>
                    <Amount value={overview?.recoveredThisMonth ?? 0} variant="in" size={20} />
                  </View>
                </EditorialCard>

                <View style={styles.actionsRow}>
                  <PrimaryButton
                    title={t.khata.addEntry}
                    onPress={() => {
                      resetAddForm();
                      setAddOpen(true);
                    }}
                    style={{ flex: 1, width: "auto" }}
                  />
                  <SecondaryButton
                    title={t.khata.remindAllOverdue}
                    loading={remindAllMutation.isPending}
                    onPress={handleRemindAllPress}
                    style={{ flex: 1.15, width: "auto" }}
                  />
                </View>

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
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          loading || (error && !overview) ? undefined : (
            <View style={[styles.listCard, CARD_SHADOW]}>
              <EmptyState title={search ? t.khata.noMatchingCustomers : t.khata.allAccountsClear} />
            </View>
          )
        }
        renderItem={({ item, index }) => {
          const totalCount = overview?.customers.length ?? 0;
          const remindedToday = remindedTodayIds.has(item.customerId) || isTodayIST(item.lastReminderAt);
          return (
            <KhataCustomerRow
              customer={item}
              isFirst={index === 0}
              isLast={index === totalCount - 1}
              remindedToday={remindedToday}
              isBusy={remindingCustomerId === item.customerId}
              oldBadgeLabel={t.khata.oldBadge}
              daysSinceLabel={t.khata.daysSince(item.daysOverdue)}
              remindedTodayLabel={t.khata.remindedToday}
              waAccessibilityLabel={t.khata.sendWaReminder(item.name)}
              onOpenCustomer={(id) => router.push({ pathname: "/customer/[id]", params: { id } })}
              onRemind={(cust) => void handleRemindOne(cust)}
            />
          );
        }}
      />

      {snackbar && (
        <Snackbar
          message={snackbar.message}
          onUndo={snackbar.kind !== "info" ? () => void handleUndoSnackbar() : undefined}
          undoLabel={
            undoEntryMutation.isPending || undoProposalMutation.isPending
              ? "..."
              : t.common.undo
          }
        />
      )}

      {/* Add Khata Entry Bottom Sheet Modal */}
      <Modal visible={addOpen} transparent animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.inkPrimary}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  scrollContent: {
    padding: SPACING.md,
    paddingBottom: 120,
    gap: SPACING.md,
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
    letterSpacing: 0.9,
    color: COLORS.inkSecondary,
  },
  totalDueWrap: {
    marginTop: 8,
  },
  recoveredRow: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  recoveredLabel: {
    fontFamily: FONTS.serifItalic,
    fontSize: 15,
    color: COLORS.inkSecondary,
  },
  actionsRow: {
    flexDirection: "row",
    gap: 10,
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
    fontSize: 16,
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
    backgroundColor: COLORS.primary,
  },
  segmentText: {
    fontFamily: FONTS.medium,
    fontSize: 13,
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
    minHeight: 72,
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
    paddingVertical: 12,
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
  remindedTodayText: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  customerRowRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: SPACING.md,
    paddingVertical: 10,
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
  waBtnDisabled: {
    backgroundColor: COLORS.canvasAlt,
    borderColor: COLORS.borderSubtle,
    opacity: 0.55,
  },
  pressedSurface: {
    backgroundColor: COLORS.canvasAlt,
  },
  emptyBox: {
    padding: SPACING.md,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "flex-end",
  },
  sheetCard: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    gap: 12,
    paddingBottom: 28,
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
  custHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  linkAction: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.primary,
    textDecorationLine: "underline",
  },
  input: {
    minHeight: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    fontFamily: FONTS.regular,
    fontSize: 16,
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
    borderColor: COLORS.primary,
    backgroundColor: COLORS.canvasAlt,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  rowBorderSides: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
  },
  rowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: RADII.lg,
    borderTopRightRadius: RADII.lg,
  },
  rowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: RADII.lg,
    borderBottomRightRadius: RADII.lg,
  },
});
