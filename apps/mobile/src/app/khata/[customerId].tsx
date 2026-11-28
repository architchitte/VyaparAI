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
import type { CustomerKhataDetail, PaymentLinkResponse } from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  SubScreenHeader,
} from "@/components/EditorialUI";
import { QrCodeIcon } from "@/components/Icons";
import { PaymentLinkModal } from "@/components/PaymentLinkModal";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, formatShortTime, isWithinMinutes } from "@/utils/format";

export default function CustomerKhataDetailScreen({ customerIdOverride }: { customerIdOverride?: string } = {}) {
  const { customerId: routeCustomerId } = useLocalSearchParams<{ customerId: string }>();
  const customerId = customerIdOverride ?? routeCustomerId;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { dataVersion, bumpDataVersion } = useApp();
  const { t, uiLanguage, isHindi } = useTranslation();

  const [detail, setDetail] = useState<CustomerKhataDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [entryModal, setEntryModal] = useState<"credit" | "payment" | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const [linkModal, setLinkModal] = useState<PaymentLinkResponse | null>(null);
  const [creatingLink, setCreatingLink] = useState(false);
  const [undoingId, setUndoingId] = useState<string | null>(null);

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
    setSaving(true);
    try {
      await api.createKhataEntry({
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
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async (entryId: string) => {
    setUndoingId(entryId);
    try {
      await api.undoKhataEntry(entryId);
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.khataDetail.undoError);
    } finally {
      setUndoingId(null);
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
            tintColor={COLORS.inkPrimary}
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

        {detail && (
          <>
            <EditorialCard>
              <View style={styles.balanceHeader}>
                <View>
                  <Text style={styles.uppercaseLabel}>{t.khataDetail.currentBalance}</Text>
                  <Text style={styles.balanceAmount}>{formatINR(detail.balance)}</Text>
                </View>
                {detail.balance > 0 ? (
                  <EditorialBadge
                    tone={detail.isOld ? "warning" : "neutral"}
                    label={t.khataDetail.daysOverdue(detail.daysOverdue)}
                  />
                ) : (
                  <EditorialBadge tone="success" label={t.khataDetail.clear} />
                )}
              </View>

              <View style={styles.actionRow}>
                <EditorialButton
                  title={t.khataDetail.addUdhaar}
                  variant="secondary"
                  onPress={() => {
                    setAmount("");
                    setNote("");
                    setEntryModal("credit");
                  }}
                  style={{ flex: 1 }}
                />
                <EditorialButton
                  title={t.khataDetail.recordPayment}
                  variant="secondary"
                  disabled={detail.balance <= 0}
                  onPress={() => {
                    setAmount(String(detail.balance));
                    setNote(t.khataDetail.defaultPaymentNote);
                    setEntryModal("payment");
                  }}
                  style={{ flex: 1 }}
                />
              </View>

              {detail.balance > 0 && (
                <EditorialButton
                  title={t.khataDetail.createPaytmLink}
                  loading={creatingLink}
                  onPress={handlePaytmLink}
                  icon={<QrCodeIcon size={18} color={COLORS.white} />}
                  style={{ marginTop: 8 }}
                />
              )}
            </EditorialCard>

            <View style={{ gap: 8 }}>
              <Text style={styles.uppercaseLabel}>
                {t.khataDetail.historyCount(detail.entries.length)}
              </Text>
              <View style={[styles.listCard, CARD_SHADOW]}>
                {detail.entries.map((entry, idx) => {
                  const canUndo = !entry.undone && isWithinMinutes(entry.createdAt, 10);
                  const isCredit = entry.type === "credit";
                  const sourceLabel =
                    entry.source === "voice"
                      ? t.khataDetail.sourceVoice
                      : entry.source === "manual"
                        ? t.khataDetail.sourceManual
                        : entry.source;
                  return (
                    <View key={entry.id} style={[styles.entryRow, idx > 0 && styles.divider]}>
                      <View style={{ flex: 1, gap: 3 }}>
                        <View style={styles.entryTop}>
                          <Text style={[styles.entryType, entry.undone && styles.struck]}>
                            {isCredit ? t.common.creditType : t.common.paymentType}
                          </Text>
                          <EditorialBadge label={sourceLabel} tone="neutral" />
                          {entry.undone && <EditorialBadge label={t.common.undone} tone="error" />}
                        </View>
                        {!!entry.note && (
                          <Text style={[styles.entryNote, entry.undone && styles.struck]}>{entry.note}</Text>
                        )}
                        <Text style={styles.entryTime}>
                          {formatShortTime(entry.createdAt, uiLanguage)}
                        </Text>
                      </View>

                      <View style={{ alignItems: "flex-end", gap: 6 }}>
                        <Text
                          style={[
                            styles.entryAmount,
                            { color: isCredit ? COLORS.errorInk : COLORS.successInk },
                            entry.undone && styles.struck,
                          ]}
                        >
                          {isCredit ? "+" : "-"}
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

        {loading && !detail && (
          <View style={styles.emptyBox}>
            <Text style={styles.entryNote}>{t.khataDetail.loading}</Text>
          </View>
        )}
      </ScrollView>

      {/* Quick Entry Modal */}
      <Modal visible={Boolean(entryModal)} transparent animationType="fade" onRequestClose={() => setEntryModal(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12 }} borderColor={COLORS.inkPrimary}>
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
              style={styles.input}
            />
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={t.common.noteOptional}
              style={styles.input}
            />
            <EditorialButton
              title={saving ? t.common.saving : t.khataDetail.confirmAndSave}
              loading={saving}
              onPress={handleCreateEntry}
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
    paddingBottom: 36,
    gap: SPACING.md,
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
  balanceAmount: {
    fontFamily: FONTS.display,
    fontSize: 34,
    lineHeight: 40,
    color: COLORS.inkPrimary,
    marginTop: 2,
  },
  actionRow: {
    flexDirection: "row",
    gap: 8,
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
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  entryTime: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkMuted,
  },
  entryAmount: {
    fontFamily: FONTS.bold,
    fontSize: 17,
  },
  struck: {
    textDecorationLine: "line-through",
    opacity: 0.55,
  },
  undoText: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.accentInk,
    textDecorationLine: "underline",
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
  modalTitle: {
    fontFamily: FONTS.hindiBold,
    fontSize: 17,
    color: COLORS.inkPrimary,
  },
  closeText: {
    fontSize: 18,
    color: COLORS.inkSecondary,
    paddingHorizontal: 6,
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
});
