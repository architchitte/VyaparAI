/**
 * Evening voice briefing (feature 6). Numbers: facts.ts (reuses home / khata / proposals / restock).
 * Wording: spoken.ts (the LLM template + code-filled placeholders, fixed fallback). Cached per merchant +
 * IST date in `briefings`; rebuilt on ?refresh=true, or when older than 30 min during shop hours.
 * Read-only towards the shop: it never creates proposals, sends or spends anything.
 */
import { logAudit } from "../../lib/audit";
import type { BriefingAudioResponse, BriefingResponse } from "../../contracts/briefing";
import { getDb } from "../../lib/db";
import { env } from "../../lib/env";
import { AppError } from "../../lib/errors";
import type { MerchantContext } from "../../lib/merchant";
import { emitToMerchant } from "../../lib/realtime";
import { isTtsConfigured, speak } from "../../lib/elevenlabs";
import { istDate, istParts } from "../../lib/time";
import { isAllowlisted, sendText } from "../../lib/whatsapp";
import { runRagPipeline } from "../assistant";
import { audioFileName, audioMatches, loadAudio, storeAudio } from "./audio";
import { computeFacts } from "./facts";
import { buildPoints, fillTemplate, fixedTemplate, splitSentences, writeSpokenText } from "./spoken";
import type { StoredBriefing } from "./types";

/** During shop hours a cached briefing older than this is rebuilt automatically. */
export const BRIEFING_MAX_AGE_MINUTES = 30;
export const SHOP_OPEN_HOUR = 7;
export const SHOP_CLOSE_HOUR = 22;
export const SUMMARY_INSTRUCTION = "summarize today's sales, best items, dues to collect, one action for tomorrow";
const BRIEFING_TTS_TIMEOUT_MS = 20_000;

type BriefingRow = { text: string; facts: StoredBriefing | null; audio_url: string | null; text_source: string | null; updated_at: Date };

const isShopHours = (now: Date) => {
  const { hour } = istParts(now);
  return hour >= SHOP_OPEN_HOUR && hour < SHOP_CLOSE_HOUR;
};

/** TTS is possible (otherwise the app speaks `text` on-device). */
const ttsAvailable = () => isTtsConfigured();

async function loadRow(merchantId: string, date: string): Promise<BriefingRow | undefined> {
  const [row] = await getDb()<BriefingRow[]>`
    select text, facts, audio_url, text_source, updated_at from briefings
    where merchant_id = ${merchantId} and for_date = ${date}::date`;
  return row;
}

function toResponse(date: string, row: { text: string; facts: StoredBriefing; audio_url: string | null }): BriefingResponse {
  return {
    date,
    text: row.text,
    points: row.facts.points,
    tomorrowAction: row.facts.tomorrowAction,
    audioAvailable: ttsAvailable() || Boolean(row.audio_url),
  };
}

export function isStale(updatedAt: Date, now: Date = new Date()): boolean {
  return isShopHours(now) && now.getTime() - updatedAt.getTime() > BRIEFING_MAX_AGE_MINUTES * 60_000;
}

const isSummaryStale = (updatedAt: Date, now: Date = new Date()): boolean =>
  now.getTime() - updatedAt.getTime() > BRIEFING_MAX_AGE_MINUTES * 60_000;

/** Compute facts + wording, without saving. */
async function build(merchant: MerchantContext, useLlm: boolean, now: Date) {
  const facts = await computeFacts(merchant, now);
  const spoken = await writeSpokenText(facts, { useLlm });
  const { speech: _speech, ...tomorrowAction } = facts.tomorrowAction;
  const stored: StoredBriefing = { facts, points: buildPoints(facts), tomorrowAction };
  if (spoken.llmError) console.warn(`[briefing] fixed template used: ${spoken.llmError}`);
  return { stored, spoken };
}

async function saveBriefingRow(
  merchantId: string,
  stored: StoredBriefing,
  text: string,
  textSource: string,
  auditAction: "briefing_generated" | "summary_generated",
): Promise<BriefingRow> {
  return getDb().begin(async (tx) => {
    const [row] = await tx<(BriefingRow & { id: string })[]>`
      insert into briefings (merchant_id, for_date, text, facts, text_source, updated_at)
      values (${merchantId}, ${stored.facts.date}::date, ${text}, ${tx.json(stored as never)}, ${textSource}, now())
      on conflict (merchant_id, for_date) do update set
        text = excluded.text, facts = excluded.facts, text_source = excluded.text_source, updated_at = now(),
        audio_url = case when briefings.text = excluded.text then briefings.audio_url else null end
      returning id, text, facts, audio_url, text_source, updated_at`;
    await logAudit(merchantId, "agent", auditAction, "briefing", row!.id, {
      date: stored.facts.date, source: textSource, today_sales: stored.facts.todaySales,
      old_udhaar: stored.facts.udhaarToCollect, action: stored.tomorrowAction.navigateTo,
    }, tx);
    return row!;
  });
}

async function rebuild(merchant: MerchantContext, now: Date): Promise<BriefingRow> {
  const { stored, spoken } = await build(merchant, true, now);
  return saveBriefingRow(merchant.id, stored, spoken.text, spoken.source, "briefing_generated");
}

function summaryTextHasExactNumbers(text: string, todaySales: number, udhaarToCollect: number): boolean {
  const salesNum = Math.round(todaySales).toLocaleString("en-IN");
  const salesPlain = String(Math.round(todaySales));
  const hasSales = text.includes(salesNum) || text.includes(salesPlain);
  if (!hasSales) return false;
  if (udhaarToCollect > 0) {
    const dueNum = Math.round(udhaarToCollect).toLocaleString("en-IN");
    const duePlain = String(Math.round(udhaarToCollect));
    if (!text.includes(dueNum) && !text.includes(duePlain)) return false;
  }
  return splitSentences(text).length <= 4 && text.length <= 2500 && !/\{\{|\}\}/.test(text);
}

/** Build today's summary via the RAG ask pipeline + fixed instruction, enforcing exact SQL numbers. */
async function rebuildSummary(merchant: MerchantContext, now: Date): Promise<BriefingRow> {
  const [facts, rag] = await Promise.all([
    computeFacts(merchant, now),
    runRagPipeline(merchant, SUMMARY_INSTRUCTION, {
      withAudio: false,
      language: "hi",
      instruction:
        `${SUMMARY_INSTRUCTION}. Write 3 to 4 short sentences in Hindi (Devanagari, under 400 characters) using ONLY the EXACT FACTS and RETRIEVED CONTEXT, mentioning today's exact sales total, best item(s), old dues to collect, and tomorrow's action.`,
    }),
  ]);
  const { speech: _speech, ...tomorrowAction } = facts.tomorrowAction;
  const stored: StoredBriefing = { facts, points: buildPoints(facts), tomorrowAction };

  const ragValid =
    rag.answerSource === "llm" &&
    summaryTextHasExactNumbers(rag.answer, facts.todaySales, facts.udhaarToCollect);
  const finalText = ragValid ? rag.answer : fillTemplate(fixedTemplate(facts), facts);
  const textSource = ragValid ? "rag_llm" : "rag_template";
  return saveBriefingRow(merchant.id, stored, finalText, textSource, "summary_generated");
}

/** GET /briefing/today: cached unless refresh, or stale (> 30 min old during shop hours). */
export async function getBriefing(merchant: MerchantContext, opts: { refresh?: boolean } = {}): Promise<BriefingResponse> {
  const now = new Date();
  const date = istDate(now);
  let row = await loadRow(merchant.id, date);
  if (!row?.facts || opts.refresh || isStale(row.updated_at, now)) row = await rebuild(merchant, now);
  return toResponse(date, { ...row, facts: row.facts! });
}

/** GET /summary/today: RAG pipeline + fixed instruction, cached 30 min (?refresh=true). */
export async function getSummary(merchant: MerchantContext, opts: { refresh?: boolean } = {}) {
  const now = new Date();
  const date = istDate(now);
  let row = await loadRow(merchant.id, date);
  if (!row?.facts || opts.refresh || isSummaryStale(row.updated_at, now)) {
    row = await rebuildSummary(merchant, now);
  }
  return {
    date,
    text: row.text,
    points: row.facts!.points.map(({ labelHi, labelEn, value }) => ({ labelHi, labelEn, value })),
    generatedAt: row.updated_at.toISOString(),
  };
}

async function ensureRowAudio(merchantId: string, date: string, row: BriefingRow): Promise<BriefingAudioResponse> {
  if (env.MOCK_VOICE) return { audioBase64: null, mimeType: null, cached: false };
  const fileName = audioFileName(merchantId, date, row.text);
  if (row.audio_url && audioMatches(row.audio_url, fileName)) {
    const mp3 = await loadAudio(row.audio_url);
    if (mp3) return { audioBase64: mp3.toString("base64"), mimeType: "audio/mpeg", cached: true };
  }

  let audio: Awaited<ReturnType<typeof speak>>;
  try {
    audio = await speak(row.text, "hi", { timeoutMs: BRIEFING_TTS_TIMEOUT_MS, quality: "rich" });
  } catch (err) {
    throw new AppError(502, "TTS_FAILED", `Briefing audio failed: ${err instanceof Error ? err.message : err}`);
  }
  if (!audio.audioBase64) return { audioBase64: null, mimeType: null, cached: false };
  const { audioUrl } = await storeAudio(merchantId, fileName, Buffer.from(audio.audioBase64, "base64"));
  await getDb().begin(async (tx) => {
    const [saved] = await tx<{ id: string }[]>`
      update briefings set audio_url = ${audioUrl}
      where merchant_id = ${merchantId} and for_date = ${date}::date and text = ${row.text}
      returning id`;
    if (saved) await logAudit(merchantId, "system", "briefing_audio_saved", "briefing", saved.id, { date, storage: audioUrl.split(":")[0] }, tx);
  });
  return { audioBase64: audio.audioBase64, mimeType: "audio/mpeg", cached: false };
}

/** GET /summary/today/audio via ElevenLabs rich model (with storage cache). */
export async function getSummaryAudio(merchant: MerchantContext) {
  const s = await getSummary(merchant);
  const row = (await loadRow(merchant.id, s.date))!;
  const a = await ensureRowAudio(merchant.id, s.date, row);
  return { audioBase64: a.audioBase64, mimeType: a.mimeType };
}

/**
 * Voice "aaj ka hisaab sunao": the first 2 sentences of today's briefing. Uses the cached one (any
 * age, the voice loop must stay < 4 s); without one, builds it from the fixed template (no LLM, not saved).
 */
export async function briefingForVoice(merchant: MerchantContext): Promise<{ text: string; summary: string }> {
  const row = await loadRow(merchant.id, istDate());
  const text = row?.text ?? (await build(merchant, false, new Date())).spoken.text;
  return { text, summary: splitSentences(text).slice(0, 2).join(" ") };
}

/** GET /briefing/today/audio: ElevenLabs rich / Sarvam TTS of today's text, stored once. */
export async function getBriefingAudio(merchant: MerchantContext): Promise<BriefingAudioResponse> {
  const briefing = await getBriefing(merchant);
  if (env.MOCK_VOICE) return { audioBase64: null, mimeType: null, cached: false };
  const row = (await loadRow(merchant.id, briefing.date))!;
  return ensureRowAudio(merchant.id, briefing.date, row);
}

/** CRON (19:00 IST): generate today's summary, save to briefings, emit "summary:ready", send WhatsApp if merchant phone is allowlisted. */
export async function runSummaryJob(merchant: MerchantContext) {
  const summary = await getSummary(merchant, { refresh: true });
  let audio: "stored" | "none" | "failed" = "none";
  if (ttsAvailable()) {
    try {
      const a = await getSummaryAudio(merchant);
      audio = a.audioBase64 ? "stored" : "none";
    } catch (err) {
      audio = "failed";
      console.warn(`[summary] audio failed: ${err instanceof Error ? err.message : err}`);
    }
  }
  const audioAvailable = ttsAvailable() || audio === "stored";
  emitToMerchant(merchant.id, "summary:ready", {
    date: summary.date,
    generatedAt: summary.generatedAt,
    audioAvailable,
  });

  const phone = merchant.phone ?? (await getDb()<{ phone: string | null }[]>`select phone from merchants where id = ${merchant.id}`)[0]?.phone ?? null;
  let whatsapp: "sent" | "mock_sent" | "failed" | "skipped" = "skipped";
  if (phone && isAllowlisted(phone)) {
    const res = await sendText(phone, summary.text);
    whatsapp = res.status === "sent" ? (res.mock ? "mock_sent" : "sent") : "failed";
    await getDb().begin(async (tx) => {
      await tx`
        insert into messages (merchant_id, to_phone, body, template_name, status, wa_message_id, mock, note, error, error_code, sent_at)
        values (${merchant.id}, ${phone}, ${summary.text}, 'daily_summary', ${res.status},
                ${res.status === "sent" ? res.waMessageId : null}, ${res.mock},
                ${res.status === "sent" ? res.note ?? null : null},
                ${res.status === "failed" ? res.reason : null},
                ${res.status === "failed" ? res.code ?? null : null},
                ${res.status === "sent" ? new Date() : null})`;
      await logAudit(merchant.id, "system", "summary_whatsapp", "briefing", merchant.id, {
        date: summary.date, status: whatsapp,
      }, tx);
    });
  }

  return { job: "summary", date: summary.date, text: summary.text, audio, whatsapp };
}

/** Job (21:00 IST): rebuild today's briefing + its audio, then tell the app ("briefing:ready" / "summary:ready"). */
export async function runBriefingJob(merchant: MerchantContext) {
  const briefing = await getBriefing(merchant, { refresh: true });
  let audio: "stored" | "none" | "failed" = "none";
  if (ttsAvailable()) {
    try {
      const a = await getBriefingAudio(merchant);
      audio = a.audioBase64 ? "stored" : "none";
    } catch (err) {
      audio = "failed";
      console.warn(`[briefing] audio failed: ${err instanceof Error ? err.message : err}`);
    }
  }
  emitToMerchant(merchant.id, "briefing:ready", { date: briefing.date, tomorrowAction: briefing.tomorrowAction, audioAvailable: briefing.audioAvailable });
  emitToMerchant(merchant.id, "summary:ready", { date: briefing.date, generatedAt: new Date().toISOString(), audioAvailable: briefing.audioAvailable });
  return { job: "briefing", date: briefing.date, text: briefing.text, tomorrowAction: briefing.tomorrowAction, audio };
}
