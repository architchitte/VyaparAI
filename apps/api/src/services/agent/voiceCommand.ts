/**
 * One voice command: audio → Sarvam STT → fast YES/NO or LLM/rules multi-action plan →
 * session/drafts/services → reply template → TTS.
 * Keeps legacy fields (intent, result, replyText) populated from actions[0] for backwards compatibility.
 */
import { badRequest } from "../../lib/errors";
import { speak } from "../../lib/elevenlabs";
import { env } from "../../lib/env";
import type { MerchantContext } from "../../lib/merchant";
import { transcribe, type AppLanguage } from "../../lib/sarvam";
import { handleCommandPlan } from "./handle";
import { extractCommandPlan, toLegacyIntent } from "./intent";
import { replies } from "./replies";
import { getOrCreateSession } from "./sessions";
import type { AgentActionResult, AgentResult, Intent, NavigateTo, VoiceRequestContext } from "./types";

const TTS_MAX_CHARS = 90;
const TOTAL_BUDGET_MS = 4500;
const TTS_MIN_MS = 1000;
const TTS_MAX_MS = 2500;

export type VoiceInput = {
  audio?: { buffer: Buffer; mimeType: string };
  text?: string;
  languageHint?: AppLanguage;
  tts: boolean;
  sessionId?: string;
  context?: VoiceRequestContext;
};

export type VoiceCommandResponse = {
  transcript: string;
  sttConverted: boolean;
  language: AppLanguage;
  sessionId: string;
  actions: AgentActionResult[];
  intent: Intent;
  intentSource: "llm" | "fallback";
  llmError?: { kind: string; message: string; retryAfterSec?: number };
  result: AgentResult;
  replyText: string;
  replySpeech: string;
  replyAudioBase64: string | null;
  replyAudioMimeType: string | null;
  ttsError?: string;
  ttsSkipped?: "too_long" | "disabled";
  navigateTo?: NavigateTo;
  timings: { sttMs: number; llmMs: number; actionMs: number; ttsMs: number; totalMs: number };
};

export async function runVoiceCommand(merchant: MerchantContext, input: VoiceInput): Promise<VoiceCommandResponse> {
  const started = Date.now();
  const timings = { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 };

  // 1) Speech → text
  let transcript = input.text?.trim() ?? "";
  let sttLanguage: AppLanguage | null = input.languageHint ?? null;
  let sttConverted = false;
  if (input.audio) {
    const t = Date.now();
    const stt = await transcribe(input.audio.buffer, input.audio.mimeType, input.languageHint, input.text);
    transcript = stt.text;
    sttLanguage = stt.languageCode ?? sttLanguage;
    sttConverted = stt.converted;
    timings.sttMs = Date.now() - t;
  }
  if (!input.audio && !transcript) throw badRequest("AUDIO_OR_TEXT_REQUIRED", "Send an 'audio' file or a 'text' field");

  const session = await getOrCreateSession(merchant.id, input.sessionId);

  // 2) Text → multi-action plan (fast YES/NO or LLM + fallback rules)
  let plan: Awaited<ReturnType<typeof extractCommandPlan>>["plan"];
  let intentSource: "llm" | "fallback" = "fallback";
  let llmError: VoiceCommandResponse["llmError"];
  if (transcript) {
    const extracted = await extractCommandPlan(transcript);
    plan = extracted.plan;
    intentSource = extracted.source;
    llmError = extracted.llmError;
    timings.llmMs = extracted.llmMs;
  } else {
    plan = { language: sttLanguage ?? "hi", actions: [{ type: "unknown", confidence: 0 }] };
  }

  // 3) Plan → session / draft / services
  const t3 = Date.now();
  let actions: AgentActionResult[];
  let legacyResult: AgentResult;
  let replyText: string;
  let replySpeech: string;
  let navigateTo: NavigateTo | undefined;

  if (transcript) {
    const handled = await handleCommandPlan(merchant, session, plan, transcript, input.context);
    actions = handled.actions;
    legacyResult = handled.legacyResult;
    replyText = handled.replyText;
    replySpeech = handled.replySpeech;
    navigateTo = handled.navigateTo;
  } else {
    const u = replies(plan.language).unknown();
    actions = [{ type: "unknown", status: "done", replyText: u.text, replySpeech: u.speech }];
    legacyResult = { kind: "unknown" };
    replyText = u.text;
    replySpeech = u.speech;
  }
  timings.actionMs = Date.now() - t3;

  // 4) Reply → speech
  let audio: { audioBase64: string | null; mimeType: string | null } = { audioBase64: null, mimeType: null };
  let ttsError: string | undefined;
  const ttsSkipped = !input.tts || env.MOCK_VOICE ? "disabled" : replySpeech.length > TTS_MAX_CHARS ? "too_long" : undefined;
  if (!ttsSkipped) {
    const t4 = Date.now();
    try {
      const budget = Math.min(TTS_MAX_MS, Math.max(TTS_MIN_MS, TOTAL_BUDGET_MS - (Date.now() - started)));
      audio = await speak(replySpeech, plan.language, { timeoutMs: budget, quality: "fast" });
    } catch (err) {
      ttsError = err instanceof Error ? err.message : String(err);
    }
    timings.ttsMs = Date.now() - t4;
  }

  timings.totalMs = Date.now() - started;
  const intent = toLegacyIntent(plan, transcript);
  console.log(
    `voice: ${plan.actions.map((a) => a.type).join("+")} via ${intentSource}${llmError ? `(${llmError.kind})` : ""} ` +
      `stt=${timings.sttMs}${sttConverted ? "(converted)" : ""} llm=${timings.llmMs} action=${timings.actionMs} tts=${timings.ttsMs} total=${timings.totalMs}ms ` +
      `"${transcript.slice(0, 60)}"`,
  );

  return {
    transcript,
    sttConverted,
    language: plan.language,
    sessionId: session.id,
    actions,
    intent,
    intentSource,
    ...(llmError ? { llmError } : {}),
    result: legacyResult,
    replyText,
    replySpeech,
    replyAudioBase64: audio.audioBase64,
    replyAudioMimeType: audio.mimeType,
    ...(ttsError ? { ttsError } : {}),
    ...(ttsSkipped ? { ttsSkipped } : {}),
    ...(navigateTo ? { navigateTo } : {}),
    timings,
  };
}
