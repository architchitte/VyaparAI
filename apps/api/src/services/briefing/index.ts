/**
 * Evening voice briefing (feature 6). Numbers: facts.ts (reuses home / khata / proposals / restock).
 * Wording: spoken.ts (Gemini template + code-filled placeholders, fixed fallback). Cached per merchant +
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
import { audioFileName, audioMatches, loadAudio, storeAudio } from "./audio";
import { computeFacts } from "./facts";
import { buildPoints, splitSentences, writeSpokenText } from "./spoken";
import type { StoredBriefing } from "./types";

/** During shop hours a cached briefing older than this is rebuilt automatically. */
export const BRIEFING_MAX_AGE_MINUTES = 30;
export const SHOP_OPEN_HOUR = 7;
export const SHOP_CLOSE_HOUR = 22;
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

/** Compute facts + wording, without saving. */
async function build(merchant: MerchantContext, useLlm: boolean, now: Date) {
  const facts = await computeFacts(merchant, now);
  const spoken = await writeSpokenText(facts, { useLlm });
  const { speech: _speech, ...tomorrowAction } = facts.tomorrowAction;
  const stored: StoredBriefing = { facts, points: buildPoints(facts), tomorrowAction };
  if (spoken.llmError) console.warn(`[briefing] fixed template used: ${spoken.llmError}`);
  return { stored, spoken };
}

async function rebuild(merchant: MerchantContext, now: Date): Promise<BriefingRow> {
  const { stored, spoken } = await build(merchant, true, now);
  return getDb().begin(async (tx) => {
    const [row] = await tx<(BriefingRow & { id: string })[]>`
      insert into briefings (merchant_id, for_date, text, facts, text_source, updated_at)
      values (${merchant.id}, ${stored.facts.date}::date, ${spoken.text}, ${tx.json(stored as never)}, ${spoken.source}, now())
      on conflict (merchant_id, for_date) do update set
        text = excluded.text, facts = excluded.facts, text_source = excluded.text_source, updated_at = now(),
        audio_url = case when briefings.text = excluded.text then briefings.audio_url else null end
      returning id, text, facts, audio_url, text_source, updated_at`;
    await logAudit(merchant.id, "agent", "briefing_generated", "briefing", row!.id, {
      date: stored.facts.date, source: spoken.source, today_sales: stored.facts.todaySales,
      old_udhaar: stored.facts.udhaarToCollect, action: stored.tomorrowAction.navigateTo,
    }, tx);
    return row!;
  });
}

/** GET /briefing/today: cached unless refresh, or stale (> 30 min old during shop hours). */
export async function getBriefing(merchant: MerchantContext, opts: { refresh?: boolean } = {}): Promise<BriefingResponse> {
  const now = new Date();
  const date = istDate(now);
  let row = await loadRow(merchant.id, date);
  if (!row?.facts || opts.refresh || isStale(row.updated_at, now)) row = await rebuild(merchant, now);
  return toResponse(date, { ...row, facts: row.facts! });
}

/** GET /summary/today: concise summary shape sharing the cached briefing row. */
export async function getSummary(merchant: MerchantContext, opts: { refresh?: boolean } = {}) {
  const now = new Date();
  const date = istDate(now);
  let row = await loadRow(merchant.id, date);
  if (!row?.facts || opts.refresh || isStale(row.updated_at, now)) row = await rebuild(merchant, now);
  return {
    date,
    text: row.text,
    points: row.facts!.points.map(({ labelHi, labelEn, value }) => ({ labelHi, labelEn, value })),
    generatedAt: row.updated_at.toISOString(),
  };
}

export async function getSummaryAudio(merchant: MerchantContext) {
  const a = await getBriefingAudio(merchant);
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

/** GET /briefing/today/audio: Sarvam TTS of today's text, stored once (Storage, else local cache). */
export async function getBriefingAudio(merchant: MerchantContext): Promise<BriefingAudioResponse> {
  const briefing = await getBriefing(merchant);
  if (env.MOCK_VOICE) return { audioBase64: null, mimeType: null, cached: false };

  const row = (await loadRow(merchant.id, briefing.date))!;
  const fileName = audioFileName(merchant.id, briefing.date, row.text);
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
  const { audioUrl } = await storeAudio(merchant.id, fileName, Buffer.from(audio.audioBase64, "base64"));
  await getDb().begin(async (tx) => {
    const [saved] = await tx<{ id: string }[]>`
      update briefings set audio_url = ${audioUrl}
      where merchant_id = ${merchant.id} and for_date = ${briefing.date}::date and text = ${row.text}
      returning id`;
    if (saved) await logAudit(merchant.id, "system", "briefing_audio_saved", "briefing", saved.id, { date: briefing.date, storage: audioUrl.split(":")[0] }, tx);
  });
  return { audioBase64: audio.audioBase64, mimeType: "audio/mpeg", cached: false };
}

/** Job (21:00 IST): rebuild today's briefing + its audio, then tell the app ("briefing:ready"). */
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
