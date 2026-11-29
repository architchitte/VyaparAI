/**
 * Clearance offer WhatsApp text. Fixed, polite templates per language; code fills every number
 * (prices, discount, days), so nothing is invented. Respectful "ji", no pressure.
 */
import { messageLanguage, rupees, type MessageLanguage } from "../messages";

export const CLEARANCE_VALID_DAYS = 7;

export type ClearanceMessageFacts = {
  /** null → the generic preview ("Namaste ji") shown on the suggestion card. */
  customerName: string | null;
  shopName: string;
  itemName: string;
  sellPrice: number;
  offerPrice: number;
  discountPct: number;
  validDays: number;
};

const ji = (name: string) => (/\b(ji|जी)$/i.test(name.trim()) ? name.trim() : `${name.trim()} ji`);
const jiMr = (name: string) => (/\b(ji|जी)$/i.test(name.trim()) ? name.trim() : `${name.trim()} जी`);

export function clearanceMessage(facts: ClearanceMessageFacts, language: string): string {
  const lang: MessageLanguage = messageLanguage(language);
  const old = rupees(facts.sellPrice);
  const offer = rupees(facts.offerPrice);
  const pct = Math.round(facts.discountPct);
  if (lang === "mr") {
    const hello = facts.customerName ? `नमस्कार ${jiMr(facts.customerName)}` : "नमस्कार";
    return `${hello}, ${facts.shopName} मध्ये ${facts.itemName} वर खास सूट: ${old} ऐवजी फक्त ${offer} (${pct}% सूट), ${facts.validDays} दिवस. नक्की या! 🙏`;
  }
  if (lang === "en") {
    const hello = facts.customerName ? `Hello ${ji(facts.customerName)}` : "Hello ji";
    return `${hello}, special offer at ${facts.shopName}: ${facts.itemName} at just ${offer} instead of ${old} (${pct}% off), for ${facts.validDays} days. See you soon! 🙏`;
  }
  const hello = facts.customerName ? `Namaste ${ji(facts.customerName)}` : "Namaste ji";
  return `${hello}, ${facts.shopName} mein ${facts.itemName} par khaas chhoot: ${old} ki jagah sirf ${offer} (${pct}% off), ${facts.validDays} din tak. Zaroor aaiye! 🙏`;
}
