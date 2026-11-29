import React, { memo, useCallback, useEffect, useState } from "react";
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
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import {
  queryKeys,
  useApproveProposal,
  useProposals,
  useRejectProposal,
  useUndoProposal,
} from "@/api/hooks";
import { queryClient } from "@/api/queryClient";
import type { ProposalCategory, ProposalEdits, ProposalRestockItem, ProposalView } from "@/api/types";
import {
  EditorialBadge,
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
  TextLink,
} from "@/components/FoundationUI";
import { BoxIcon, CheckCircleIcon, HeartIcon, MicIcon, SparkleIcon, TrendingDownIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR, minutesRemaining } from "@/utils/format";
import { hapticLight, hapticSuccess } from "@/utils/haptics";
import { friendlyError } from "@/utils/errors";
import { useVoiceAgent } from "@/voice/VoiceAgentProvider";

type FilterKey = "all" | ProposalCategory;

/** Server sends `category`; older API builds don't, so derive it from type + payload. */
function categoryOf(p: ProposalView): ProposalCategory | null {
  if (p.category) return p.category;
  if (p.type === "restock_order") return p.payload?.festival ? "festive_restock" : "stock_order";
  if (p.type === "udhaar_reminder") return "udhaar";
  if (p.type === "payment_followup") return "payment";
  if (p.type === "clearance_offer") return "clearance";
  return null;
}

function festivalName(p: ProposalView): string | null {
  const f = p.payload?.festival;
  if (typeof f === "string") return f;
  if (f && typeof f === "object" && "name" in f) return String((f as { name?: unknown }).name ?? "") || null;
  return null;
}

const paramToFilter = (f?: string): FilterKey | null =>
  f === "udhaar" ? "udhaar"
  : f === "restock" || f === "stock_order" ? "stock_order"
  : f === "festive_restock" ? "festive_restock"
  : f === "payment" ? "payment"
  : f === "clearance" ? "clearance"
  : f === "all" || f === "regulars" ? "all" : null;
type SegmentMode = "pending" | "history";

const ProposalCard = memo(function ProposalCard({
  p,
  focused,
  justApproved,
  busy,
  undoing,
  whyPrefix,
  whatsappPreviewLabel,
  reviewOrderBtnLabel,
  rejectLabel,
  approveLabel,
  editLabel,
  undoLabel,
  restockSummaryText,
  festivalText,
  customerLine,
  undoAvailableText,
  badgeNode,
  iconNode,
  onFocus,
  onApprove,
  onEdit,
  onReject,
  onUndo,
  onReviewOrder,
}: {
  p: ProposalView;
  focused: boolean;
  justApproved: boolean;
  busy: boolean;
  undoing: boolean;
  whyPrefix: string;
  whatsappPreviewLabel: string;
  reviewOrderBtnLabel: string;
  rejectLabel: string;
  approveLabel: string;
  editLabel: string;
  undoLabel: string;
  restockSummaryText: string;
  festivalText: string | null;
  customerLine: string | null;
  undoAvailableText: string | null;
  badgeNode: React.ReactNode;
  iconNode: React.ReactNode;
  onFocus: (id: string) => void;
  onApprove: (p: ProposalView) => void;
  onEdit: (p: ProposalView) => void;
  onReject: (p: ProposalView) => void;
  onUndo: (id: string) => void;
  onReviewOrder: () => void;
}) {
  const isPending = p.status === "pending";
  const linkUrl = typeof p.payload?.link_url === "string" ? p.payload.link_url : null;
  const previewMessage =
    p.preview.message ?? (typeof p.payload?.message === "string" ? p.payload.message : null);
  const items = p.preview.items ?? [];
  const borderColor =
    focused && isPending
      ? COLORS.primary
      : p.type === "restock_order" && isPending
        ? COLORS.saffron
        : isPending
          ? COLORS.primary
          : p.status === "sent" || p.status === "won_back" || justApproved
            ? COLORS.successBorder
            : COLORS.borderDefault;

  return (
    <Pressable onPress={() => isPending && onFocus(p.id)}>
    <EditorialCard
      borderColor={borderColor}
      style={[
        { gap: 12 },
        focused && isPending ? { borderWidth: 2.5, backgroundColor: COLORS.canvasAlt } : undefined,
      ]}
    >
      <View style={styles.cardTop}>
        <View style={styles.cardTopLeft}>
          {iconNode}
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.cardTitle}>{p.title}</Text>
            {focused && isPending && (
              <Text style={styles.focusedTag}>● चयनित / Focused — बोलें “हाँ भेज दे”</Text>
            )}
            {justApproved && (
              <Text style={styles.bhejaTag}>Bheja ✓</Text>
            )}
            {festivalText && <Text style={styles.festivalTag}>{festivalText}</Text>}
            {customerLine && <Text style={styles.customerLine}>{customerLine}</Text>}
            <Text style={styles.whyText}>
              {whyPrefix} {p.reason}
            </Text>
          </View>
        </View>
        {badgeNode}
      </View>

      {p.type !== "restock_order" && !!previewMessage && (
        <View style={styles.waBubble}>
          <Text style={styles.previewLabel}>{whatsappPreviewLabel}</Text>
          <Text style={styles.previewText}>“{previewMessage}”</Text>
          {linkUrl && !previewMessage.includes(linkUrl) && (
            <Text style={styles.linkPreview} numberOfLines={1}>
              {linkUrl}
            </Text>
          )}
        </View>
      )}

      {p.type === "restock_order" && (
        <View style={styles.previewBox}>
          <Text style={styles.restockSummaryText}>{restockSummaryText}</Text>
          {items.slice(0, 4).map((item) => (
            <Text key={item.item_id} style={styles.itemLine}>
              • {item.name} × {item.qty} {item.unit ?? ""}
              {item.cost !== undefined ? ` (${formatINR(item.cost)})` : ""}
            </Text>
          ))}
        </View>
      )}

      {isPending && p.type === "restock_order" && (
        <View style={styles.actionRow}>
          <PrimaryButton
            title={reviewOrderBtnLabel}
            onPress={onReviewOrder}
            style={{ flex: 1, width: "auto" }}
          />
          <TextLink title={rejectLabel} onPress={() => onReject(p)} />
        </View>
      )}

      {isPending && p.type !== "restock_order" && (
        <View style={styles.actionRow}>
          <PrimaryButton
            title={approveLabel}
            loading={busy}
            onPress={() => onApprove(p)}
            style={{ flex: 1.2, width: "auto" }}
          />
          <SecondaryButton
            title={editLabel}
            disabled={busy}
            onPress={() => onEdit(p)}
            style={{ flex: 1, width: "auto" }}
          />
          <Pressable
            onPress={() => onReject(p)}
            disabled={busy}
            style={styles.rejectBtn}
          >
            <Text style={styles.rejectBtnText}>{rejectLabel}</Text>
          </Pressable>
        </View>
      )}

      {!isPending && undoAvailableText && (p.status === "sent" || p.status === "done") && (
        <View style={styles.undoInlineRow}>
          <Text style={styles.undoWindowText}>{undoAvailableText}</Text>
          <Pressable onPress={() => onUndo(p.id)} disabled={undoing}>
            <Text style={styles.undoLinkText}>{undoing ? "..." : undoLabel}</Text>
          </Pressable>
        </View>
      )}
    </EditorialCard>
    </Pressable>
  );
});

export default function SuggestionsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    filter?: string;
    proposed?: string;
    proposedTs?: string;
  }>();
  const insets = useSafeAreaInsets();
  const {
    setPendingSuggestions,
    dataVersion,
    bumpDataVersion,
    focusedProposalId,
    setFocusedProposalId,
    setVisibleProposalIds,
  } = useApp();
  const agent = useVoiceAgent();
  const { t, isHindi } = useTranslation();

  const approveMutation = useApproveProposal();
  const rejectMutation = useRejectProposal();
  const undoMutation = useUndoProposal();

  const filters: { key: FilterKey; label: string }[] = [
    { key: "all", label: t.suggestions.filterAll },
    { key: "stock_order", label: t.suggestions.filterStockOrder },
    { key: "festive_restock", label: t.suggestions.filterFestive },
    { key: "udhaar", label: t.suggestions.filterUdhaarCat },
    { key: "payment", label: t.suggestions.filterPayment },
    { key: "clearance", label: t.suggestions.filterClearance },
  ];

  const [segment, setSegment] = useState<SegmentMode>("pending");
  const [filter, setFilter] = useState<FilterKey>(() => paramToFilter(params.filter) ?? "all");
  const [prevParamFilter, setPrevParamFilter] = useState(params.filter);
  if (params.filter !== prevParamFilter) {
    setPrevParamFilter(params.filter);
    const next = paramToFilter(params.filter);
    if (next) setFilter(next);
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

  // Keep newly approved cards visible in place inside Pending with Sent ✓ + Undo
  const [justApprovedIds, setJustApprovedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Snackbar above bottom nav mic
  const [snackbar, setSnackbar] = useState<{
    proposalId: string;
    message: string;
    canUndo: boolean;
  } | null>(null);
  const [prevProposedTs, setPrevProposedTs] = useState<string | undefined>(undefined);
  if (params.proposedTs && params.proposedTs !== prevProposedTs) {
    setPrevProposedTs(params.proposedTs);
    const count = Number(params.proposed ?? "0");
    if (count > 0) {
      setSnackbar({
        proposalId: "",
        message: t.regulars.proposedSnackbar(count),
        canUndo: false,
      });
    }
  }

  useEffect(() => {
    if (!snackbar || snackbar.canUndo) return;
    const timer = setTimeout(() => setSnackbar(null), 5000);
    return () => clearTimeout(timer);
  }, [snackbar]);

  // Edit bottom sheet modal
  const [editing, setEditing] = useState<ProposalView | null>(null);
  const [editMessage, setEditMessage] = useState("");
  const [editOffer, setEditOffer] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  // Review-order sheet (restock_order): editable qty per line
  const [ordering, setOrdering] = useState<ProposalView | null>(null);
  const [orderLines, setOrderLines] = useState<ProposalRestockItem[]>([]);
  const [orderError, setOrderError] = useState<string | null>(null);

  const openOrder = (p: ProposalView) => {
    setOrderError(null);
    setOrderLines((p.preview.items ?? []).map((it) => ({ ...it })));
    setOrdering(p);
  };
  const lineUnitCost = (it: ProposalRestockItem) =>
    it.unit_cost ?? (it.cost !== undefined && it.qty > 0 ? it.cost / it.qty : 0);
  const stepLine = (itemId: string, dir: 1 | -1) => {
    hapticLight();
    setOrderLines((prev) =>
      prev.map((it) => {
        if (it.item_id !== itemId) return it;
        const step = it.pack_size && it.pack_size > 0 ? it.pack_size : 1;
        return { ...it, qty: Math.max(0, it.qty + dir * step) };
      }),
    );
  };
  const orderTotal = orderLines.reduce((sum, it) => sum + lineUnitCost(it) * it.qty, 0);

  // Reject bottom sheet modal (optional reason)
  const [rejecting, setRejecting] = useState<ProposalView | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await queryClient.fetchQuery({
        queryKey: queryKeys.proposals({ limit: 50 }),
        queryFn: () => api.listProposals({ limit: 50 }),
        staleTime: 0,
      });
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
      setError(friendlyError(err, t.suggestions.loadError));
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

  // Live refresh on socket proposal:updated / khata:updated (via dataVersion)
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

  const handleApprove = async (
    p: ProposalView,
    edits?: ProposalEdits,
  ) => {
    setBusyId(p.id);
    setError(null);
    try {
      const res = await approveMutation.mutateAsync({ id: p.id, edits });
      hapticSuccess();
      setEditing(null);
      setOrdering(null);
      setJustApprovedIds((prev) => new Set(prev).add(p.id));
      setSnackbar({
        proposalId: res.proposal.id,
        message: t.suggestions.executedSnackbar(res.proposal.typeLabel),
        canUndo: Boolean(res.proposal.undoableUntil),
      });
      bumpDataVersion();
      await load();
    } catch (err) {
      const msg = friendlyError(err, t.suggestions.approveError);
      if (ordering) setOrderError(msg);
      else if (editing) setEditError(msg);
      else setError(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejecting) return;
    const p = rejecting;
    const reason = rejectReason.trim() || undefined;
    setBusyId(p.id);
    setError(null);
    try {
      await rejectMutation.mutateAsync({ id: p.id, reason });
      setRejecting(null);
      setRejectReason("");
      setJustApprovedIds((prev) => {
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
      setSnackbar({
        proposalId: p.id,
        message: t.suggestions.rejectedSnackbar(p.typeLabel),
        canUndo: false,
      });
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(friendlyError(err, t.suggestions.rejectError));
    } finally {
      setBusyId(null);
    }
  };

  const handleUndo = async (proposalId: string) => {
    setError(null);
    try {
      const res = await undoMutation.mutateAsync(proposalId);
      setJustApprovedIds((prev) => {
        const next = new Set(prev);
        next.delete(proposalId);
        return next;
      });
      setSnackbar({
        proposalId,
        message: t.suggestions.undoneSnackbar(res.proposal.typeLabel),
        canUndo: false,
      });
      bumpDataVersion();
      await load();
    } catch (err) {
      setError(friendlyError(err, t.common.undoFailed));
    }
  };

  const openEdit = (p: ProposalView) => {
    setEditError(null);
    setEditMessage(p.preview.message ?? "");
    setEditOffer(p.preview.offerAmount !== null ? String(p.preview.offerAmount) : "");
    setEditing(p);
  };

  const maxAllowedOffer =
    typeof editing?.payload?.max_offer_amount === "number"
      ? editing.payload.max_offer_amount
      : 30;

  const totalPendingCount = proposals.filter((p) => p.status === "pending").length;
  const totalHistoryCount = proposals.filter((p) => p.status !== "pending").length;

  const categoryFiltered = filter === "all" ? proposals : proposals.filter((p) => categoryOf(p) === filter);
  const visible =
    segment === "pending"
      ? categoryFiltered.filter((p) => p.status === "pending" || justApprovedIds.has(p.id))
      : categoryFiltered.filter((p) => p.status !== "pending");

  const visiblePendingIdsKey = visible.filter((p) => p.status === "pending").map((p) => p.id).join(",");
  useEffect(() => {
    setVisibleProposalIds(visiblePendingIdsKey ? visiblePendingIdsKey.split(",") : []);
    return () => {
      setVisibleProposalIds([]);
      setFocusedProposalId(null);
    };
  }, [visiblePendingIdsKey, setVisibleProposalIds, setFocusedProposalId]);

  const lastVoiceEvtRef = React.useRef<number>(0);
  useEffect(() => {
    const evt = agent.lastVoiceProposalEvent;
    if (!evt || evt.at === lastVoiceEvtRef.current) return;
    lastVoiceEvtRef.current = evt.at;
    const timer = setTimeout(() => {
      if (evt.action === "approved") {
        setJustApprovedIds((prev) => new Set(prev).add(evt.id));
        hapticSuccess();
        setSnackbar({
          proposalId: evt.id,
          message: "Bheja ✓",
          canUndo: true,
        });
      }
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [agent.lastVoiceProposalEvent, load]);

  const statusBadge = (p: ProposalView) => {
    switch (p.status) {
      case "pending":
        return <Chip label={t.suggestions.statusPending} tone="saffron" />;
      case "sent":
        return <Chip label={t.suggestions.sentBadge} tone="green" />;
      case "done":
        return <Chip label={t.suggestions.statusDone} tone="green" />;
      case "won_back":
        return <Chip label={t.suggestions.statusWonBack} tone="green" />;
      case "rejected":
        return <Chip label={t.suggestions.statusRejected} tone="neutral" />;
      case "undone":
        return <Chip label={t.suggestions.statusUndone} tone="saffron" />;
      case "failed":
        return <Chip label={t.suggestions.statusFailed} tone="red" />;
      default:
        return <Chip label={p.status} tone="neutral" />;
    }
  };

  const iconFor = (p: ProposalView) => {
    if (p.status === "sent" || p.status === "done" || p.status === "won_back") {
      return (
        <View style={[styles.typeIconBox, { backgroundColor: COLORS.successBg, borderColor: COLORS.successBorder }]}>
          <CheckCircleIcon size={20} color={COLORS.moneyIn} />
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
          <HeartIcon size={20} color={COLORS.primary} />
        </View>
      );
    }
    if (p.type === "clearance_offer") {
      return (
        <View style={[styles.typeIconBox, { backgroundColor: COLORS.accentSoft, borderColor: COLORS.saffron }]}>
          <TrendingDownIcon size={20} color={COLORS.accentInk} />
        </View>
      );
    }
    return (
      <View style={[styles.typeIconBox, { backgroundColor: COLORS.accentSoft, borderColor: COLORS.saffron }]}>
        <SparkleIcon size={20} color={COLORS.accentInk} />
      </View>
    );
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <SubScreenHeader onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))} title={t.suggestions.title} />

      <FlatList
        data={loading && proposals.length === 0 ? [] : visible}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setJustApprovedIds(new Set());
              setRefreshing(true);
              void load();
            }}
            tintColor={COLORS.primary}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <EditorialBadge
              tone="accent"
              label={t.suggestions.aiTrustBadge}
              icon={<SparkleIcon size={15} color={COLORS.accentInk} />}
            />

            <View style={styles.segmentWrap}>
              <Pressable
                onPress={() => setSegment("pending")}
                style={[styles.segmentBtn, segment === "pending" && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, segment === "pending" && styles.segmentTextActive]}>
                  {t.suggestions.tabPending(totalPendingCount)}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setJustApprovedIds(new Set());
                  setSegment("history");
                }}
                style={[styles.segmentBtn, segment === "history" && styles.segmentBtnActive]}
              >
                <Text style={[styles.segmentText, segment === "history" && styles.segmentTextActive]}>
                  {t.suggestions.tabHistory(totalHistoryCount)}
                </Text>
              </Pressable>
            </View>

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

            {error && proposals.length > 0 && (
              <ErrorBanner
                message={error}
                onRetry={() => {
                  setRefreshing(true);
                  void load();
                }}
              />
            )}
          </View>
        }
        ListEmptyComponent={
          loading && proposals.length === 0 ? (
            <View style={{ gap: SPACING.sm }}>
              <Skeleton height={160} />
              <Skeleton height={160} />
            </View>
          ) : error && proposals.length === 0 ? (
            <ErrorState
              title={t.suggestions.loadError}
              detail={error}
              onRetry={() => {
                setLoading(true);
                void load();
              }}
            />
          ) : (
            <EditorialCard>
              <EmptyState
                title={filter !== "all" ? t.suggestions.noCategory : segment === "pending" ? t.suggestions.noPending : t.suggestions.emptyHistory}
                detail={segment === "pending" ? t.suggestions.pastActionsSub : undefined}
              />
            </EditorialCard>
          )
        }
        renderItem={({ item: p }) => {
          const undoMins = minutesRemaining(p.undoableUntil);
          const items = p.preview.items ?? [];
          const restockTotal =
            typeof p.payload?.total === "number"
              ? p.payload.total
              : typeof p.payload?.estimated_cost === "number"
                ? p.payload.estimated_cost
                : items.reduce((sum, it) => sum + (it.cost ?? 0), 0);
          const supplierName =
            p.supplier?.name ??
            (typeof p.payload?.supplier === "object" && p.payload.supplier !== null
              ? String((p.payload.supplier as { name?: string }).name ?? "")
              : "");
          return (
            <ProposalCard
              p={p}
              focused={focusedProposalId === p.id}
              justApproved={justApprovedIds.has(p.id)}
              busy={busyId === p.id}
              undoing={undoMutation.isPending}
              whyPrefix={t.suggestions.whyPrefix}
              whatsappPreviewLabel={t.suggestions.whatsappPreview}
              reviewOrderBtnLabel={t.suggestions.reviewOrderBtn}
              rejectLabel={t.suggestions.reject}
              approveLabel={t.suggestions.approve}
              editLabel={t.suggestions.edit}
              undoLabel={t.common.undo}
              restockSummaryText={t.suggestions.restockSummary(
                items.length,
                formatINR(restockTotal),
                supplierName,
              )}
              festivalText={festivalName(p) && categoryOf(p) === "festive_restock" ? t.suggestions.festivalTag(festivalName(p) ?? "") : null}
              customerLine={
                p.type === "clearance_offer"
                  ? t.suggestions.clearanceSummary(
                      `${Number(p.payload?.aged_qty ?? 0)} ${String(p.payload?.unit ?? "")}`,
                      Number(p.payload?.oldest_age_days ?? 0),
                      formatINR(Number(p.payload?.sell_price ?? 0)),
                      formatINR(Number(p.payload?.offer_price ?? 0)),
                      Array.isArray(p.payload?.recipients) ? p.payload.recipients.length : 0,
                    )
                  : p.type !== "restock_order" && p.customer?.name
                  ? t.suggestions.customerAmount(p.customer.name, formatINR(p.preview.amount ?? Number(p.payload?.amount ?? 0)))
                  : null
              }
              undoAvailableText={undoMins > 0 ? t.suggestions.undoAvailable(undoMins) : null}
              badgeNode={statusBadge(p)}
              iconNode={iconFor(p)}
              onFocus={(id) => {
                hapticLight();
                setFocusedProposalId(focusedProposalId === id ? null : id);
              }}
              onApprove={(prop) => void handleApprove(prop)}
              onEdit={openEdit}
              onReject={(prop) => {
                setRejectReason("");
                setRejecting(prop);
              }}
              onUndo={(id) => void handleUndo(id)}
              onReviewOrder={() => openOrder(p)}
            />
          );
        }}
      />

      {snackbar && (
        <Snackbar
          message={snackbar.message}
          onUndo={snackbar.canUndo ? () => void handleUndo(snackbar.proposalId) : undefined}
          undoLabel={undoMutation.isPending ? "..." : t.common.undo}
        />
      )}

      {/* Floating voice mic button for hands-free proposal actions */}
      <Pressable
        onPress={() => void agent.toggleListening()}
        style={[
          styles.voiceFab,
          { bottom: Math.max(18, insets.bottom + 12) },
          agent.status === "listening" && styles.voiceFabListening,
        ]}
        accessibilityRole="button"
        accessibilityLabel={isHindi ? "सुझाव के लिए बोलें" : "Speak suggestion command"}
      >
        <MicIcon size={22} color={COLORS.white} />
        <Text style={styles.voiceFabText}>
          {agent.status === "listening"
            ? isHindi ? "सुन रहा हूँ…" : "Listening…"
            : agent.status === "thinking"
              ? "…"
              : isHindi ? "बोलें" : "Voice"}
        </Text>
      </Pressable>

      {/* Edit Proposal Bottom Sheet */}
      <Modal
        visible={Boolean(editing)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditing(null)}
      >
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.inkPrimary}>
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
                <Text style={styles.previewLabel}>
                  {t.suggestions.offerAmountLabel(maxAllowedOffer)}
                </Text>
                <TextInput
                  value={editOffer}
                  onChangeText={setEditOffer}
                  keyboardType="numeric"
                  style={styles.input}
                />
              </View>
            )}

            <View style={{ gap: 6 }}>
              <Text style={styles.previewLabel}>{t.suggestions.messageLabel}</Text>
              <TextInput
                value={editMessage}
                onChangeText={setEditMessage}
                multiline
                numberOfLines={3}
                style={[styles.input, { minHeight: 88, textAlignVertical: "top", paddingTop: 10 }]}
              />
            </View>

            <View style={styles.actionRow}>
              <SecondaryButton
                title={t.common.cancel}
                onPress={() => setEditing(null)}
                style={{ flex: 1, width: "auto" }}
              />
              <PrimaryButton
                title={t.suggestions.saveAndApprove}
                loading={busyId === editing?.id}
                onPress={() => {
                  if (!editing) return;
                  if (editing.type === "winback_offer") {
                    const offerNum = Number(editOffer);
                    if (!Number.isFinite(offerNum) || offerNum <= 0) {
                      setEditError(t.common.invalidPositiveAmount);
                      return;
                    }
                    if (offerNum > maxAllowedOffer) {
                      setEditError(t.suggestions.offerMaxError(maxAllowedOffer));
                      return;
                    }
                    void handleApprove(editing, {
                      ...(editMessage.trim() ? { message: editMessage.trim() } : {}),
                      offerAmount: offerNum,
                    });
                    return;
                  }
                  void handleApprove(editing, {
                    ...(editMessage.trim() ? { message: editMessage.trim() } : {}),
                  });
                }}
                style={{ flex: 1.4, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {/* Review Order Bottom Sheet (stock / festive restock) */}
      <Modal visible={Boolean(ordering)} transparent animationType="slide" onRequestClose={() => setOrdering(null)}>
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.saffron}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                  {t.suggestions.orderSheetTitle}
                </Text>
                {ordering && (
                  <Text style={styles.whyText}>
                    {ordering.supplier?.name ?? ""}
                    {festivalName(ordering) ? ` · ${t.suggestions.festivalTag(festivalName(ordering) ?? "")}` : ""}
                  </Text>
                )}
              </View>
              <Pressable onPress={() => setOrdering(null)} accessibilityLabel={t.common.close}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            {orderError && <ErrorBanner message={orderError} />}

            <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 4 }}>
              {orderLines.map((it) => (
                <View key={it.item_id} style={[styles.orderLine, it.qty === 0 && { opacity: 0.5 }]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.orderName}>{it.name}</Text>
                    <Text style={styles.whyText}>
                      {formatINR(Math.round(lineUnitCost(it) * it.qty))}
                      {it.pack_size && it.pack_size > 1 ? ` · ${t.suggestions.packHint(it.pack_size, it.unit ?? "")}` : ""}
                    </Text>
                  </View>
                  <View style={styles.stepper}>
                    <Pressable onPress={() => stepLine(it.item_id, -1)} style={styles.stepBtn}
                      accessibilityLabel={t.stock.decreaseQty(it.name)} disabled={it.qty === 0}>
                      <Text style={styles.stepBtnText}>−</Text>
                    </Pressable>
                    <Text style={styles.stepQty}>{it.qty} {it.unit ?? ""}</Text>
                    <Pressable onPress={() => stepLine(it.item_id, 1)} style={styles.stepBtn}
                      accessibilityLabel={t.stock.increaseQty(it.name)}>
                      <Text style={styles.stepBtnText}>+</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </ScrollView>

            <View style={styles.orderTotalRow}>
              <Text style={styles.previewLabel}>{t.suggestions.orderTotal}</Text>
              <Text style={styles.orderTotalValue}>{formatINR(Math.round(orderTotal))}</Text>
            </View>

            <View style={styles.actionRow}>
              <SecondaryButton title={t.common.cancel} onPress={() => setOrdering(null)} style={{ flex: 1, width: "auto" }} />
              <PrimaryButton
                title={t.suggestions.approveOrder}
                loading={busyId === ordering?.id}
                onPress={() => {
                  if (!ordering) return;
                  if (orderLines.every((it) => it.qty === 0)) {
                    setOrderError(t.suggestions.emptyOrderError);
                    return;
                  }
                  void handleApprove(ordering, {
                    items: orderLines.map((it) => ({ itemId: it.item_id, qty: it.qty })),
                  });
                }}
                style={{ flex: 1.4, width: "auto" }}
              />
            </View>
          </EditorialCard>
        </View>
      </Modal>

      {/* Reject Proposal Optional Reason Bottom Sheet */}
      <Modal
        visible={Boolean(rejecting)}
        transparent
        animationType="slide"
        onRequestClose={() => setRejecting(null)}
      >
        <View style={styles.sheetBackdrop}>
          <EditorialCard style={styles.sheetCard} borderColor={COLORS.inkPrimary}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {t.suggestions.rejectModalTitle}
              </Text>
              <Pressable onPress={() => setRejecting(null)} accessibilityLabel={t.common.close}>
                <Text style={styles.closeText}>✕</Text>
              </Pressable>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={styles.previewLabel}>{t.suggestions.rejectReasonLabel}</Text>
              <TextInput
                value={rejectReason}
                onChangeText={setRejectReason}
                placeholder={t.suggestions.rejectReasonPlaceholder}
                placeholderTextColor={COLORS.inkMuted}
                style={styles.input}
                autoFocus
              />
            </View>

            <View style={styles.actionRow}>
              <SecondaryButton
                title={t.common.cancel}
                onPress={() => setRejecting(null)}
                style={{ flex: 1, width: "auto" }}
              />
              <EditorialButton
                title={t.suggestions.rejectConfirmBtn}
                loading={busyId === rejecting?.id}
                onPress={() => void handleConfirmReject()}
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
  screen: {
    flex: 1,
    backgroundColor: COLORS.canvasPrimary,
  },
  content: {
    padding: SPACING.md,
    paddingBottom: 120,
    gap: SPACING.md,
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
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  chipTextActive: {
    color: COLORS.white,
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
  waBubble: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.successBg,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
    padding: 12,
    gap: 4,
  },
  previewBox: {
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    padding: 12,
    gap: 4,
  },
  restockSummaryText: {
    fontFamily: FONTS.semibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
    marginBottom: 4,
  },
  previewLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.9,
    color: COLORS.inkSecondary,
  },
  previewText: {
    fontFamily: FONTS.serifItalic,
    fontSize: 15,
    lineHeight: 21,
    color: COLORS.inkPrimary,
  },
  linkPreview: {
    fontFamily: FONTS.mono,
    fontSize: 12,
    color: COLORS.primary,
    marginTop: 2,
  },
  itemLine: {
    fontFamily: FONTS.regular,
    fontSize: 13,
    color: COLORS.inkPrimary,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingTop: 4,
  },
  rejectBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: "center",
  },
  rejectBtnText: {
    fontFamily: FONTS.medium,
    fontSize: 15,
    color: COLORS.inkSecondary,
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
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.primary,
    textDecorationLine: "underline",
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
    alignItems: "center",
    justifyContent: "space-between",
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
  festivalTag: {
    alignSelf: "flex-start",
    fontFamily: FONTS.semibold,
    fontSize: 12,
    color: COLORS.accentInk,
    backgroundColor: COLORS.accentSoft,
    borderRadius: RADII.sm,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: "hidden",
  },
  customerLine: {
    fontFamily: FONTS.semibold,
    fontSize: 14,
    color: COLORS.primary,
  },
  orderLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  orderName: {
    fontFamily: FONTS.semibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepBtn: {
    width: 40,
    height: 40,
    borderRadius: RADII.full,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.white,
  },
  stepBtnText: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    color: COLORS.primary,
  },
  stepQty: {
    minWidth: 56,
    textAlign: "center",
    fontFamily: FONTS.semibold,
    fontSize: 15,
    color: COLORS.inkPrimary,
  },
  orderTotalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  orderTotalValue: {
    fontFamily: FONTS.bold,
    fontSize: 20,
    color: COLORS.inkPrimary,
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
  focusedTag: {
    alignSelf: "flex-start",
    fontFamily: FONTS.semibold,
    fontSize: 11,
    color: COLORS.primary,
    backgroundColor: COLORS.successBg,
    borderRadius: RADII.sm,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: "hidden",
  },
  bhejaTag: {
    alignSelf: "flex-start",
    fontFamily: FONTS.bold,
    fontSize: 12,
    color: COLORS.successInk,
    backgroundColor: COLORS.successBg,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
    borderRadius: RADII.sm,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: "hidden",
  },
  voiceFab: {
    position: "absolute",
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    height: 48,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  voiceFabListening: {
    backgroundColor: COLORS.saffron,
  },
  voiceFabText: {
    fontFamily: FONTS.bold,
    fontSize: 13,
    color: COLORS.white,
  },
});
