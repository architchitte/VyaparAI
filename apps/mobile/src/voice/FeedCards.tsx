import React, { useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInUp, SlideInRight } from "react-native-reanimated";
import { useRouter } from "expo-router";
import { api } from "@/api/client";
import type {
  AgentActionResult,
  CashSaleDraft,
  CashSaleLine,
  PaymentCheckResponse,
  PaymentEvent,
  ProposalView,
  Vendor,
  VoiceCommandResponse,
} from "@/api/types";
import { EditorialCard } from "@/components/EditorialUI";
import { Amount, Chip, PrimaryButton, SecondaryButton, TextLink } from "@/components/FoundationUI";
import { CheckCircleIcon, VolumeIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";
import { DraftCard } from "./DraftCard";
import { cardStyles } from "./KhataDraftCard";
import { useDraftVoiceReply, useVoiceAgent, type AgentActionFeedState } from "./VoiceAgentProvider";

const ROUTES: Record<string, string> = {
  home: "/",
  restock: "/restock",
  regulars: "/regulars",
  briefing: "/briefing",
  khata: "/khata",
  suggestions: "/suggestions",
  inventory: "/inventory",
  vendors: "/vendors",
  loan: "/loan",
  dashboard: "/(tabs)/dashboard",
  profile: "/profile",
  audit: "/audit",
  "payment-check": "/payment-check",
};

function useL() {
  const { isHindi } = useTranslation();
  return (hi: string, en: string) => (isHindi ? hi : en);
}

export function UserBubble({ text }: { text: string }) {
  return (
    <Animated.View entering={FadeInUp} style={styles.userBubble}>
      <Text style={styles.userText}>“{text}”</Text>
    </Animated.View>
  );
}

function ReplayButton({ res }: { res: VoiceCommandResponse }) {
  const { replay } = useVoiceAgent();
  const { t } = useTranslation();
  return (
    <Pressable onPress={() => replay(res)} accessibilityLabel={t.speak.replayAccessibility} style={cardStyles.iconBtn}>
      <VolumeIcon size={18} color={COLORS.primary} />
    </Pressable>
  );
}

/** AI reply (ask / stock_query / navigate / follow-up questions / unknown). */
export function ReplyCard({ res }: { res: VoiceCommandResponse }) {
  const router = useRouter();
  const { t } = useTranslation();
  const target = res.navigateTo ?? (res.result.kind === "navigate" ? res.result.screen : undefined);
  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
        <View style={cardStyles.header}>
          <Text style={[styles.replyText, { flex: 1 }]}>{res.replyText}</Text>
          <ReplayButton res={res} />
        </View>
        {target && ROUTES[target] && (
          <SecondaryButton title={t.speak.openScreen(target)} onPress={() => router.push(ROUTES[target] as never)} />
        )}
      </EditorialCard>
    </Animated.View>
  );
}

/** Sales / khata balance / khata total. */
export function SummaryCard({ res }: { res: VoiceCommandResponse }) {
  const router = useRouter();
  const { t } = useTranslation();
  const r = res.result;
  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
        <View style={cardStyles.header}>
          <Text style={[styles.replyText, { flex: 1 }]}>{res.replyText}</Text>
          <ReplayButton res={res} />
        </View>
        {r.kind === "sales" && (
          <View style={cardStyles.amountBox}>
            <View><Text style={cardStyles.label}>{t.speak.todaysSalesLabel}</Text><Amount value={r.todaySales} size={26} /></View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={cardStyles.label}>{t.speak.paymentsLabel}</Text>
              <Text style={styles.big}>{r.todayPaymentsCount}</Text>
            </View>
          </View>
        )}
        {r.kind === "khata_balance" && (
          <Pressable style={cardStyles.amountBox}
            onPress={() => router.push({ pathname: "/customer/[id]", params: { id: r.customer.customerId } })}>
            <View><Text style={cardStyles.label}>{r.customer.name}</Text><Amount value={r.balance} size={26} /></View>
            <Text style={styles.link}>{t.speak.openLedger}</Text>
          </Pressable>
        )}
        {r.kind === "khata_total" && (
          <Pressable style={cardStyles.amountBox} onPress={() => router.push("/khata")}>
            <View><Text style={cardStyles.label}>{t.speak.totalDueCustomers(r.customersWithDues)}</Text><Amount value={r.totalDue} size={26} /></View>
            <Text style={styles.link}>{t.speak.openKhata}</Text>
          </Pressable>
        )}
      </EditorialCard>
    </Animated.View>
  );
}

export function PaymentCheckCard({ res }: { res: VoiceCommandResponse }) {
  const router = useRouter();
  const L = useL();
  const { setPaymentHandoff } = useApp();
  const check = res.result as PaymentCheckResponse & { kind: "payment_check" };
  const ok = check.status === "received";
  const tone = ok ? "green" : check.status === "pending" ? "saffron" : "red";
  const label =
    check.status === "received" ? L("आ गया ✓", "Received ✓")
    : check.status === "pending" ? L("रुका हुआ", "Pending")
    : check.status === "failed" ? L("फ़ेल", "Failed")
    : L("नहीं आया", "Not received");
  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={ok ? COLORS.successInk : COLORS.warning} style={{ gap: 10 }}>
        <View style={cardStyles.header}>
          <View style={{ flex: 1, gap: 4 }}>
            <Chip tone={tone} label={label} />
            <Amount value={check.amount} size={26} variant={ok ? "in" : "neutral"} />
          </View>
          <ReplayButton res={res} />
        </View>
        <Text style={styles.replyText}>{res.replyText}</Text>
        <TextLink
          title={L("पूरी जानकारी", "Details")}
          onPress={() => {
            setPaymentHandoff({
              transcript: res.transcript, check, replyText: res.replyText, replySpeech: res.replySpeech,
              replyAudioBase64: res.replyAudioBase64, replyAudioMimeType: res.replyAudioMimeType,
            });
            router.push({ pathname: "/payment-check", params: { amount: String(check.amount) } });
          }}
        />
      </EditorialCard>
    </Animated.View>
  );
}

type Phase = "draft" | "saving" | "saved" | "undone" | "cancelled";

export function CashSaleCard({ res, onCancel }: { res: VoiceCommandResponse; onCancel: () => void }) {
  const L = useL();
  const { bumpDataVersion } = useApp();
  const { showSnackbar } = useVoiceAgent();
  const draft = (res.result as { draft?: CashSaleDraft }).draft ?? { items: [], amount: 0 };
  const [lines, setLines] = useState<CashSaleLine[]>(draft.items);
  const [phase, setPhase] = useState<Phase>("draft");
  const [err, setErr] = useState<string | null>(null);
  const [stockAfter, setStockAfter] = useState<Record<string, number>>({});

  const unitPrice = (l: CashSaleLine) => {
    const orig = draft.items.find((d) => d.itemId === l.itemId);
    return orig && orig.qty > 0 ? orig.lineTotal / orig.qty : 0;
  };
  const setQty = (itemId: string, delta: number) =>
    setLines((prev) =>
      prev.map((l) => {
        if (l.itemId !== itemId) return l;
        const qty = Math.max(0, Math.round((l.qty + delta) * 100) / 100);
        return { ...l, qty, lineTotal: Math.round(qty * unitPrice(l)) };
      }),
    );
  const total = lines.reduce((a, l) => a + l.lineTotal, 0);
  const valid = lines.filter((l) => l.qty > 0);

  const save = async () => {
    setErr(null);
    setPhase("saving");
    try {
      const sale = await api.cashSale({ items: valid.map(({ itemId, qty }) => ({ itemId, qty })) });
      hapticSuccess();
      setPhase("saved");
      setStockAfter(Object.fromEntries(sale.items.map((i) => [i.itemId, i.newStock])));
      bumpDataVersion();
      showSnackbar({
        message: L(`${formatINR(sale.amount)} नकद बिक्री सेव हुई`, `Cash sale ${formatINR(sale.amount)} saved`),
        onUndo: () => {
          api.undoCashSale(sale.saleId)
            .then(() => {
              setPhase("undone");
              bumpDataVersion();
              showSnackbar({ message: L("बिक्री वापस ली", "Sale undone") }, 3000);
            })
            .catch((e) => showSnackbar({ message: e instanceof Error ? e.message : "Undo failed" }, 4000));
        },
      });
    } catch (e) {
      setPhase("draft");
      setErr(e instanceof Error ? e.message : "Save failed");
    }
  };

  const cancelDraft = () => { setPhase("cancelled"); onCancel(); };
  // "Haan, save karo" / "nahi" by voice while the draft waits
  useDraftVoiceReply(phase === "draft" && valid.length > 0, save, cancelDraft);

  const editable = phase === "draft" || phase === "saving";

  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={COLORS.inkPrimary} style={{ gap: 12 }}>
        <View style={cardStyles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[cardStyles.title, { fontFamily: FONTS.hindiBold }]}>{L("नकद बिक्री", "Cash sale")}</Text>
            <Text style={cardStyles.label}>Cash sale</Text>
          </View>
          <ReplayButton res={res} />
        </View>
        {lines.map((l) => (
          <View key={l.itemId} style={styles.line}>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemName}>{l.name}</Text>
              <Text style={styles.muted}>
                {formatINR(l.lineTotal)}
                {stockAfter[l.itemId] !== undefined ? `  ·  ${L("बचा", "left")} ${stockAfter[l.itemId]} ${l.unit}` : ""}
              </Text>
            </View>
            {editable && (
              <Pressable onPress={() => setQty(l.itemId, -1)} style={styles.step} hitSlop={6}><Text style={styles.stepText}>−</Text></Pressable>
            )}
            <Text style={styles.qty}>{l.qty} {l.unit}</Text>
            {editable && (
              <Pressable onPress={() => setQty(l.itemId, 1)} style={styles.step} hitSlop={6}><Text style={styles.stepText}>+</Text></Pressable>
            )}
          </View>
        ))}
        <View style={cardStyles.amountBox}>
          <Text style={cardStyles.label}>{L("कुल", "Total")}</Text>
          <Amount value={total} size={24} />
        </View>
        {err && <Text style={cardStyles.warn}>{err}</Text>}
        {editable ? (
          <View style={cardStyles.btnRow}>
            <SecondaryButton title={L("रद्द करें", "Cancel")} onPress={cancelDraft} style={{ flex: 1, width: "auto" }} />
            <PrimaryButton title={L("हाँ, सेव करो", "Haan, save karo")} loading={phase === "saving"} disabled={!valid.length}
              onPress={() => void save()} style={{ flex: 1.4, width: "auto" }} />
          </View>
        ) : (
          <Chip tone={phase === "saved" ? "green" : "neutral"} label={phase === "saved" ? L("सेव हो गया ✓", "Saved ✓") : L("वापस लिया", "Undone")} />
        )}
      </EditorialCard>
    </Animated.View>
  );
}

export function LivePaymentCard({ payment }: { payment: PaymentEvent }) {
  const L = useL();
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setFresh(false), 2500);
    return () => clearTimeout(timer);
  }, []);
  const name = payment.displayName || payment.transaction.name || L("ग्राहक", "Customer");
  return (
    <Animated.View entering={SlideInRight.springify().damping(16)}>
      <View style={[styles.live, fresh && styles.liveFresh]}>
        <CheckCircleIcon size={26} color={COLORS.white} />
        <View style={{ flex: 1 }}>
          <Text style={styles.liveAmt}>{formatINR(payment.transaction.amount)} {L("आए", "received")}</Text>
          <Text style={styles.liveSub}>{name} · Paytm{payment.verified ? " ✓" : ""}</Text>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  userBubble: { alignSelf: "flex-end", maxWidth: "85%", backgroundColor: COLORS.accentSoft, borderColor: COLORS.saffron, borderWidth: 1, borderRadius: RADII.lg, borderBottomRightRadius: 4, paddingHorizontal: 14, paddingVertical: 10 },
  userText: { fontFamily: FONTS.serifItalic, fontSize: 15, color: COLORS.inkPrimary },
  replyText: { fontFamily: FONTS.hindiSemibold, fontSize: 16, lineHeight: 24, color: COLORS.inkPrimary },
  big: { fontFamily: FONTS.bold, fontSize: 17, color: COLORS.inkPrimary },
  link: { fontFamily: FONTS.semibold, fontSize: 13, color: COLORS.primary, textDecorationLine: "underline" },
  line: { flexDirection: "row", alignItems: "center", gap: 10 },
  itemName: { fontFamily: FONTS.semibold, fontSize: 15, color: COLORS.inkPrimary },
  muted: { fontFamily: FONTS.regular, fontSize: 13, color: COLORS.inkSecondary },
  step: { width: 36, height: 36, borderRadius: RADII.full, borderWidth: 1, borderColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  stepText: { fontFamily: FONTS.bold, fontSize: 18, color: COLORS.primary },
  qty: { minWidth: 52, textAlign: "center", fontFamily: FONTS.bold, fontSize: 15, color: COLORS.inkPrimary },
  live: { flexDirection: "row", alignItems: "center", gap: 12, padding: SPACING.md, borderRadius: RADII.lg, backgroundColor: COLORS.successInk },
  liveFresh: { borderWidth: 3, borderColor: COLORS.successBg },
  liveAmt: { fontFamily: FONTS.bold, fontSize: 20, color: COLORS.white },
  liveSub: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.white, opacity: 0.9 },
  tableBox: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.canvasAlt,
    overflow: "hidden",
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  tableName: { flex: 1, fontFamily: FONTS.semibold, fontSize: 13, color: COLORS.inkPrimary },
  tableVal: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.inkPrimary },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  actionChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.full,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.saffron,
    justifyContent: "center",
  },
  actionChipText: { fontFamily: FONTS.semibold, fontSize: 13, color: COLORS.accentInk },
  splitRow: { flexDirection: "row", gap: 8 },
  splitPill: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    gap: 2,
  },
  proposalMini: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    backgroundColor: COLORS.surfaceElevated,
  },
  proposalNum: {
    width: 26,
    height: 26,
    borderRadius: RADII.full,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  proposalNumText: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.white },
  contactBtns: { flexDirection: "row", gap: 8 },
});

function ActionReplayBtn({ action, res }: { action: AgentActionResult; res: VoiceCommandResponse }) {
  const { replay } = useVoiceAgent();
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={() => replay({ replyText: action.replyText, replySpeech: action.replySpeech || res.replySpeech, language: res.language })}
      accessibilityLabel={t.speak.replayAccessibility}
      style={cardStyles.iconBtn}
    >
      <VolumeIcon size={18} color={COLORS.primary} />
    </Pressable>
  );
}

/** Unified renderer for each item in VoiceCommandResponse.actions[]. */
export function ActionFeedCard({
  action,
  res,
  state = "pending",
  confirmedReplyText,
}: {
  action: AgentActionResult;
  res: VoiceCommandResponse;
  state?: AgentActionFeedState;
  confirmedReplyText?: string;
}) {
  const router = useRouter();
  const L = useL();
  const { t } = useTranslation();
  const { focusedProposalId, setFocusedProposalId, setPaymentHandoff } = useApp();
  const { sendChip, sendText, undoLastAgentAction } = useVoiceAgent();

  if (action.status === "needs_confirmation" && action.draft) {
    return (
      <DraftCard
        action={action}
        res={res}
        state={state}
        confirmedReplyText={confirmedReplyText}
      />
    );
  }

  if (action.status === "blocked") {
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.errorBorder} style={{ backgroundColor: COLORS.errorBg, gap: 10 }}>
          <View style={cardStyles.header}>
            <View style={{ flex: 1, gap: 4 }}>
              <Chip tone="red" label={L("⚠ रोका गया / Blocked", "Blocked")} />
              <Text style={styles.replyText}>{action.replyText}</Text>
            </View>
            <ActionReplayBtn action={action} res={res} />
          </View>
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.status === "error") {
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.warning} style={{ backgroundColor: COLORS.errorBg, gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1, color: COLORS.errorInk }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {!!res.transcript && (
            <SecondaryButton
              title={L("दोबारा कोशिश / Retry", "Retry")}
              onPress={() => void sendText(res.transcript)}
            />
          )}
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.status === "needs_info") {
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.saffron} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <View style={{ flex: 1, gap: 4 }}>
              <Chip tone="saffron" label={L("जानकारी चाहिए", "Need info")} />
              <Text style={styles.replyText}>{action.question || action.replyText}</Text>
            </View>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {!!action.chips?.length && (
            <View style={styles.chipsWrap}>
              {action.chips.map((c, idx) => (
                <Pressable
                  key={`${c.value}-${idx}`}
                  onPress={() => void sendChip(c.value, c.label)}
                  style={({ pressed }) => [styles.actionChip, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.actionChipText}>{c.label}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </EditorialCard>
      </Animated.View>
    );
  }

  // status === "done"
  const d = (action.data ?? {}) as Record<string, unknown>;
  const navRoute = action.navigateTo ? ROUTES[action.navigateTo] : undefined;

  if (action.type === "stock_query") {
    const items = Array.isArray(d.items)
      ? (d.items as Array<{ itemId?: string; name: string; stock: number; unit: string; status: string }>)
      : [];
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1 }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {items.length > 0 && (
            <View style={styles.tableBox}>
              {items.slice(0, 8).map((it, idx) => (
                <View key={it.itemId || `${it.name}-${idx}`} style={styles.tableRow}>
                  <Text style={styles.tableName} numberOfLines={1}>{it.name}</Text>
                  <Text style={styles.tableVal}>{it.stock} {it.unit}</Text>
                  <Chip
                    tone={it.status === "low" ? "red" : it.status === "dead" ? "saffron" : "green"}
                    label={it.status === "low" ? L("कम", "Low") : it.status === "dead" ? L("धीमा", "Dead") : "OK"}
                  />
                </View>
              ))}
            </View>
          )}
          <SecondaryButton title={L("इन्वेंटरी खोलें / Inventory", "Open Inventory")} onPress={() => router.push("/inventory")} />
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.type === "price_query") {
    const item = (d.item ?? null) as { name?: string; sellPrice?: number | null; costPrice?: number | null; unit?: string } | null;
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1 }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {item && (
            <View style={cardStyles.amountBox}>
              <View>
                <Text style={cardStyles.label}>{item.name} ({item.unit})</Text>
                {item.costPrice !== null && item.costPrice !== undefined && (
                  <Text style={styles.muted}>{L("खरीद", "Cost")}: {formatINR(item.costPrice)}</Text>
                )}
              </View>
              {item.sellPrice !== null && item.sellPrice !== undefined && <Amount value={item.sellPrice} size={24} />}
            </View>
          )}
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.type === "khata_query") {
    const scope = typeof d.scope === "string" ? d.scope : "total";
    const cust = d.customer as { customerId: string; name: string } | undefined;
    const rows = Array.isArray(d.customers)
      ? (d.customers as Array<{ customerId?: string; id?: string; name: string; balance: number; daysOverdue?: number }>)
      : [];
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1 }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {scope === "one" && cust && (
            <Pressable
              style={cardStyles.amountBox}
              onPress={() => router.push({ pathname: "/customer/[id]", params: { id: cust.customerId } })}
            >
              <View>
                <Text style={cardStyles.label}>{cust.name}</Text>
                <Amount value={Number(d.balance ?? 0)} size={24} />
              </View>
              <Text style={styles.link}>{t.speak.openLedger}</Text>
            </Pressable>
          )}
          {(scope === "top" || scope === "overdue" || (scope === "total" && rows.length > 0)) && (
            <View style={styles.tableBox}>
              {rows.slice(0, 6).map((c, idx) => {
                const cid = c.customerId || c.id;
                return (
                  <Pressable
                    key={cid || `${c.name}-${idx}`}
                    style={styles.tableRow}
                    onPress={() => cid && router.push({ pathname: "/customer/[id]", params: { id: cid } })}
                  >
                    <Text style={styles.tableName} numberOfLines={1}>{c.name}</Text>
                    {typeof c.daysOverdue === "number" && c.daysOverdue > 0 && (
                      <Text style={styles.muted}>{c.daysOverdue}d</Text>
                    )}
                    <Text style={styles.tableVal}>{formatINR(c.balance)}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          {scope === "total" && (
            <Pressable style={cardStyles.amountBox} onPress={() => router.push("/khata")}>
              <View>
                <Text style={cardStyles.label}>{t.speak.totalDueCustomers(Number(d.customersWithDues ?? 0))}</Text>
                <Amount value={Number(d.totalDue ?? 0)} size={24} />
              </View>
              <Text style={styles.link}>{t.speak.openKhata}</Text>
            </Pressable>
          )}
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.type === "sales_query") {
    const total = Number(d.total ?? 0);
    const upi = Number(d.upi ?? 0);
    const cash = Number(d.cash ?? 0);
    const count = Number(d.count ?? 0);
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1 }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          <View style={cardStyles.amountBox}>
            <View>
              <Text style={cardStyles.label}>{L("कुल बिक्री", "Total sales")}</Text>
              <Amount value={total} size={26} />
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={cardStyles.label}>{t.speak.paymentsLabel}</Text>
              <Text style={styles.big}>{count}</Text>
            </View>
          </View>
          <View style={styles.splitRow}>
            <View style={styles.splitPill}>
              <Text style={cardStyles.label}>UPI</Text>
              <Text style={styles.tableVal}>{formatINR(upi)}</Text>
            </View>
            <View style={styles.splitPill}>
              <Text style={cardStyles.label}>{L("नकद / Cash", "Cash")}</Text>
              <Text style={styles.tableVal}>{formatINR(cash)}</Text>
            </View>
          </View>
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.type === "vendor_query") {
    const v = (d.vendor ?? null) as (Vendor & { groupedPhone?: string | null }) | null;
    const rawDigits = v?.phone?.replace(/\D/g, "") ?? "";
    const waDigits = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
    const telHref = waDigits.startsWith("91") && waDigits.length === 12 ? `tel:+${waDigits}` : rawDigits ? `tel:${rawDigits}` : null;
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1 }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {v && (
            <View style={{ gap: 8 }}>
              <View style={cardStyles.amountBox}>
                <View>
                  <Text style={styles.itemName}>{v.name}</Text>
                  <Text style={styles.muted}>{v.groupedPhone || v.phone || L("नंबर नहीं है", "No phone")}</Text>
                </View>
                <Chip tone="neutral" label={`${v.itemCount} items · ${v.leadDays}d`} />
              </View>
              {!!rawDigits && (
                <View style={styles.contactBtns}>
                  <SecondaryButton
                    title={L("कॉल करें / Call", "Call")}
                    onPress={() => telHref && void Linking.openURL(telHref)}
                    style={{ flex: 1, width: "auto" }}
                  />
                  <PrimaryButton
                    title="WhatsApp"
                    onPress={() => void Linking.openURL(`https://wa.me/${waDigits}`)}
                    style={{ flex: 1, width: "auto" }}
                  />
                </View>
              )}
            </View>
          )}
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.type === "payment_check") {
    const check = d as unknown as PaymentCheckResponse;
    const ok = check.status === "received";
    const tone = ok ? "green" : check.status === "pending" ? "saffron" : "red";
    const label =
      check.status === "received" ? L("आ गया ✓", "Received ✓")
      : check.status === "pending" ? L("रुका हुआ", "Pending")
      : check.status === "failed" ? L("फ़ेल", "Failed")
      : L("नहीं आया", "Not received");
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={ok ? COLORS.successInk : COLORS.warning} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <View style={{ flex: 1, gap: 4 }}>
              <Chip tone={tone} label={label} />
              <Amount value={Number(check.amount ?? 0)} size={26} variant={ok ? "in" : "neutral"} />
            </View>
            <ActionReplayBtn action={action} res={res} />
          </View>
          <Text style={styles.replyText}>{action.replyText}</Text>
          <TextLink
            title={L("पूरी जानकारी", "Details")}
            onPress={() => {
              setPaymentHandoff({
                transcript: res.transcript,
                check,
                replyText: action.replyText,
                replySpeech: action.replySpeech || res.replySpeech,
                replyAudioBase64: res.replyAudioBase64,
                replyAudioMimeType: res.replyAudioMimeType,
              });
              router.push({ pathname: "/payment-check", params: { amount: String(check.amount ?? 0) } });
            }}
          />
        </EditorialCard>
      </Animated.View>
    );
  }

  if (action.type === "proposal_list") {
    const list = Array.isArray(d.proposals) ? (d.proposals as ProposalView[]) : [];
    return (
      <Animated.View entering={FadeInUp}>
        <EditorialCard borderColor={COLORS.primary} style={{ gap: 10 }}>
          <View style={cardStyles.header}>
            <Text style={[styles.replyText, { flex: 1 }]}>{action.replyText}</Text>
            <ActionReplayBtn action={action} res={res} />
          </View>
          {list.slice(0, 3).map((p, idx) => {
            const focused = focusedProposalId === p.id;
            const amt = p.preview.amount ?? p.preview.offerAmount ?? (typeof p.payload?.total === "number" ? p.payload.total : null);
            return (
              <Pressable
                key={p.id}
                onPress={() => setFocusedProposalId(p.id)}
                style={[styles.proposalMini, focused && { borderColor: COLORS.primary, borderWidth: 2, backgroundColor: COLORS.successBg }]}
              >
                <View style={styles.proposalNum}>
                  <Text style={styles.proposalNumText}>{idx + 1}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemName} numberOfLines={1}>{p.title}</Text>
                  <Text style={styles.muted} numberOfLines={2}>
                    {p.reason}
                    {amt ? ` · ${formatINR(Number(amt))}` : ""}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    setFocusedProposalId(p.id);
                    void sendText(`haan ${idx + 1}`, `Approve #${idx + 1}`);
                  }}
                  style={[styles.actionChip, { backgroundColor: COLORS.primary, borderColor: COLORS.primary }]}
                >
                  <Text style={[styles.actionChipText, { color: COLORS.white }]}>✓</Text>
                </Pressable>
              </Pressable>
            );
          })}
          <SecondaryButton title={L("सभी सुझाव देखें / Suggestions", "Open Suggestions")} onPress={() => router.push("/suggestions")} />
        </EditorialCard>
      </Animated.View>
    );
  }

  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={state === "confirmed" || action.type === "proposal_approve" ? COLORS.successBorder : COLORS.primary} style={{ gap: 10 }}>
        <View style={cardStyles.header}>
          <Text style={[styles.replyText, { flex: 1 }]}>{confirmedReplyText || action.replyText}</Text>
          <ActionReplayBtn action={action} res={res} />
        </View>
        {(state === "confirmed" || action.type === "proposal_approve") && (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Chip tone="green" label={L("हो गया ✓", "Done ✓")} />
            <TextLink title={L("वापस लें / Undo", "Undo")} onPress={() => void undoLastAgentAction()} />
          </View>
        )}
        {!!action.chips?.length && (
          <View style={styles.chipsWrap}>
            {action.chips.map((c, idx) => (
              <Pressable
                key={`${c.value}-${idx}`}
                onPress={() => void sendChip(c.value, c.label)}
                style={styles.actionChip}
              >
                <Text style={styles.actionChipText}>{c.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {navRoute && (
          <SecondaryButton
            title={t.speak.openScreen(action.navigateTo || "")}
            onPress={() => router.push(navRoute as never)}
          />
        )}
      </EditorialCard>
    </Animated.View>
  );
}
