/**
 * One voice command: audio → Sarvam STT → the LLM intent → services → reply template → Sarvam TTS.
 * Typed / MOCK_VOICE input skips STT. TTS failures never fail the command (the app can use
 * on-device speech instead).
 */
import { badRequest } from "../../lib/errors";
import type { MerchantContext } from "../../lib/merchant";
import { speak } from "../../lib/elevenlabs";
import { transcribe, type AppLanguage } from "../../lib/sarvam";
import { env } from "../../lib/env";
import { handleIntent, type AgentResult, type NavigateTo } from "./handle";
import { extractIntent, type Intent } from "./intent";
import { replies } from "./replies";

/** Longer replies are not synthesised (TTS time grows with length); the app speaks replyText on-device. */
const TTS_MAX_CHARS = 90;
/**
 * Whole-command budget. TTS gets what is left of it (at least TTS_MIN_MS, at most TTS_MAX_MS); past that the
 * reply comes back without audio and the app speaks replyText on-device. Keeps every command under ~4.5 s.
 */
const TOTAL_BUDGET_MS = 4500;
const TTS_MIN_MS = 1000;
const TTS_MAX_MS = 2500;

export type VoiceInput = {
  audio?: { buffer: Buffer; mimeType: string };
  text?: string;
  languageHint?: AppLanguage;
  tts: boolean;
};

export type VoiceCommandResponse = {
  transcript: string;
  /** True when Sarvam rejected the upload and it was converted to WAV with ffmpeg. */
  sttConverted: boolean;
  language: AppLanguage;
  intent: Intent;
  intentSource: "llm" | "fallback";
  llmError?: { kind: string; message: string; retryAfterSec?: number };
  result: AgentResult;
  replyText: string;
  replySpeech: string;
  replyAudioBase64: string | null;
  replyAudioMimeType: string | null;
  ttsError?: string;
  /** Why no server audio was made: "too_long" (speak replyText on-device) or "disabled". */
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

  // 2) Text → intent (the LLM, falling back to rules)
  let intent: Intent;
  let intentSource: "llm" | "fallback" = "fallback";
  let llmError: VoiceCommandResponse["llmError"];
  if (transcript) {
    const extracted = await extractIntent(transcript);
    intent = extracted.intent;
    intentSource = extracted.source;
    llmError = extracted.llmError;
    timings.llmMs = extracted.llmMs;
  } else {
    intent = { intent: "unknown", language: sttLanguage ?? "hi", confidence: 0 }; // silence / noise
  }

  // 3) Intent → services (read-only) → reply
  const t3 = Date.now();
  const outcome = transcript
    ? await handleIntent(merchant, intent, transcript)
    : { result: { kind: "unknown" as const }, reply: replies(intent.language).unknown() };
  timings.actionMs = Date.now() - t3;

  // 4) Reply → speech
  let audio: { audioBase64: string | null; mimeType: string | null } = { audioBase64: null, mimeType: null };
  let ttsError: string | undefined;
  const ttsSkipped = !input.tts || env.MOCK_VOICE ? "disabled" : outcome.reply.speech.length > TTS_MAX_CHARS ? "too_long" : undefined;
  if (!ttsSkipped) {
    const t4 = Date.now();
    try {
      const budget = Math.min(TTS_MAX_MS, Math.max(TTS_MIN_MS, TOTAL_BUDGET_MS - (Date.now() - started)));
      audio = await speak(outcome.reply.speech, intent.language, { timeoutMs: budget, quality: "fast" });
    } catch (err) {
      ttsError = err instanceof Error ? err.message : String(err);
    }
    timings.ttsMs = Date.now() - t4;
  }

  timings.totalMs = Date.now() - started;
  console.log(
    `voice: ${intent.intent} via ${intentSource}${llmError ? `(${llmError.kind})` : ""} ` +
      `stt=${timings.sttMs}${sttConverted ? "(converted)" : ""} llm=${timings.llmMs} action=${timings.actionMs} tts=${timings.ttsMs} total=${timings.totalMs}ms ` +
      `"${transcript.slice(0, 60)}"`,
  );

  return {
    transcript,
    sttConverted,
    language: intent.language,
    intent,
    intentSource,
    ...(llmError ? { llmError } : {}),
    result: outcome.result,
    replyText: outcome.reply.text,
    replySpeech: outcome.reply.speech,
    replyAudioBase64: audio.audioBase64,
    replyAudioMimeType: audio.mimeType,
    ...(ttsError ? { ttsError } : {}),
    ...(ttsSkipped ? { ttsSkipped } : {}),
    ...(outcome.navigateTo ? { navigateTo: outcome.navigateTo } : {}),
    timings,
  };
}
