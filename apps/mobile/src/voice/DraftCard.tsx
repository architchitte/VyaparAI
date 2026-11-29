import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { FadeInUp } from "react-native-reanimated";
import type { AgentActionResult, EditableField, VoiceCommandResponse } from "@/api/types";
import { EditorialCard } from "@/components/EditorialUI";
import { Amount, Chip, PrimaryButton, SecondaryButton, TextLink } from "@/components/FoundationUI";
import { VolumeIcon } from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";
import { cardStyles } from "./KhataDraftCard";
import { useVoiceAgent, type AgentActionFeedState } from "./VoiceAgentProvider";

const TITLES: Record<string, { hi: string; en: string }> = {
  khata_entry: { hi: "खाता प्रविष्टि", en: "Khata entry" },
  inventory_cash_sale: { hi: "नकद बिक्री", en: "Cash sale" },
  stock_adjust: { hi: "स्टॉक बदलाव", en: "Stock update" },
  price_update: { hi: "रेट बदलाव", en: "Rate update" },
  stock_receive: { hi: "माल आया (खरीद)", en: "Stock received" },
  vendor_order: { hi: "सप्लायर ऑर्डर", en: "Vendor order" },
  udhaar_reminder: { hi: "उधार रिमाइंडर", en: "Udhaar reminder" },
  payment_followup: { hi: "पेमेंट रिमाइंडर", en: "Payment reminder" },
  add_customer: { hi: "नया ग्राहक", en: "New customer" },
  add_vendor: { hi: "नया सप्लायर", en: "New vendor" },
  update_contact: { hi: "नंबर अपडेट", en: "Update contact" },
  proposal_approve: { hi: "सुझाव भेजें", en: "Approve suggestion" },
  proposal_bulk_approve: { hi: "सभी सुझाव भेजें", en: "Approve all suggestions" },
};

type ItemLine = { itemId: string; name: string; qty: number; unit: string; lineTotal?: number };

function initEditsFromFields(fields: EditableField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f.key] = f.value;
  return out;
}

export function DraftCard({
  action,
  res,
  state,
  confirmedReplyText,
}: {
  action: AgentActionResult;
  res: VoiceCommandResponse;
  state: AgentActionFeedState;
  confirmedReplyText?: string;
}) {
  const draft = action.draft!;
  const { isHindi } = useTranslation();
  const { confirmAgentDraft, cancelAgentDraft, undoLastAgentAction, replay } = useVoiceAgent();

  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, unknown>>(() => initEditsFromFields(draft.editableFields));

  useEffect(() => {
    setEdits(initEditsFromFields(draft.editableFields));
  }, [draft.id, draft.editableFields]);

  const titlePair = TITLES[draft.type] ?? { hi: draft.title ?? draft.type, en: draft.title ?? draft.type };
  const p = draft.preview;
  const isPending = state === "pending";

  const phoneGrouped =
    (typeof edits.phone === "string" && edits.phone.trim() ? edits.phone : null) ??
    (typeof p.groupedPhone === "string" ? p.groupedPhone : null) ??
    (typeof p.phoneGrouped === "string" ? p.phoneGrouped : null) ??
    (typeof p.newPhoneGrouped === "string" ? p.newPhoneGrouped : null);

  const consentValue =
    typeof edits.whatsappConsent === "boolean"
      ? edits.whatsappConsent
      : typeof p.whatsappConsent === "boolean"
        ? p.whatsappConsent
        : undefined;

  const messagePreview =
    typeof edits.message === "string" && edits.message.trim()
      ? edits.message
      : typeof p.message === "string"
        ? p.message
        : null;

  const recipientLabel =
    (typeof p.customerName === "string" ? p.customerName : null) ??
    (typeof p.vendorName === "string" ? p.vendorName : null) ??
    (typeof (p.customer as { name?: string } | undefined)?.name === "string"
      ? (p.customer as { name: string }).name
      : null);

  const linkedItems = Array.isArray(p.linkedItems) ? (p.linkedItems as Array<{ itemId: string; name: string }>) : [];
  const lineItems = useMemo<ItemLine[]>(() => {
    if (Array.isArray(edits.items)) return edits.items as ItemLine[];
    if (Array.isArray(p.items)) return p.items as ItemLine[];
    return [];
  }, [edits.items, p.items]);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = { ...edits };
      for (const f of draft.editableFields) {
        if (f.type === "number" && typeof payload[f.key] === "string" && payload[f.key] !== "") {
          const parsed = Number(payload[f.key]);
          if (Number.isFinite(parsed)) payload[f.key] = parsed;
        }
      }
      if (Array.isArray(payload.items)) {
        payload.items = (payload.items as ItemLine[]).map((i) => ({ itemId: i.itemId, qty: i.qty }));
      }
      await confirmAgentDraft(draft.id, payload);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    try {
      await cancelAgentDraft(draft.id);
    } finally {
      setBusy(false);
    }
  };

  const stepItemQty = (itemId: string, delta: number) => {
    const next = lineItems.map((it) =>
      it.itemId === itemId ? { ...it, qty: Math.max(0, Math.round((Number(it.qty) + delta) * 100) / 100) } : it,
    );
    setEdits((prev) => ({ ...prev, items: next }));
  };

  const borderColor =
    state === "confirmed"
      ? COLORS.successBorder
      : state === "cancelled" || state === "undone"
        ? COLORS.borderDefault
        : COLORS.inkPrimary;

  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={borderColor} style={{ gap: 12 }}>
        {/* Header */}
        <View style={cardStyles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[cardStyles.title, { fontFamily: FONTS.hindiBold }]}>
              {isHindi ? titlePair.hi : titlePair.en}
            </Text>
            <Text style={cardStyles.label}>{draft.title || titlePair.en}</Text>
          </View>
          <Pressable
            onPress={() => replay({ replyText: action.replyText, replySpeech: action.replySpeech || res.replySpeech, language: res.language })}
            style={cardStyles.iconBtn}
            accessibilityLabel={isHindi ? "दोबारा सुनें" : "Replay"}
          >
            <VolumeIcon size={18} color={COLORS.primary} />
          </Pressable>
        </View>

        {/* Summary text */}
        <Text style={styles.reply}>{confirmedReplyText || action.replyText}</Text>

        {/* Khata preview */}
        {draft.type === "khata_entry" && (
          <View style={cardStyles.amountBox}>
            <View style={{ gap: 2 }}>
              <Text style={cardStyles.label}>{recipientLabel || "Customer"}</Text>
              <Text style={styles.subText}>
                {formatINR(Number(p.currentBalance ?? 0))} →{" "}
                {formatINR(
                  Number(p.currentBalance ?? 0) +
                    ((edits.entryType ?? p.entryType) === "payment"
                      ? -Number(edits.amount ?? p.amount ?? 0)
                      : Number(edits.amount ?? p.amount ?? 0)),
                )}
              </Text>
            </View>
            <Amount value={Number(edits.amount ?? p.amount ?? 0)} size={24} />
          </View>
        )}

        {/* Stock adjustment preview */}
        {draft.type === "stock_adjust" && (
          <View style={cardStyles.amountBox}>
            <View>
              <Text style={cardStyles.label}>{String(p.itemName ?? "")}</Text>
              <Text style={styles.subText}>
                {Number(p.currentStock ?? 0)} {String(p.unit ?? "")} → {Number(edits.targetStock ?? p.targetStock ?? 0)}{" "}
                {String(p.unit ?? "")}
              </Text>
            </View>
            <Chip
              tone={Number(edits.targetStock ?? p.targetStock ?? 0) - Number(p.currentStock ?? 0) >= 0 ? "green" : "saffron"}
              label={`${Number(edits.targetStock ?? p.targetStock ?? 0) - Number(p.currentStock ?? 0) >= 0 ? "+" : ""}${
                Number(edits.targetStock ?? p.targetStock ?? 0) - Number(p.currentStock ?? 0)
              } ${String(p.unit ?? "")}`}
            />
          </View>
        )}

        {/* Selling-rate change preview */}
        {draft.type === "price_update" && (() => {
          const oldSell = p.oldSellPrice !== null && p.oldSellPrice !== undefined ? Number(p.oldSellPrice) : null;
          const newSell = Number(edits.newSellPrice ?? p.newSellPrice ?? 0);
          const unit = String(p.unit ?? "");
          return (
            <View style={cardStyles.amountBox}>
              <View>
                <Text style={cardStyles.label}>{String(p.itemName ?? "")}</Text>
                <Text style={styles.subText}>
                  {oldSell !== null ? `${formatINR(oldSell)} → ` : ""}
                  {formatINR(newSell)} / {unit}
                </Text>
              </View>
              {oldSell !== null && (
                <Chip
                  tone={newSell >= oldSell ? "green" : "saffron"}
                  label={`${newSell >= oldSell ? "+" : "−"}${formatINR(Math.abs(newSell - oldSell))}`}
                />
              )}
            </View>
          );
        })()}

        {/* Stock receive + Purchase price change preview */}
        {draft.type === "stock_receive" && (() => {
          const oldCost = Number(p.oldCost ?? 0);
          const newCost = Number(edits.unitCost ?? p.newCost ?? 0);
          const chPct = Number(p.changePct ?? 0);
          const oldAvg = Number(p.oldAvgCost ?? oldCost);
          const newAvg = Number(p.newAvgCost ?? newCost);
          const oldMargin = Number(p.oldMarginPct ?? 0);
          const newMargin = Number(p.newMarginPct ?? 0);
          const sugSell = p.suggestedSellPrice !== null && p.suggestedSellPrice !== undefined ? Number(p.suggestedSellPrice) : null;
          const oldSell = p.oldSellPrice !== null && p.oldSellPrice !== undefined ? Number(p.oldSellPrice) : null;
          const applySell = typeof edits.applySuggestedPrice === "boolean"
            ? edits.applySuggestedPrice
            : Boolean(p.applySuggestedPrice);
          const chosenSell = typeof edits.newSellPrice === "number"
            ? edits.newSellPrice
            : typeof edits.newSellPrice === "string" && Number(edits.newSellPrice) > 0
              ? Number(edits.newSellPrice)
              : (sugSell ?? oldSell);

          return (
            <View style={styles.receiveBox}>
              <View style={styles.receiveTopRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitle}>
                    {String(p.itemName ?? "")} (+{Number(edits.qty ?? p.qty ?? 0)} {String(p.unit ?? "")})
                  </Text>
                  <Text style={styles.subText}>
                    {isHindi ? "स्टॉक" : "Stock"}: {Number(p.currentStock ?? 0)} → {Number(p.newStock ?? 0)} {String(p.unit ?? "")}
                    {typeof p.vendorName === "string" && p.vendorName ? ` · ${p.vendorName}` : ""}
                  </Text>
                </View>
                {chPct !== 0 && (
                  <Chip
                    tone={chPct > 0 ? "red" : "green"}
                    label={`${chPct > 0 ? "↑ +" : "↓ "}${chPct}%`}
                  />
                )}
              </View>

              <View style={styles.receiveMetricsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={cardStyles.label}>{isHindi ? "खरीद भाव" : "Purchase"}</Text>
                  <Text style={styles.metricVal}>{formatINR(oldCost)} → {formatINR(newCost)}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={cardStyles.label}>{isHindi ? "औसत लागत" : "Avg cost"}</Text>
                  <Text style={styles.metricVal}>{formatINR(oldAvg)} → {formatINR(newAvg)}</Text>
                </View>
                {oldSell !== null && (
                  <View style={{ flex: 1 }}>
                    <Text style={cardStyles.label}>{isHindi ? "मार्जिन" : "Margin"}</Text>
                    <Text style={styles.metricVal}>{oldMargin}% → {newMargin}%</Text>
                  </View>
                )}
              </View>

              {oldSell !== null && (
                <View style={{ gap: 6, marginTop: 4 }}>
                  <View style={styles.pillsWrap}>
                    {sugSell !== null && (
                      <Pressable
                        disabled={!isPending}
                        onPress={() => setEdits((prev) => ({ ...prev, applySuggestedPrice: true, newSellPrice: sugSell }))}
                        style={[styles.togglePill, applySell && styles.togglePillActive]}
                      >
                        <Text style={[styles.toggleText, applySell && styles.toggleTextActive]}>
                          {isHindi ? "बिक्री रेट बदलें" : "Selling rate badlo"} {formatINR(chosenSell ?? sugSell)}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      disabled={!isPending}
                      onPress={() => setEdits((prev) => ({ ...prev, applySuggestedPrice: false }))}
                      style={[styles.togglePill, !applySell && styles.togglePillActive]}
                    >
                      <Text style={[styles.toggleText, !applySell && styles.toggleTextActive]}>
                        {isHindi ? "पुराना" : "Purana"} {formatINR(oldSell)} {isHindi ? "रखें" : "rakho"}
                      </Text>
                    </Pressable>
                  </View>
                  {applySell && isPending && (
                    <View style={styles.inlineSellRow}>
                      <Text style={styles.subText}>{isHindi ? "नया बिक्री भाव (₹):" : "Sell price (₹):"}</Text>
                      <TextInput
                        value={chosenSell !== null && chosenSell !== undefined ? String(chosenSell) : ""}
                        onChangeText={(txt) => setEdits((prev) => ({ ...prev, applySuggestedPrice: true, newSellPrice: txt }))}
                        keyboardType="numeric"
                        style={styles.inlineSellInput}
                      />
                    </View>
                  )}
                </View>
              )}
            </View>
          );
        })()}

        {/* Grouped Phone read-back */}
        {phoneGrouped && (
          <View style={styles.metaRow}>
            <Text style={cardStyles.label}>{isHindi ? "फ़ोन नंबर" : "Phone"}:</Text>
            <Text style={styles.phoneText}>+91 {phoneGrouped}</Text>
          </View>
        )}

        {/* Linked items for add_vendor */}
        {linkedItems.length > 0 && (
          <View style={styles.pillsWrap}>
            {linkedItems.map((it) => (
              <Chip key={it.itemId} tone="neutral" label={it.name} />
            ))}
          </View>
        )}

        {/* WhatsApp Consent Toggle for add_customer */}
        {draft.type === "add_customer" && consentValue !== undefined && phoneGrouped && (
          <View style={styles.consentRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemTitle}>
                {isHindi ? "WhatsApp रिमाइंडर की अनुमति" : "WhatsApp reminder consent"}
              </Text>
              <Text style={styles.subText}>
                {consentValue ? "ON — reminder bhej sakte hain" : "OFF — bina permission reminder nahi jayega"}
              </Text>
            </View>
            <Switch
              value={consentValue}
              disabled={!isPending}
              onValueChange={(v) => setEdits((prev) => ({ ...prev, whatsappConsent: v }))}
              trackColor={{ false: COLORS.borderStrong, true: COLORS.primary }}
            />
          </View>
        )}

        {/* Line items (Cash Sale / Vendor Order) */}
        {lineItems.length > 0 && (
          <View style={{ gap: 8 }}>
            {lineItems.map((it, idx) => (
              <View key={it.itemId || `${it.name}-${idx}`} style={styles.lineRow}>
                <Text style={[styles.itemTitle, { flex: 1 }]}>{it.name}</Text>
                {editing && it.itemId && (
                  <Pressable onPress={() => stepItemQty(it.itemId, -1)} style={styles.stepBtn}>
                    <Text style={styles.stepText}>−</Text>
                  </Pressable>
                )}
                <Text style={styles.qtyText}>
                  {it.qty} {it.unit}
                </Text>
                {editing && it.itemId && (
                  <Pressable onPress={() => stepItemQty(it.itemId, 1)} style={styles.stepBtn}>
                    <Text style={styles.stepText}>+</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </View>
        )}

        {/* Exact WhatsApp Message Bubble + Lint checked badge */}
        {messagePreview && (
          <View style={styles.waBox}>
            <View style={styles.waHead}>
              <Text style={styles.waHeadText}>
                WhatsApp {recipientLabel ? `→ ${recipientLabel}` : ""}
              </Text>
              {draft.lint?.ok && (
                <View style={styles.checkedBadge}>
                  <Text style={styles.checkedText}>✓ checked</Text>
                </View>
              )}
            </View>
            <Text style={styles.waBody}>“{messagePreview}”</Text>
            {draft.lint && !draft.lint.ok && draft.lint.errors?.length ? (
              <Text style={styles.warnText}>{draft.lint.errors.join(" · ")}</Text>
            ) : null}
          </View>
        )}

        {/* Amber Warnings */}
        {draft.warnings.length > 0 && (
          <View style={styles.warnBox}>
            {draft.warnings.map((w, i) => (
              <Text key={i} style={styles.warnText}>
                ⚠ {w}
              </Text>
            ))}
          </View>
        )}

        {/* Inline Edit Fields */}
        {editing && isPending && draft.editableFields.length > 0 && (
          <View style={styles.editBox}>
            {draft.editableFields
              .filter((f) => f.type !== "items" && f.type !== "boolean")
              .map((f) => {
                const rawVal = edits[f.key] ?? f.value;
                return (
                  <View key={f.key} style={{ gap: 4 }}>
                    <Text style={cardStyles.label}>{f.label}</Text>
                    <TextInput
                      value={rawVal === null || rawVal === undefined ? "" : String(rawVal)}
                      onChangeText={(txt) =>
                        setEdits((prev) => ({
                          ...prev,
                          [f.key]: f.type === "number" ? (txt === "" ? "" : Number(txt) || 0) : txt,
                        }))
                      }
                      keyboardType={f.type === "number" ? "numeric" : "default"}
                      multiline={f.key === "message"}
                      style={[styles.input, f.key === "message" && { minHeight: 72, textAlignVertical: "top" }]}
                    />
                  </View>
                );
              })}
          </View>
        )}

        {/* Footer */}
        {isPending ? (
          <View style={{ gap: 8 }}>
            <View style={cardStyles.btnRow}>
              <SecondaryButton
                title={editing ? (isHindi ? "बदलाव बंद" : "Done edit") : isHindi ? "बदलो / Edit" : "Edit"}
                onPress={() => setEditing((v) => !v)}
                disabled={busy}
                style={{ flex: 1, width: "auto" }}
              />
              <PrimaryButton
                title={isHindi ? "हाँ, करो / Confirm" : "Confirm"}
                loading={busy}
                onPress={() => void handleConfirm()}
                style={{ flex: 1.4, width: "auto" }}
              />
            </View>
            <View style={{ alignItems: "center" }}>
              <TextLink
                title={isHindi ? "रद्द करें / Cancel" : "Cancel"}
                onPress={() => void handleCancel()}
              />
            </View>
          </View>
        ) : (
          <View style={styles.doneRow}>
            <Chip
              tone={state === "confirmed" ? "green" : "neutral"}
              label={
                state === "confirmed"
                  ? isHindi
                    ? "हो गया ✓ / Confirmed"
                    : "Confirmed ✓"
                  : state === "undone"
                    ? isHindi
                      ? "वापस लिया / Undone"
                      : "Undone"
                    : isHindi
                      ? "रद्द / Cancelled"
                      : "Cancelled"
              }
            />
            {state === "confirmed" && (
              <TextLink
                title={isHindi ? "वापस लें / Undo" : "Undo"}
                onPress={() => void undoLastAgentAction()}
              />
            )}
          </View>
        )}
      </EditorialCard>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  reply: { fontFamily: FONTS.hindiRegular, fontSize: 15, lineHeight: 22, color: COLORS.inkPrimary },
  subText: { fontFamily: FONTS.regular, fontSize: 13, color: COLORS.inkSecondary },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 4 },
  phoneText: { fontFamily: FONTS.mono, fontSize: 16, color: COLORS.inkPrimary },
  pillsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  consentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  lineRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  itemTitle: { fontFamily: FONTS.semibold, fontSize: 14, color: COLORS.inkPrimary },
  qtyText: { minWidth: 52, textAlign: "center", fontFamily: FONTS.bold, fontSize: 14, color: COLORS.inkPrimary },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: RADII.full,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  stepText: { fontFamily: FONTS.bold, fontSize: 16, color: COLORS.primary },
  waBox: {
    padding: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: COLORS.successBg,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
    gap: 6,
  },
  waHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  waHeadText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.successInk },
  checkedBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: RADII.full,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.successBorder,
  },
  checkedText: { fontFamily: FONTS.bold, fontSize: 11, color: COLORS.successInk },
  waBody: { fontFamily: FONTS.serifItalic, fontSize: 14, lineHeight: 20, color: COLORS.inkPrimary },
  warnBox: {
    padding: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: COLORS.warningBg,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    gap: 4,
  },
  warnText: { fontFamily: FONTS.medium, fontSize: 13, color: COLORS.warningInk },
  editBox: {
    padding: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    gap: 10,
  },
  input: {
    minHeight: 42,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: FONTS.medium,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  receiveBox: {
    padding: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    gap: 8,
  },
  receiveTopRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 8 },
  receiveMetricsRow: { flexDirection: "row", gap: 8, paddingTop: 2 },
  metricVal: { fontFamily: FONTS.bold, fontSize: 13, color: COLORS.inkPrimary },
  togglePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
  },
  togglePillActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  toggleText: { fontFamily: FONTS.semibold, fontSize: 12, color: COLORS.inkPrimary },
  toggleTextActive: { color: COLORS.white },
  inlineSellRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  inlineSellInput: {
    width: 88,
    minHeight: 36,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.white,
    paddingHorizontal: 8,
    fontFamily: FONTS.bold,
    fontSize: 14,
    color: COLORS.inkPrimary,
  },
  doneRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
