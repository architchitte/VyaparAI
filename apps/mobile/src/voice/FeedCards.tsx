import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInUp, SlideInRight } from "react-native-reanimated";
import { useRouter } from "expo-router";
import { api } from "@/api/client";
import type { CashSaleDraft, CashSaleLine, PaymentCheckResponse, PaymentEvent, VoiceCommandResponse } from "@/api/types";
import { EditorialCard } from "@/components/EditorialUI";
import { Amount, Chip, PrimaryButton, SecondaryButton, TextLink } from "@/components/FoundationUI";
import { CheckCircleIcon, VolumeIcon } from "@/components/Icons";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { hapticSuccess } from "@/utils/haptics";
import { cardStyles } from "./KhataDraftCard";
import { useDraftVoiceReply, useVoiceAgent } from "./VoiceAgentProvider";

const ROUTES = { restock: "/restock", regulars: "/regulars", briefing: "/briefing", khata: "/khata" } as const;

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
        {target && <SecondaryButton title={t.speak.openScreen(target)} onPress={() => router.push(ROUTES[target])} />}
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
});
