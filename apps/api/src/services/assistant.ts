/**
 * RAG-backed shop assistant (POST /assistant/ask, voice "ask"/"sales_query", and /summary/today):
 *  1. Embed question → top-8 pgvector docs from match_rag_documents (filtered by merchant_id)
 *  2. ALWAYS inject a fresh SQL "exact facts" block
 *  3. Generate short Hindi (Devanagari) answer strictly from retrieved context + exact facts
 *  4. Synthesize speech via ElevenLabs (fallback Sarvam) & return sources.
 */
import { speak, type TtsQuality } from "../lib/elevenlabs";
import { env } from "../lib/env";
import { generateText } from "../lib/llm";
import type { MerchantContext } from "../lib/merchant";
import type { AppLanguage } from "../lib/sarvam";
import {
  buildExactFactsSnapshot,
  retrieveRagDocs,
  type ExactFactsSnapshot,
  type RetrievedDoc,
} from "./rag/retrieve";

export type AssistantSource = { type: string; title: string };

export type AskAssistantOptions = {
  withAudio?: boolean;
  language?: AppLanguage;
  instruction?: string;
  audioQuality?: TtsQuality;
  ttsTimeoutMs?: number;
  maxAudioChars?: number;
  topK?: number;
};

const fmtIn = (n: number) => Math.round(n).toLocaleString("en-IN");
const rs = (n: number) => `₹${fmtIn(n)}`;

function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097f]/.test(text);
}

/** Deterministic Devanagari Hindi answer using exact SQL facts + retrieved customer/item docs. */
function buildDeterministicHindiAnswer(
  question: string,
  facts: ExactFactsSnapshot,
  docs: RetrievedDoc[],
): string {
  const q = question.toLowerCase();

  // Check if the question names a specific retrieved customer (e.g. "Mehta ji kab aaye the")
  const matchedCustomer = docs
    .filter((d) => d.docType === "customer")
    .find((d) => {
      const name = d.title.replace(/^Customer:\s*/i, "").trim().toLowerCase();
      const words = name.split(/\s+/).filter((w) => w.length >= 3);
      return words.some((w) => q.includes(w));
    });

  if (matchedCustomer) {
    const name = matchedCustomer.title.replace(/^Customer:\s*/i, "").trim();
    const visitMatch = /Last visit:\s*([^.]+)/i.exec(matchedCustomer.content);
    const daysMatch = /(\d+)\s*days?\s*ago/i.exec(matchedCustomer.content);
    const dueMatch = /Udhaar balance:\s*([^.]+)/i.exec(matchedCustomer.content);
    const avgMatch = /average bill:\s*(₹[\d,]+)/i.exec(matchedCustomer.content);
    const visitsCount = /Visits \(last 90d\):\s*(\d+)/i.exec(matchedCustomer.content)?.[1];

    if (daysMatch) {
      const days = daysMatch[1];
      const dueStr = dueMatch && !/no dues/i.test(dueMatch[1]!) ? ` उनका बाकी उधार ${dueMatch[1]} है।` : " कोई उधार बाकी नहीं है।";
      const avgStr = avgMatch ? ` औसत बिल ${avgMatch[1]} (${visitsCount ?? "?"} विज़िट) रहा है।` : "";
      return `${name} आखिरी बार ${days} दिन पहले आए थे।${avgStr}${dueStr}`;
    }
    if (visitMatch) {
      return `${name} के रिकॉर्ड के अनुसार: ${visitMatch[1]}।`;
    }
  }

  // Sales questions ("aaj ki bikri kaisi rahi", "aaj kitna bika")
  if (/(bik|sale|cash|upi|earning|kamai|बिक|कमाई|aaj)/.test(q) && !/(udh?ar|baaki|due|khata|stock|low)/.test(q)) {
    const ch = facts.sales.changePct;
    const cmp = ch === null
      ? ""
      : ch === 0
        ? ", पिछले हफ़्ते इसी दिन के बराबर रही"
        : `, पिछले हफ़्ते इसी दिन से ${Math.round(Math.abs(ch))}% ${ch > 0 ? "ज़्यादा" : "कम"} रही`;
    const best = (facts.topItemsToday[0] ?? facts.topItemsWeek[0]);
    const bestStr = best ? ` सबसे ज़्यादा बिक्री ${best.name} (${rs(best.revenue)}) की रही।` : "";
    return `आज की कुल बिक्री ${rs(facts.sales.total)} रही (UPI ${rs(facts.sales.upi)}, नकद ${rs(facts.sales.cash)}, ${facts.sales.count} लेन-देन)${cmp}।${bestStr}`;
  }

  // Udhaar / Khata
  if (/(udhar|udhaar|baaki|baki|due|khata|overdu|vasool|उधार|बाकी|खाता)/.test(q)) {
    const top = facts.khata.topDues[0];
    return `अभी कुल ${rs(facts.khata.totalDue)} उधार ${facts.khata.customersWithDues} ग्राहकों पर बाकी है (${facts.khata.overdueCount} ग्राहक 15+ दिन पुराने, ${rs(facts.khata.oldDueTotal)})।${top ? ` सबसे पुराना ${top.name} का ${rs(top.balance)} (${top.daysOverdue} दिन से) है।` : ""}`;
  }

  // Stock / items / dead stock / restock
  if (/(stock|inventory|low|dead|item|maal|godown|restock|mangwa|स्टॉक|सामान|ऑर्डर)/.test(q)) {
    const lowNames = facts.inventory.lowItems.slice(0, 3).map((i) => `${i.name} (${i.stock} ${i.unit})`).join(", ");
    return `अभी ${facts.inventory.items} आइटम में से ${facts.inventory.low} लो-स्टॉक और ${facts.inventory.dead} डेड-स्टॉक हैं।${lowNames ? ` कम स्टॉक: ${lowNames}।` : ""}`;
  }

  // Vendors / festivals / summary fallback
  if (/(vendor|supplier|सप्लायर)/.test(q)) {
    const vDocs = docs.filter((d) => d.docType === "vendor").slice(0, 3).map((d) => d.title.replace(/^Vendor:\s*/i, ""));
    return `दुकान में ${facts.vendorsCount} सक्रिय सप्लायर हैं${vDocs.length ? ` (${vDocs.join(", ")})` : ""}।`;
  }

  const topDoc = docs[0];
  if (topDoc && /festival/i.test(q) && facts.restock.festival) {
    return `आगामी त्योहार ${facts.restock.festival.name} ${facts.restock.festival.daysLeft} दिन में है, ऑर्डर की अंतिम तारीख ${facts.restock.festival.orderBy} और कुल अनुमानित ऑर्डर ${rs(facts.restock.total)} है।`;
  }

  const best = facts.topItemsToday[0] ?? facts.topItemsWeek[0];
  return `आज की बिक्री ${rs(facts.sales.total)} है (UPI ${rs(facts.sales.upi)}, नकद ${rs(facts.sales.cash)})।${best ? ` टॉप आइटम ${best.name} (${rs(best.revenue)}) है।` : ""} कुल उधार ${rs(facts.khata.totalDue)} बाकी है और ${facts.inventory.low} आइटम लो-स्टॉक हैं।`;
}

export async function runRagPipeline(
  merchant: MerchantContext,
  question: string,
  opts: AskAssistantOptions = {},
): Promise<{
  answer: string;
  answerSource: "llm" | "fallback";
  docs: RetrievedDoc[];
  facts: ExactFactsSnapshot;
  sources: AssistantSource[];
  audioBase64?: string;
}> {
  const k = opts.topK ?? 8;
  const [docs, facts] = await Promise.all([
    retrieveRagDocs(merchant.id, question, k),
    buildExactFactsSnapshot(merchant),
  ]);

  const sources: AssistantSource[] = docs.map((d) => ({ type: d.docType, title: d.title }));
  sources.push({ type: "exact_facts", title: `Live SQL facts (${facts.today})` });

  const docsBlock = docs.length
    ? docs.map((d, i) => `[${i + 1}] (${d.docType}) ${d.title}: ${d.content}`).join("\n")
    : "(No indexed documents found yet)";

const systemPrompt = `You are VyaparAI, voice assistant for Indian kirana store "${merchant.shopName}" (owner ${merchant.ownerName}).
STRICT RULES:
- Reply ONLY in concise, natural Hindi written in Devanagari script (1 to 3 short sentences; customer/product names and YYYY-MM-DD dates may stay as written, avoid English words like "days ago" inside Hindi sentences).
- Use ONLY the EXACT FACTS and RETRIEVED CONTEXT provided below.
- Every number, ₹ amount, percentage, quantity, and day count MUST come directly from the EXACT FACTS block or the RETRIEVED CONTEXT. Never calculate or guess unstated numbers.
- When asked when a customer last visited ("kab aaye the"), ALWAYS state how many days ago they visited (e.g., "12 दिन पहले") using the number from RETRIEVED CONTEXT.
- If asked about something absent from both blocks, say: "यह जानकारी अभी रिकॉर्ड में उपलब्ध नहीं है।"`;

  const userPrompt = [
    `Question: "${question.replace(/"/g, "'")}"`,
    opts.instruction ? `Task instruction: ${opts.instruction}` : "",
    `\n=== EXACT FACTS (LIVE SQL) ===\n${facts.factsText}`,
    `\n=== RETRIEVED CONTEXT (TOP ${docs.length}) ===\n${docsBlock}`,
  ]
    .filter(Boolean)
    .join("\n");

  let answer = "";
  let answerSource: "llm" | "fallback" = "fallback";
  if (!env.MOCK_LLM && env.GEMINI_API_KEY && env.GEMINI_MODEL) {
    try {
      const raw = (
        await generateText(userPrompt, systemPrompt, { thinking: "low", timeoutMs: 8000 })
      ).trim();
      if (raw && !raw.includes("(mock LLM response)") && containsDevanagari(raw)) {
        answer = raw;
        answerSource = "llm";
      }
    } catch (err) {
      console.warn(`[rag:ask] Gemini fallback: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!answer) {
    answer = buildDeterministicHindiAnswer(question, facts, docs);
    answerSource = "fallback";
  }

  let audioBase64: string | undefined;
  const maxAudioChars = opts.maxAudioChars ?? 600;
  if (opts.withAudio !== false && answer.length <= maxAudioChars) {
    const audio = await speak(answer.replace(/₹/g, ""), opts.language ?? "hi", {
      timeoutMs: opts.ttsTimeoutMs ?? 8000,
      quality: opts.audioQuality ?? "fast",
    });
    if (audio.audioBase64) audioBase64 = audio.audioBase64;
  }

  return { answer, answerSource, docs, facts, sources, ...(audioBase64 ? { audioBase64 } : {}) };
}

export async function askShopAssistant(
  merchant: MerchantContext,
  question: string,
  opts: AskAssistantOptions = {},
): Promise<{ answer: string; audioBase64?: string; sources: AssistantSource[] }> {
  const res = await runRagPipeline(merchant, question, opts);
  return {
    answer: res.answer,
    ...(res.audioBase64 ? { audioBase64: res.audioBase64 } : {}),
    sources: res.sources,
  };
}
