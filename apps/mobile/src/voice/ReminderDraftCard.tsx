import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeInUp } from "react-native-reanimated";
import { useRemindCustomer, useUndoProposal } from "@/api/hooks";
import type { VoiceCommandResponse } from "@/api/types";
import { EditorialCard } from "@/components/EditorialUI";
import { Amount, Chip, PrimaryButton, SecondaryButton } from "@/components/FoundationUI";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS } from "@/theme/tokens";
import { friendlyError } from "@/utils/errors";
import { hapticSuccess } from "@/utils/haptics";
import { cardStyles } from "./KhataDraftCard";
import { useDraftVoiceReply, useVoiceAgent } from "./VoiceAgentProvider";

type Phase = "draft" | "sending" | "sent" | "undone" | "cancelled";

/**
 * Voice "Vedant ko reminder bhejo" → this card. The WhatsApp reminder is sent only after the
 * merchant's tap or spoken "haan" (POST /khata/:customerId/remind), then Undo while it waits.
 */
export function ReminderDraftCard({ res, onCancel }: { res: VoiceCommandResponse; onCancel: () => void }) {
  const { isHindi } = useTranslation();
  const L = (hi: string, en: string) => (isHindi ? hi : en);
  const { bumpDataVersion } = useApp();
  const { showSnackbar } = useVoiceAgent();
  const remind = useRemindCustomer();
  const undo = useUndoProposal();
  const r = res.result as Extract<VoiceCommandResponse["result"], { kind: "reminder_draft" }>;
  const [phase, setPhase] = useState<Phase>("draft");
  const [err, setErr] = useState<string | null>(null);

  const send = async () => {
    setErr(null);
    setPhase("sending");
    try {
      const sent = await remind.mutateAsync(r.customer.customerId);
      hapticSuccess();
      setPhase("sent");
      bumpDataVersion();
      showSnackbar({
        message: L(`${r.customer.name} को रिमाइंडर भेजा ✓`, `Reminder sent to ${r.customer.name} ✓`),
        onUndo: () => {
          undo.mutateAsync(sent.proposalId)
            .then((u) => {
              setPhase("undone");
              bumpDataVersion();
              const notice = (u.undo?.details as { notice?: string } | undefined)?.notice;
              showSnackbar({ message: notice ?? L("रिमाइंडर रोका गया", "Reminder stopped") }, 4000);
            })
            .catch((e) => showSnackbar({ message: friendlyError(e, L("वापस नहीं हुआ", "Undo failed")) }, 4000));
        },
      }, 20_000);
    } catch (e) {
      setPhase("draft");
      setErr(friendlyError(e, L("रिमाइंडर नहीं भेजा जा सका", "Could not send the reminder")));
    }
  };
  const cancel = () => { setPhase("cancelled"); onCancel(); };

  // "Haan, bhejo" / "nahi" by voice while the card waits
  useDraftVoiceReply(phase === "draft", send, cancel);

  return (
    <Animated.View entering={FadeInUp}>
      <EditorialCard borderColor={phase === "sent" ? COLORS.successBorder : COLORS.primary} style={{ gap: 12 }}>
        <View style={cardStyles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[cardStyles.title, { fontFamily: FONTS.hindiBold }]}>{L("WhatsApp रिमाइंडर", "WhatsApp reminder")}</Text>
            <Text style={cardStyles.label}>Udhaar reminder</Text>
          </View>
          {phase === "sent" && <Chip tone="green" label={L("भेजा ✓", "Sent ✓")} />}
          {phase === "undone" && <Chip tone="neutral" label={L("रोका गया", "Stopped")} />}
        </View>
        <Text style={styles.question}>{res.replyText}</Text>
        <View style={cardStyles.amountBox}>
          <View>
            <Text style={cardStyles.label}>{r.customer.name}</Text>
            <Amount value={r.balance} size={24} />
          </View>
          {r.daysOverdue > 0 && <Text style={styles.muted}>{L(`${r.daysOverdue} दिन से`, `${r.daysOverdue} days`)}</Text>}
        </View>
        {err && <Text style={cardStyles.warn}>{err}</Text>}
        {(phase === "draft" || phase === "sending") && (
          <View style={cardStyles.btnRow}>
            <SecondaryButton title={L("रद्द करें", "Cancel")} disabled={phase === "sending"} onPress={cancel} style={{ flex: 1, width: "auto" }} />
            <PrimaryButton title={L("हाँ, भेजो", "Haan, bhejo")} loading={phase === "sending"} onPress={() => void send()} style={{ flex: 1.4, width: "auto" }} />
          </View>
        )}
      </EditorialCard>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  question: { fontFamily: FONTS.medium, fontSize: 15, lineHeight: 21, color: COLORS.inkPrimary },
  muted: { fontFamily: FONTS.regular, fontSize: 13, color: COLORS.inkSecondary },
});
