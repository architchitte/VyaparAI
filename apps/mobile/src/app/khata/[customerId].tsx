import React, { useCallback, useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import {
  useAddKhataEntry,
  useCustomerKhata,
  useRemindCustomer,
  useUndoKhataEntry,
  useUndoProposal,
} from "@/api/hooks";
import type { CustomerKhataDetail, PaymentLinkResponse } from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SubScreenHeader,
} from "@/components/EditorialUI";
import {
  Amount,
  Avatar,
  Chip,
  PrimaryButton,
  SecondaryButton,
  Skeleton,
  Snackbar,
  TextLink,
} from "@/components/FoundationUI";
import { ChatBubbleIcon } from "@/components/Icons";
import { PaymentLinkModal } from "@/components/PaymentLinkModal";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, formatShortTime, isWithinMinutes } from "@/utils/format";

export default function CustomerKhataDetailScreen({
  customerIdOverride,
}: { customerIdOverride?: string } = {}) {
  const { customerId: routeCustomerId } = useLocalSearchParams<{ customerId: string }>();
  const customerId = customerIdOverride ?? routeCustomerId;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { dataVersion, bumpDataVersion } = useApp();
  const { t, uiLanguage, isHindi } = useTranslation();

  const detailQuery = useCustomerKhata(customerId ?? "");
  const [localDetail, setDetail] = useState<CustomerKhataDetail | null>(null);
  const detail = detailQuery.data ?? localDetail;

  const addEntryMutation = useAddKhataEntry();
  const undoEntryMutation = useUndoKhataEntry();
  const remindMutation = useRemindCustomer();
  const undoProposalMutation = useUndoProposal();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [entryModal, setEntryModal] = useState<"credit" | "payment" | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  const [linkModal, setLinkModal] = useState<PaymentLinkResponse | null>(null);
  const [creatingLink, setCreatingLink] = useState(false);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [remindedSnackbar, setRemindedSnackbar] = useState<{
    proposalId: string;
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    if (!customerId) return;
    try {
      const data = await api.customerKhata(customerId);
      setDetail(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khataDetail.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [customerId, t.khataDetail.loadError]);

  useEffect(() => {
    if (!customerId) return;
    let active = true;
    api
      .customerKhata(customerId)
      .then((data) => {
        if (!active) return;
        setDetail(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t.khataDetail.loadError);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customerId, dataVersion, t.khataDetail.loadError]);

  const handleCreateEntry = async () => {
    if (!customerId || !entryModal) return;
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError(t.khataDetail.invalidAmount);
      return;
    }
    try {
      await addEntryMutation.mutateAsync({
        customerId,
        type: entryModal,
        amount: amt,
        note: note.trim() || undefined,
        source: "manual",
      });
      setEntryModal(null);
      setAmount("");
      setNote("");
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khataDetail.saveError);
    }
  };

  const handleUndo = async (entryId: string) => {
    setUndoingId(entryId);
    try {
      await undoEntryMutation.mutateAsync(entryId);
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khataDetail.undoError);
    } finally {
      setUndoingId(null);
    }
  };

  const handleSendWhatsAppReminder = async () => {
    if (!customerId) return;
    setError(null);
    try {
      const res = await remindMutation.mutateAsync(customerId);
      setRemindedSnackbar({
        proposalId: res.proposalId,
        message: t.khataDetail.reminderSentSnackbar,
      });
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khataDetail.remindError);
    }
  };

  const handleUndoReminder = async () => {
    if (!remindedSnackbar) return;
    try {
      await undoProposalMutation.mutateAsync(remindedSnackbar.proposalId);
      setRemindedSnackbar(null);
      bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.undoFailed);
    }
  };

  const handlePaytmLink = async () => {
    if (!detail || detail.balance <= 0) return;
    setCreatingLink(true);
    try {
      const link = await api.createPaymentLink({
        amount: detail.balance,
        purpose: "udhaar",
        description: `Udhaar ${detail.customer.name}`.slice(0, 30),
        customerId: detail.customer.id,
      });
      setLinkModal(link);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khataDetail.linkError);
    } finally {
      setCreatingLink(false);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        title={detail?.customer.name ?? t.khataDetail.fallbackTitle}
        subtitle={
          detail?.customer.phone
            ? t.khataDetail.phoneLabel(detail.customer.phone)
            : t.khataDetail.subtitle
        }
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/khata"))}
      />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={COLORS.primary}
          />
        }
      >
        {error && (
          <ErrorBanner
            message={error}
            onRetry={() => {
              setRefreshing(true);
              void load();
            }}
          />
        )}

        {loading && !detail ? (
          <View style={{ gap: SPACING.sm }}>
            <Skeleton height={180} />
            <Skeleton height={220} />
          </View>
        ) : null}

        {detail && (
          <>
            {/* Customer Header Card */}
            <EditorialCard>
              <View style={styles.customerTopRow}>
                <View style={styles.customerIdLeft}>
                  <Avatar name={detail.customer.name} size={46} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.customerHeading}>{detail.customer.name}</Text>
                    <Text style={styles.phoneText}>
                      {detail.customer.phone || t.khataDetail.noPhoneLabel}
                    </Text>
                  </View>
                </View>

                {detail.balance > 0 ? (
                  <View style={styles.badgeStack}>
                    {detail.isOld && <Chip label={t.khata.oldBadge} tone="saffron" />}
                    <EditorialBadge
                      tone={detail.isOld ? "warning" : "neutral"}
                      label={t.khataDetail.daysOverdue(detail.daysOverdue)}
                    />
                  </View>
                ) : (
                  <Chip label={t.khataDetail.clear} tone="green" />
                )}
              </View>

              <View style={styles.balanceRow}>
                <Text style={styles.uppercaseLabel}>{t.khataDetail.currentBalance}</Text>
                <Amount
                  value={detail.balance}
                  variant={detail.balance > 0 ? "out" : "in"}
                  size={34}
                />
              </View>

              {/* Action Buttons: Add credit, Got payment, WhatsApp reminder */}
              <View style={styles.actionRow}>
                <SecondaryButton
                  title={t.khataDetail.addUdhaar}
                  onPress={() => {
                    setAmount("");
                    setNote("");
                    setEntryModal("credit");
                  }}
                  style={{ flex: 1, width: "auto" }}
                />
                <SecondaryButton
                  title={t.khataDetail.recordPayment}
                  disabled={detail.balance <= 0}
                  onPress={() => {
                    setAmount("");
                    setNote(t.khataDetail.defaultPaymentNote);
                    setEntryModal("payment");
                  }}
                  style={{ flex: 1, width: "auto" }}
                />
              </View>

              {detail.balance > 0 && (
                <View style={{ gap: 10, marginTop: 10 }}>
                  <EditorialButton
                    title={t.khataDetail.whatsappReminder}
                    loading={remindMutation.isPending}
                    onPress={() => void handleSendWhatsAppReminder()}
                    icon={<ChatBubbleIcon size={18} color={COLORS.white} />}
                  />
                  <View style={{ alignItems: "center" }}>
                    <TextLink
                      title={creatingLink ? t.common.saving : t.khataDetail.createPaytmLink}
                      onPress={() => void handlePaytmLink()}
                    />
                  </View>
                </View>
              )}
            </EditorialCard>

            {/* History List (newest first) */}
            <View style={{ gap: 8 }}>
              <Text style={styles.uppercaseLabel}>
                {t.khataDetail.historyCount(detail.entries.length)}
              </Text>
              <View style={[styles.listCard, CARD_SHADOW]}>
                {detail.entries.map((entry, idx) => {
                  const canUndo = !entry.undone && isWithinMinutes(entry.createdAt, 10);
                  const isCredit = entry.type === "credit";
                  const isPaytm = entry.source === "auto" || entry.source === "payment_link";
                  const sourceLabel = isPaytm
                    ? t.khataDetail.sourcePaytm
                    : entry.source === "voice"
                      ? t.khataDetail.sourceVoice
                      : entry.source === "manual"
                        ? t.khataDetail.sourceManual
                        : entry.source;
                  return (
                    <View key={entry.id} style={[styles.entryRow, idx > 0 && styles.divider]}>
                      <View style={{ flex: 1, gap: 4 }}>
                        <View style={styles.entryTop}>
                          <Text style={[styles.entryType, entry.undone && styles.struck]}>
                            {isCredit ? t.common.creditType : t.common.paymentType}
                          </Text>
                          <Chip
                            label={sourceLabel}
                            tone={isPaytm ? "green" : "neutral"}
                          />
                          {entry.undone && <Chip label={t.common.undone} tone="red" />}
                        </View>
                        {!!entry.note && (
                          <Text style={[styles.entryNote, entry.undone && styles.struck]}>
                            {entry.note}
                          </Text>
                        )}
                        <Text style={styles.entryTime}>
                          {formatShortTime(entry.createdAt, uiLanguage)}
                        </Text>
                      </View>

                      <View style={{ alignItems: "flex-end", gap: 6 }}>
                        <Text
                          style={[
                            styles.entryAmount,
                            { color: isCredit ? COLORS.errorInk : COLORS.moneyIn },
                            entry.undone && styles.struck,
                          ]}
                        >
                          {isCredit ? "+" : "−"}
                          {formatINR(entry.amount)}
                        </Text>
                        {canUndo && (
                          <Pressable
                            onPress={() => void handleUndo(entry.id)}
                            disabled={undoingId === entry.id}
                          >
                            <Text style={styles.undoText}>
                              {undoingId === entry.id ? "..." : t.common.undo}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  );
                })}
                {detail.entries.length === 0 && (
                  <View style={styles.emptyBox}>
                    <Text style={styles.entryNote}>{t.khataDetail.empty}</Text>
                  </View>
                )}
              </View>
            </View>
          </>
        )}
      </ScrollView>

      {remindedSnackbar && (
        <Snackbar
          message={remindedSnackbar.message}
          onUndo={() => void handleUndoReminder()}
          undoLabel={undoProposalMutation.isPending ? "..." : t.common.undo}
        />
      )}

      {/* Add Credit / Got Payment Bottom Sheet */}
      <Modal
        visible={Boolean(entryModal)}
        transparent
        animationType="slide"
        onRequestClose={() => setEntryModal(null)}
      >
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.inkPrimary}>
            <View style={styles.balanceHeader}>
              <Text style={[styles.modalTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {entryModal === "credit" ? t.khataDetail.modalAddUdhaar : t.khataDetail.modalRecordPayment}
              </Text>
              <Pressable onPress={() => setEntryModal(null)} accessibilityLabel={t.common.close}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            <TextInput
              value={amount}
              onChangeText={setAmount}
              keyboardType="numeric"
              placeholder={t.common.amountInRupees}
              placeholderTextColor={COLORS.inkMuted}
              style={styles.input}
              autoFocus
            />
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={t.common.noteOptional}
              placeholderTextColor={COLORS.inkMuted}
              style={styles.input}
            />
            <PrimaryButton
              title={addEntryMutation.isPending ? t.common.saving : t.khataDetail.confirmAndSave}
              loading={addEntryMutation.isPending}
              onPress={() => void handleCreateEntry()}
            />
          </EditorialCard>
        </View>
      </Modal>

      <PaymentLinkModal
        link={linkModal}
        customerName={detail?.customer.name}
        onClose={() => setLinkModal(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  content: {
    padding: SPACING.md,
    paddingBottom: 120,
    gap: SPACING.md,
  },
  customerTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  customerIdLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  customerHeading: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  phoneText: {
    fontFamily: FONTS.mono,
    fontSize: 12,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  badgeStack: {
    alignItems: "flex-end",
    gap: 4,
  },
  balanceRow: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
    gap: 4,
  },
  balanceHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  uppercaseLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.9,
    color: COLORS.inkSecondary,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 14,
  },
  listCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.white,
    overflow: "hidden",
  },
  entryRow: {
    padding: SPACING.md,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  entryTop: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  entryType: {
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  entryNote: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  entryTime: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkMuted,
  },
  entryAmount: {
    fontFamily: FONTS.bold,
    fontSize: 18,
  },
  struck: {
    textDecorationLine: "line-through",
    opacity: 0.55,
  },
  undoText: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.primary,
    textDecorationLine: "underline",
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
  modalTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  closeText: {
    fontSize: 18,
    color: COLORS.inkSecondary,
    paddingHorizontal: 6,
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
});
