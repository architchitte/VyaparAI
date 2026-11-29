import { speak } from "../lib/elevenlabs";
import { env } from "../lib/env";
import { generateText } from "../lib/llm";
import type { MerchantContext } from "../lib/merchant";
import type { AppLanguage } from "../lib/sarvam";
import { formatRupees } from "./agent/replies";
import { getDashboardToday } from "./dashboard";
import { getInventory } from "./inventory";
import { getKhataOverview } from "./khata";
import { listProposals } from "./proposals";
import { getRestock } from "./restock";

export type AssistantSource = { type: string; title: string };

export async function askShopAssistant(
  merchant: MerchantContext,
  question: string,
  opts: { withAudio?: boolean; language?: AppLanguage } = {},
): Promise<{ answer: string; audioBase64?: string; sources: AssistantSource[] }> {
  const [dashboard, khata, inventory, pending, restock] = await Promise.all([
    getDashboardToday(merchant),
    getKhataOverview(merchant.id, { sort: "oldest" }),
    getInventory(merchant.id),
    listProposals(merchant.id, { status: "pending", limit: 10 }),
    getRestock(merchant.id),
  ]);

  const q = question.toLowerCase();
  const sources: AssistantSource[] = [];
  const facts: string[] = [];

  facts.push(
    `Sales today: total ${formatRupees(dashboard.sales.total)} (UPI ${formatRupees(dashboard.sales.upi)}, Cash ${formatRupees(dashboard.sales.cash)}), ${dashboard.sales.count} transactions` +
      (dashboard.sales.changePct !== null ? `, ${dashboard.sales.changePct >= 0 ? "+" : ""}${dashboard.sales.changePct}% vs last week` : "") +
      ".",
  );
  facts.push(
    `Khata: total due ${formatRupees(khata.totalDue)} across ${khata.customersWithDues} customers, ${dashboard.khata.overdueCount} overdue >15d. Top dues: ${
      khata.customers.slice(0, 5).map((c) => `${c.name} ${formatRupees(c.balance)} (${c.daysOverdue}d)`).join(", ") || "none"
    }.`,
  );
  facts.push(
    `Inventory: ${dashboard.inventory.items} active items, ${dashboard.inventory.low} low stock (${
      dashboard.inventory.lowItems.slice(0, 5).map((i) => `${i.name} ${i.stock} ${i.unit}`).join(", ") || "none"
    }), ${dashboard.inventory.dead} dead stock. Vendors: ${dashboard.vendors.count}.`,
  );
  if (restock.suppliers.length) {
    facts.push(
      `Restock: ${restock.festival ? `${restock.festival.name} in ${restock.festival.daysLeft}d (order by ${restock.festival.orderBy}); ` : ""}total ${formatRupees(restock.total)}, top items: ${
        restock.suppliers.flatMap((s) => s.items).slice(0, 5).map((i) => `${i.name} (${i.suggestedQty} ${i.unit})`).join(", ")
      }.`,
    );
  }
  facts.push(
    `Pending proposals (${pending.length}): ${pending.slice(0, 4).map((p) => p.title).join(", ") || "none"}.`,
  );

  // Pick relevant sources for citation
  if (/\b(udhar|udhaar|baaki|baki|due|khata|customer|vasool|overdu)/.test(q)) {
    sources.push({ type: "khata", title: `Khata ledger (${khata.customersWithDues} customers)` });
  }
  if (/\b(bik|sale|cash|upi|earning|kamai|revenue|today|aaj)/.test(q)) {
    sources.push({ type: "sales", title: `Today's sales (${dashboard.sales.count} txns)` });
  }
  if (/\b(stock|inventory|low|dead|item|maal|godown|finish|khatam)/.test(q)) {
    sources.push({ type: "inventory", title: `Inventory (${dashboard.inventory.items} items)` });
  }
  if (/\b(restock|order|mangwa|festival|sankranti|supplier|vendor)/.test(q)) {
    sources.push({ type: "restock", title: restock.festival ? `Restock (${restock.festival.name})` : "Restock plan" });
  }
  if (/\b(proposal|sujhav|suggestion|approve|action)/.test(q)) {
    sources.push({ type: "proposals", title: `Pending suggestions (${pending.length})` });
  }
  if (sources.length === 0) {
    sources.push(
      { type: "sales", title: "Today's dashboard" },
      { type: "inventory", title: `Inventory (${dashboard.inventory.items} items)` },
      { type: "khata", title: `Khata (${khata.customersWithDues} dues)` },
    );
  }

  let answer = "";
  if (!env.MOCK_LLM && env.GEMINI_API_KEY && env.GEMINI_MODEL) {
    try {
      answer = (
        await generateText(
          `Shopkeeper question: "${question.replace(/"/g, "'")}"\n\nLive shop facts:\n${facts.join("\n")}`,
          `You are VyaparAI, voice assistant for "${merchant.shopName}" (owner ${merchant.ownerName}). Answer concisely in 1-3 short Hinglish sentences (Roman script) using ONLY the provided facts and exact ₹ figures.`,
          { thinking: "minimal", timeoutMs: 5000 },
        )
      ).trim();
    } catch {
      answer = "";
    }
  }

  if (!answer) {
    if (/\b(udhar|udhaar|baaki|baki|due|khata|overdu)/.test(q)) {
      const top = khata.customers[0];
      answer = `Abhi kul ${formatRupees(khata.totalDue)} udhaar ${khata.customersWithDues} logon par baaki hai (${dashboard.khata.overdueCount} log 15+ din purane).${top ? ` Sabse zyada purana ${top.name} ka ${formatRupees(top.balance)} hai.` : ""}`;
    } else if (/\b(low|dead|stock|inventory|item|maal)/.test(q)) {
      const lowNames = dashboard.inventory.lowItems.slice(0, 3).map((i) => `${i.name} (${i.stock} ${i.unit})`).join(", ");
      answer = `Abhi ${dashboard.inventory.items} items mein se ${dashboard.inventory.low} low stock hain aur ${dashboard.inventory.dead} dead stock.${lowNames ? ` Low stock: ${lowNames}.` : ""}`;
    } else if (/\b(restock|order|mangwa|festival)/.test(q)) {
      const lines = restock.suppliers.flatMap((s) => s.items).slice(0, 3).map((i) => `${i.name} ${i.suggestedQty} ${i.unit}`).join(", ");
      answer = lines
        ? `${restock.festival ? `${restock.festival.name} (${restock.festival.daysLeft} din) ke liye ` : ""}${lines} mangwana chahiye, kul ${formatRupees(restock.total)}.`
        : "Abhi koi urgent restock order nahi hai, stock theek hai.";
    } else if (/\b(vendor|supplier)/.test(q)) {
      answer = `Aapki dukaan mein abhi ${dashboard.vendors.count} active vendors hain.`;
    } else if (/\b(proposal|sujhav|suggestion)/.test(q)) {
      answer = pending.length
        ? `Abhi ${pending.length} AI sujhav pending hain: ${pending.slice(0, 2).map((p) => p.title).join(", ")}.`
        : "Abhi koi pending sujhav nahi hai.";
    } else {
      answer = `Aaj ki bikri ${formatRupees(dashboard.sales.total)} hai (UPI ${formatRupees(dashboard.sales.upi)}, Cash ${formatRupees(dashboard.sales.cash)}). ${formatRupees(khata.totalDue)} udhaar baaki hai aur ${dashboard.inventory.low} items low stock hain.`;
    }
  }

  let audioBase64: string | undefined;
  if (opts.withAudio !== false && answer.length <= 300) {
    const audio = await speak(answer.replace(/₹/g, ""), opts.language ?? "hi", { timeoutMs: 2500, quality: "fast" });
    if (audio.audioBase64) audioBase64 = audio.audioBase64;
  }

  return { answer, ...(audioBase64 ? { audioBase64 } : {}), sources };
}
