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
import { CARD_SHADOW, COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, formatShortTime, isWithinMinutes } from "@/utils/format";

export default function CustomerKhataDetailScreen() {
  const { customerId } = useLocalSearchParams<{ customerId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { dataVersion, bumpDataVersion } = useApp();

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
      setError(err instanceof Error ? err.message : "Could not load customer ledger");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [customerId]);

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
        setError(err instanceof Error ? err.message : "Could not load customer ledger");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customerId, dataVersion]);

  const handleCreateEntry = async () => {
    if (!customerId || !entryModal) return;
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError("Enter a valid positive amount.");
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
      setError(err instanceof Error ? err.message : "Could not save entry");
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
      setError(err instanceof Error ? err.message : "Could not undo entry");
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
      setError(err instanceof Error ? err.message : "Could not create Paytm link");
    } finally {
      setCreatingLink(false);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader
        hindi={detail?.customer.name ?? "खाता विवरण"}
        english={detail?.customer.phone ? `PHONE · ${detail.customer.phone}` : "CUSTOMER LEDGER"}
        onBack={() => router.back()}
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
                  <Text style={styles.uppercaseLabel}>CURRENT BALANCE</Text>
                  <Text style={styles.balanceAmount}>{formatINR(detail.balance)}</Text>
                </View>
                {detail.balance > 0 ? (
                  <EditorialBadge
                    tone={detail.isOld ? "warning" : "neutral"}
                    label={`${detail.daysOverdue} days overdue`}
                  />
                ) : (
                  <EditorialBadge tone="success" label="Clear ✓" />
                )}
              </View>

              <View style={styles.actionRow}>
                <EditorialButton
                  title="+ Udhaar"
                  variant="secondary"
                  onPress={() => {
                    setAmount("");
                    setNote("");
                    setEntryModal("credit");
                  }}
                  style={{ flex: 1 }}
                />
                <EditorialButton
                  title="✓ Payment"
                  variant="secondary"
                  disabled={detail.balance <= 0}
                  onPress={() => {
                    setAmount(String(detail.balance));
                    setNote("Cash / UPI jama");
                    setEntryModal("payment");
                  }}
                  style={{ flex: 1 }}
                />
              </View>

              {detail.balance > 0 && (
                <EditorialButton
                  title="Create Paytm Payment Link & QR"
                  loading={creatingLink}
                  onPress={handlePaytmLink}
                  icon={<QrCodeIcon size={18} color={COLORS.white} />}
                  style={{ marginTop: 8 }}
                />
              )}
            </EditorialCard>

            <View style={{ gap: 8 }}>
              <Text style={styles.uppercaseLabel}>HISTORY ({detail.entries.length} ENTRIES)</Text>
              <View style={[styles.listCard, CARD_SHADOW]}>
                {detail.entries.map((entry, idx) => {
                  const canUndo = !entry.undone && isWithinMinutes(entry.createdAt, 10);
                  const isCredit = entry.type === "credit";
                  return (
                    <View key={entry.id} style={[styles.entryRow, idx > 0 && styles.divider]}>
                      <View style={{ flex: 1, gap: 3 }}>
                        <View style={styles.entryTop}>
                          <Text style={[styles.entryType, entry.undone && styles.struck]}>
                            {isCredit ? "Udhaar / Credit" : "Jama / Payment"}
                          </Text>
                          <EditorialBadge label={entry.source} tone="neutral" />
                          {entry.undone && <EditorialBadge label="Undone" tone="error" />}
                        </View>
                        {!!entry.note && (
                          <Text style={[styles.entryNote, entry.undone && styles.struck]}>{entry.note}</Text>
                        )}
                        <Text style={styles.entryTime}>{formatShortTime(entry.createdAt)}</Text>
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
                            <Text style={styles.undoText}>{undoingId === entry.id ? "..." : "Undo"}</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  );
                })}
                {detail.entries.length === 0 && (
                  <View style={styles.emptyBox}>
                    <Text style={styles.entryNote}>No khata entries yet.</Text>
                  </View>
                )}
              </View>
            </View>
          </>
        )}

        {loading && !detail && (
          <View style={styles.emptyBox}>
            <Text style={styles.entryNote}>Loading customer ledger...</Text>
          </View>
        )}
      </ScrollView>

      {/* Quick Entry Modal */}
      <Modal visible={Boolean(entryModal)} transparent animationType="fade" onRequestClose={() => setEntryModal(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12 }} borderColor={COLORS.inkPrimary}>
            <View style={styles.balanceHeader}>
              <Text style={styles.modalTitle}>
                {entryModal === "credit" ? "उधार जोड़ें · Add Udhaar" : "जमा लिखें · Record Payment"}
              </Text>
              <Pressable onPress={() => setEntryModal(null)}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>
            <TextInput
              value={amount}
              onChangeText={setAmount}
              keyboardType="numeric"
              placeholder="Amount in ₹"
              style={styles.input}
            />
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Note (optional)"
              style={styles.input}
            />
            <EditorialButton
              title={saving ? "Saving..." : "Confirm & Save"}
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
