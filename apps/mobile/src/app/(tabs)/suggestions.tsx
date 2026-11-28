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
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import { queryKeys, useProposals } from "@/api/hooks";
import { queryClient } from "@/api/queryClient";
import type { ProposalType, ProposalView } from "@/api/types";
import {
  EditorialBadge,
  EditorialButton,
  EditorialCard,
  ErrorBanner,
  TabHeader,
  UndoSnackbar,
} from "@/components/EditorialUI";
import { BoxIcon, CheckCircleIcon, HeartIcon, SparkleIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, minutesRemaining } from "@/utils/format";

type FilterKey = "all" | "udhaar" | "regulars" | "restock";

export default function SuggestionsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ filter?: string }>();
  const insets = useSafeAreaInsets();
  const { setPendingSuggestions, dataVersion, bumpDataVersion } = useApp();
  const { t, isHindi } = useTranslation();

  const filters: { key: FilterKey; label: string; type?: ProposalType }[] = [
    { key: "all", label: t.suggestions.filterAll },
    { key: "udhaar", label: t.suggestions.filterUdhaar, type: "udhaar_reminder" },
    { key: "regulars", label: t.suggestions.filterRegulars, type: "winback_offer" },
    { key: "restock", label: t.suggestions.filterRestock, type: "restock_order" },
  ];

  const [filter, setFilter] = useState<FilterKey>(() =>
    params.filter === "udhaar" || params.filter === "regulars" || params.filter === "restock"
      ? params.filter
      : "all",
  );
  const [prevParamFilter, setPrevParamFilter] = useState(params.filter);
  if (params.filter !== prevParamFilter) {
    setPrevParamFilter(params.filter);
    if (params.filter === "udhaar" || params.filter === "regulars" || params.filter === "restock") {
      setFilter(params.filter);
    }
  }
  const proposalsQuery = useProposals({ limit: 50 });
  const [localProposals, setProposals] = useState<ProposalView[]>([]);
  const proposals = proposalsQuery.data?.proposals
    ? [...proposalsQuery.data.proposals].sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        if (a.status === "pending" && b.status === "pending") return b.priority - a.priority;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      })
    : localProposals;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Snackbar after approve / undo
  const [snackbar, setSnackbar] = useState<{ proposalId: string; message: string; canUndo: boolean } | null>(null);
  const [undoing, setUndoing] = useState(false);

  // Edit modal state
  const [editing, setEditing] = useState<ProposalView | null>(null);
  const [editMessage, setEditMessage] = useState("");
  const [editOffer, setEditOffer] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await queryClient.fetchQuery({ queryKey: queryKeys.proposals({ limit: 50 }), queryFn: () => api.listProposals({ limit: 50 }), staleTime: 0 });
      // Pending proposals always appear first, sorted by priority
      const sorted = [...res.proposals].sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        if (a.status === "pending" && b.status === "pending") return b.priority - a.priority;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
      setProposals(sorted);
      setPendingSuggestions(sorted.filter((p) => p.status === "pending").length);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.suggestions.loadError);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [setPendingSuggestions, t.suggestions.loadError]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    if (dataVersion === 0) return;
    let active = true;
    api
      .listProposals({ limit: 50 })
      .then((res) => {
        if (!active) return;
        const sorted = [...res.proposals].sort((a, b) => {
          if (a.status === "pending" && b.status !== "pending") return -1;
          if (a.status !== "pending" && b.status === "pending") return 1;
          if (a.status === "pending" && b.status === "pending") return b.priority - a.priority;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });
        setProposals(sorted);
        queryClient.setQueryData(queryKeys.proposals({ limit: 50 }), res);
        setPendingSuggestions(sorted.filter((p) => p.status === "pending").length);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [dataVersion, setPendingSuggestions]);

  const handleApprove = async (p: ProposalView, edits?: { message?: string; offerAmount?: number }) => {
    setBusyId(p.id);
    setError(null);
    try {
      const res = await api.approveProposal(p.id, edits);
      setEditing(null);
      setSnackbar({
        proposalId: res.proposal.id,
        message: t.suggestions.executedSnackbar(res.proposal.typeLabel),
        canUndo: Boolean(res.proposal.undoableUntil),
      });
      bumpDataVersion();
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.suggestions.approveError;
      if (editing) setEditError(msg);
      else setError(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (p: ProposalView) => {
    setBusyId(p.id);
    setError(null);
    try {
      await api.rejectProposal(p.id);
      setSnackbar({
        proposalId: p.id,
        message: t.suggestions.rejectedSnackbar(p.typeLabel),
        canUndo: false,
      });
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.suggestions.rejectError);
    } finally {
      setBusyId(null);
    }
  };

  const handleUndo = async (proposalId: string) => {
    setUndoing(true);
    setError(null);
    try {
      const res = await api.undoProposal(proposalId);
      setSnackbar({
        proposalId,
        message: t.suggestions.undoneSnackbar(res.proposal.typeLabel),
        canUndo: false,
      });
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.undoFailed);
    } finally {
      setUndoing(false);
    }
  };

  const handleCreateSample = async () => {
    setBusyId("dev-sample");
    try {
      await api.createTestProposal(15);
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.suggestions.sampleError);
    } finally {
      setBusyId(null);
    }
  };

  const openEdit = (p: ProposalView) => {
    setEditError(null);
    setEditMessage(p.preview.message ?? "");
    setEditOffer(p.preview.offerAmount !== null ? String(p.preview.offerAmount) : "");
    setEditing(p);
  };

  const activeType = filters.find((f) => f.key === filter)?.type;
  const visible = activeType ? proposals.filter((p) => p.type === activeType) : proposals;
  const pendingCount = visible.filter((p) => p.status === "pending").length;

  const statusBadge = (p: ProposalView) => {
    switch (p.status) {
      case "pending":
        return <EditorialBadge label={t.suggestions.statusPending} tone="accent" />;
      case "sent":
        return <EditorialBadge label={t.suggestions.statusSent} tone="success" />;
      case "done":
        return <EditorialBadge label={t.suggestions.statusDone} tone="success" />;
      case "won_back":
        return <EditorialBadge label={t.suggestions.statusWonBack} tone="success" />;
      case "rejected":
        return <EditorialBadge label={t.suggestions.statusRejected} tone="neutral" />;
      case "undone":
        return <EditorialBadge label={t.suggestions.statusUndone} tone="warning" />;
      case "failed":
        return <EditorialBadge label={t.suggestions.statusFailed} tone="error" />;
      default:
        return <EditorialBadge label={p.status} tone="neutral" />;
    }
  };

  const iconFor = (p: ProposalView) => {
    if (p.status === "sent" || p.status === "done" || p.status === "won_back") {
      return (
        <View style={[styles.typeIconBox, { backgroundColor: COLORS.successBg, borderColor: COLORS.successBorder }]}>
          <CheckCircleIcon size={20} color={COLORS.successInk} />
        </View>
      );
    }
    if (p.type === "restock_order") {
      return (
        <View style={[styles.typeIconBox, { backgroundColor: COLORS.warningBg, borderColor: COLORS.warningBorder }]}>
          <BoxIcon size={20} color={COLORS.warningInk} />
        </View>
      );
    }
    if (p.type === "winback_offer") {
      return (
        <View style={styles.typeIconBox}>
          <HeartIcon size={20} color={COLORS.inkSecondary} />
        </View>
      );
    }
    return (
      <View style={[styles.typeIconBox, { backgroundColor: COLORS.accentSoft, borderColor: COLORS.accentPrimary }]}>
        <SparkleIcon size={20} color={COLORS.accentInk} />
      </View>
    );
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <TabHeader title={t.suggestions.title} />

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
        showsVerticalScrollIndicator={false}
      >
        {/* AI Trust Badge + Horizontal Filter Chips */}
        <View style={{ gap: 10 }}>
          <EditorialBadge
            tone="accent"
            label={t.suggestions.aiTrustBadge}
            icon={<SparkleIcon size={15} color={COLORS.accentInk} />}
          />

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
            {filters.map((f) => {
              const active = filter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setFilter(f.key)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {error && (
          <ErrorBanner
            message={error}
            onRetry={() => {
              setRefreshing(true);
              void load();
            }}
          />
        )}

        {pendingCount === 0 && !loading && (
          <EditorialCard borderColor={COLORS.borderDefault} style={styles.emptyPendingCard}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text
                style={[
                  styles.emptyTitle,
                  { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.semibold },
                ]}
              >
                {t.suggestions.noPending}
              </Text>
              <Text style={styles.emptySub}>{t.suggestions.pastActionsSub}</Text>
            </View>
            <EditorialButton
              title={t.suggestions.testProposal}
              variant="secondary"
              loading={busyId === "dev-sample"}
              onPress={handleCreateSample}
              style={{ paddingHorizontal: 12 }}
            />
          </EditorialCard>
        )}

        {/* Proposal Cards */}
        <View style={{ gap: 14 }}>
          {visible.map((p) => {
            const isPending = p.status === "pending";
            const undoMins = minutesRemaining(p.undoableUntil);
            const borderColor =
              p.type === "restock_order" && isPending
                ? COLORS.warningBorder
                : isPending
                  ? COLORS.accentAction
                  : COLORS.borderDefault;

            return (
              <EditorialCard key={p.id} borderColor={borderColor} style={{ gap: 12 }}>
                <View style={styles.cardTop}>
                  <View style={styles.cardTopLeft}>
                    {iconFor(p)}
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={styles.cardTitle}>{p.title}</Text>
                      <Text style={styles.whyText}>
                        {t.suggestions.whyPrefix}: {p.reason}
                      </Text>
                    </View>
                  </View>
                  {statusBadge(p)}
                </View>

                {!!p.preview.message && (
                  <View style={styles.previewBox}>
                    <Text style={styles.previewLabel}>{t.suggestions.whatsappPreview}</Text>
                    <Text style={styles.previewText}>“{p.preview.message}”</Text>
                  </View>
                )}

                {p.preview.items && p.preview.items.length > 0 && (
                  <View style={styles.previewBox}>
                    <Text style={styles.previewLabel}>
                      {t.suggestions.orderItems(p.preview.items.length)}
                    </Text>
                    {p.preview.items.map((item) => (
                      <Text key={item.item_id} style={styles.itemLine}>
                        • {item.name} × {item.qty} {item.unit ?? ""}
                        {item.cost !== undefined ? ` (${formatINR(item.cost)})` : ""}
                      </Text>
                    ))}
                  </View>
                )}

                {isPending && (
                  <View style={styles.actionRow}>
                    <EditorialButton
                      title={t.suggestions.approve}
                      loading={busyId === p.id}
                      onPress={() => {
                        if (p.type === "restock_order") {
                          router.push("/(tabs)/stock");
                        } else {
                          void handleApprove(p);
                        }
                      }}
                    />
                    <EditorialButton
                      title={t.suggestions.edit}
                      variant="secondary"
                      disabled={busyId === p.id}
                      onPress={() => openEdit(p)}
                    />
                    <EditorialButton
                      title={t.suggestions.reject}
                      variant="ghost"
                      disabled={busyId === p.id}
                      onPress={() => void handleReject(p)}
                    />
                  </View>
                )}

                {!isPending && undoMins > 0 && (
                  <View style={styles.undoInlineRow}>
                    <Text style={styles.undoWindowText}>{t.suggestions.undoAvailable(undoMins)}</Text>
                    <Pressable onPress={() => void handleUndo(p.id)} disabled={undoing}>
                      <Text style={styles.undoLinkText}>{undoing ? "..." : t.common.undo}</Text>
                    </Pressable>
                  </View>
                )}
              </EditorialCard>
            );
          })}

          {visible.length === 0 && (
            <EditorialCard>
              <Text style={styles.whyText}>
                {loading ? t.suggestions.loading : t.suggestions.empty}
              </Text>
            </EditorialCard>
          )}
        </View>

      </ScrollView>

      {snackbar && <View style={{ position: "absolute", bottom: 48, left: 16, right: 16, zIndex: 20 }}><UndoSnackbar message={snackbar.message} onAction={snackbar.canUndo ? () => void handleUndo(snackbar.proposalId) : undefined} busy={undoing} /></View>}

      {/* Edit Proposal Modal */}
      <Modal visible={Boolean(editing)} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={styles.modalBackdrop}>
          <EditorialCard style={{ gap: 12 }} borderColor={COLORS.inkPrimary}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {t.suggestions.editModalTitle}
              </Text>
              <Pressable onPress={() => setEditing(null)} accessibilityLabel={t.common.close}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            {editError && <ErrorBanner message={editError} />}

            {editing?.type === "winback_offer" && (
              <View style={{ gap: 6 }}>
                <Text style={styles.previewLabel}>{t.suggestions.offerAmountLabel}</Text>
                <TextInput
                  value={editOffer}
                  onChangeText={setEditOffer}
                  keyboardType="numeric"
                  style={styles.input}
                />
              </View>
            )}

            {editing?.type !== "restock_order" && (
              <View style={{ gap: 6 }}>
                <Text style={styles.previewLabel}>{t.suggestions.messageLabel}</Text>
                <TextInput
                  value={editMessage}
                  onChangeText={setEditMessage}
                  multiline
                  numberOfLines={3}
                  style={[styles.input, { minHeight: 84, textAlignVertical: "top", paddingTop: 10 }]}
                />
              </View>
            )}

            <View style={styles.actionRow}>
              <EditorialButton title={t.common.cancel} variant="secondary" onPress={() => setEditing(null)} />
              <EditorialButton
                title={t.suggestions.saveAndApprove}
                loading={busyId === editing?.id}
                onPress={() => {
                  if (!editing) return;
                  if (editing.type === "restock_order") {
                    setEditing(null);
                    router.push("/(tabs)/stock");
                    return;
                  }
                  const offerNum = editing.type === "winback_offer" ? Number(editOffer) : undefined;
                  void handleApprove(editing, {
                    ...(editMessage.trim() ? { message: editMessage.trim() } : {}),
                    ...(offerNum && Number.isFinite(offerNum) ? { offerAmount: offerNum } : {}),
                  });
                }}
                style={{ flex: 1 }}
              />
            </View>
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
  content: {
    padding: SPACING.md,
    paddingBottom: 36,
    gap: SPACING.md,
  },
  chipsRow: {
    flexDirection: "row",
    gap: 8,
    paddingBottom: 2,
  },
  chip: {
    minHeight: 42,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    justifyContent: "center",
  },
  chipActive: {
    backgroundColor: COLORS.inkPrimary,
    borderColor: COLORS.inkPrimary,
  },
  chipText: {
    fontFamily: FONTS.medium,
    fontSize: 12,
    color: COLORS.inkPrimary,
  },
  chipTextActive: {
    color: COLORS.white,
  },
  emptyPendingCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  emptyTitle: {
    fontFamily: FONTS.hindiSemibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  emptySub: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  cardTopLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  typeIconBox: {
    width: 40,
    height: 40,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: {
    fontFamily: FONTS.bold,
    fontSize: 17,
    lineHeight: 23,
    color: COLORS.inkPrimary,
  },
  whyText: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.inkSecondary,
  },
  previewBox: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    padding: 10,
    gap: 4,
  },
  previewLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.9,
    color: COLORS.inkSecondary,
  },
  previewText: {
    fontFamily: FONTS.serifItalic,
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkPrimary,
  },
  itemLine: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 4,
  },
  undoInlineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderSubtle,
  },
  undoWindowText: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkSecondary,
  },
  undoLinkText: {
    fontFamily: FONTS.medium,
    fontSize: 13,
    color: COLORS.accentInk,
    textDecorationLine: "underline",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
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
