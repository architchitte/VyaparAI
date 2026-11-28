import React from "react";
import { Image, Linking, Modal, Pressable, Share, StyleSheet, Text, View } from "react-native";
import type { PaymentLinkResponse } from "@/api/types";
import { EditorialBadge, EditorialButton, EditorialCard } from "@/components/EditorialUI";
import { ShieldCheckIcon } from "@/components/Icons";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, RADII, SPACING } from "@/theme/tokens";
import { formatINR } from "@/utils/format";

export function PaymentLinkModal({
  link,
  customerName,
  onClose,
}: {
  link: PaymentLinkResponse | null;
  customerName?: string;
  onClose: () => void;
}) {
  const { t, isHindi } = useTranslation();

  if (!link) return null;

  const formattedAmount = formatINR(link.amount);
  const message = customerName
    ? t.paymentLink.shareWithCustomer(customerName, formattedAmount, link.shortUrl)
    : t.paymentLink.shareGeneric(formattedAmount, link.shortUrl);

  const handleOpenCashier = async () => {
    try {
      await Linking.openURL(link.shortUrl);
    } catch {
      // Fallback share if browser cannot open URL
      await Share.share({ message });
    }
  };

  const handleShareWhatsApp = async () => {
    const waUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
    const canOpen = await Linking.canOpenURL(waUrl).catch(() => false);
    if (canOpen) {
      await Linking.openURL(waUrl);
    } else {
      await Share.share({ message });
    }
  };

  return (
    <Modal visible={Boolean(link)} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <EditorialCard style={styles.sheet} borderColor={COLORS.inkPrimary}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { fontFamily: isHindi ? FONTS.hindiBold : FONTS.bold }]}>
                {t.paymentLink.title}
              </Text>
              <Text style={[styles.subLabel, { fontFamily: isHindi ? FONTS.hindiSemibold : FONTS.medium }]}>
                {link.provider === "mock" ? t.paymentLink.mockProviderSub : t.paymentLink.paytmProviderSub}
              </Text>
            </View>
            <Pressable onPress={onClose} accessibilityLabel={t.common.close} style={styles.closeBtn}>
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          <View style={styles.amountBox}>
            <View>
              <Text style={styles.metaLabel}>{t.common.amount}</Text>
              <Text style={styles.amount}>{formattedAmount}</Text>
            </View>
            <EditorialBadge
              tone="accent"
              label={link.provider === "mock" ? t.paymentLink.testCashierBadge : t.paymentLink.paytmBadge}
              icon={<ShieldCheckIcon size={14} color={COLORS.accentInk} />}
            />
          </View>

          <Text style={styles.desc}>
            {customerName ? `${customerName} · ` : ""}
            {link.description}
          </Text>

          {!!link.qrDataUrl && (
            <View style={styles.qrWrap}>
              <Image source={{ uri: link.qrDataUrl }} style={styles.qrImage} resizeMode="contain" />
              <Text style={styles.qrCaption}>{t.paymentLink.qrCaption}</Text>
            </View>
          )}

          <Text style={styles.urlBox} numberOfLines={2}>
            {link.shortUrl}
          </Text>

          <View style={styles.actions}>
            <EditorialButton
              title={link.provider === "mock" ? t.paymentLink.openTestCashier : t.paymentLink.openPaymentLink}
              onPress={handleOpenCashier}
            />
            <EditorialButton title={t.paymentLink.shareWhatsApp} variant="secondary" onPress={handleShareWhatsApp} />
          </View>
        </EditorialCard>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(28, 25, 23, 0.45)",
    justifyContent: "center",
    padding: SPACING.md,
  },
  sheet: {
    gap: 12,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  title: {
    fontFamily: FONTS.hindiBold,
    fontSize: 18,
    color: COLORS.inkPrimary,
  },
  subLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.8,
    color: COLORS.inkSecondary,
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
  amountBox: {
    backgroundColor: COLORS.canvasAlt,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    borderRadius: RADII.lg,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  metaLabel: {
    fontFamily: FONTS.medium,
    fontSize: 11,
    letterSpacing: 0.8,
    color: COLORS.inkSecondary,
  },
  amount: {
    fontFamily: FONTS.display,
    fontSize: 28,
    color: COLORS.inkPrimary,
  },
  desc: {
    fontFamily: FONTS.regular,
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  qrWrap: {
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
    borderRadius: RADII.lg,
    padding: 12,
    gap: 6,
  },
  qrImage: {
    width: 170,
    height: 170,
  },
  qrCaption: {
    fontFamily: FONTS.regular,
    fontSize: 12,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  urlBox: {
    fontFamily: FONTS.mono,
    fontSize: 11,
    color: COLORS.inkSecondary,
    backgroundColor: COLORS.canvasAlt,
    padding: 8,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.borderDefault,
  },
  actions: {
    gap: 8,
    marginTop: 4,
  },
});
