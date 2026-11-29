/**
 * Unified TTS + ElevenLabs client (https://elevenlabs.io/docs/api-reference/text-to-speech/convert).
 *
 * speak() lives in this single module:
 *  - TTS_PROVIDER=elevenlabs|sarvam (default: elevenlabs)
 *  - ELEVENLABS_MODEL_FAST (default: eleven_flash_v2_5) for voice/assistant replies
 *  - ELEVENLABS_MODEL_RICH (default: eleven_multilingual_v2) for evening summaries
 *  - Audio cached in memory by (text, model)
 *  - Fallback chain: ElevenLabs → Sarvam → null (never fails the caller on TTS outage)
 */
import { env } from "./env";
import { speakSarvam, type AppLanguage, type SpeechAudio } from "./sarvam";

const ELEVEN_BASE_URL = "https://api.elevenlabs.io";
const TTS_MIME = "audio/mpeg";
const TTS_CACHE_MAX = 300;
const DEFAULT_TIMEOUT_MS = 6000;

export type TtsQuality = "fast" | "rich";

export type SpeakOptions =
  | number
  | {
      timeoutMs?: number;
      quality?: TtsQuality;
      model?: string;
    };

export type SpeakResult = SpeechAudio & {
  provider: "elevenlabs" | "sarvam" | null;
  model: string | null;
};

/** Cache audio by `${model}|${text}` so repeat plays are instant. */
const ttsCache = new Map<string, string>();

function getCached(text: string, model: string): string | undefined {
  const key = `${model}|${text}`;
  const hit = ttsCache.get(key);
  if (!hit) return undefined;
  ttsCache.delete(key);
  ttsCache.set(key, hit);
  return hit;
}

function setCached(text: string, model: string, audioBase64: string): void {
  const key = `${model}|${text}`;
  ttsCache.set(key, audioBase64);
  if (ttsCache.size > TTS_CACHE_MAX) {
    ttsCache.delete(ttsCache.keys().next().value!);
  }
}

export async function synthesizeElevenLabs(
  text: string,
  opts: { model?: string; voiceId?: string; timeoutMs?: number } = {},
): Promise<{ audioBase64: string; mimeType: string; cached: boolean; model: string }> {
  if (!env.ELEVENLABS_API_KEY) {
    throw new Error("ELEVENLABS_API_KEY is not set");
  }
  const clean = text.trim().slice(0, 2500);
  const model = opts.model ?? env.ELEVENLABS_MODEL_FAST;
  const hit = getCached(clean, model);
  if (hit) {
    return { audioBase64: hit, mimeType: TTS_MIME, cached: true, model };
  }

  const voiceId = opts.voiceId ?? env.ELEVENLABS_VOICE_ID;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${ELEVEN_BASE_URL}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "xi-api-key": env.ELEVENLABS_API_KEY,
        "Content-Type": "application/json",
        Accept: TTS_MIME,
      },
      body: JSON.stringify({
        text: clean,
        model_id: model,
        voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new Error(`ElevenLabs TTS timed out after ${timeoutMs / 1000}s`);
    }
    throw new Error(`ElevenLabs request failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`ElevenLabs TTS ${res.status}: ${errText.slice(0, 200) || "unknown error"}`);
  }

  const audioBase64 = Buffer.from(await res.arrayBuffer()).toString("base64");
  if (!audioBase64) throw new Error("ElevenLabs TTS returned empty audio");

  setCached(clean, model, audioBase64);
  return { audioBase64, mimeType: TTS_MIME, cached: false, model };
}

/**
 * Single TTS entrypoint across the whole API.
 * Fallback chain: ElevenLabs → Sarvam → null (never throws).
 */
export async function speak(
  text: string,
  language: AppLanguage = "hi",
  options: SpeakOptions = {},
): Promise<SpeakResult> {
  if (env.MOCK_VOICE) return { audioBase64: null, mimeType: null, cached: false, provider: null, model: null };
  const clean = text.trim().slice(0, 2500);
  if (!clean) return { audioBase64: null, mimeType: null, cached: false, provider: null, model: null };

  const opts = typeof options === "number" ? { timeoutMs: options } : options;
  const quality = opts.quality ?? "fast";
  const elevenModel = opts.model ?? (quality === "rich" ? env.ELEVENLABS_MODEL_RICH : env.ELEVENLABS_MODEL_FAST);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (env.TTS_PROVIDER === "elevenlabs") {
    if (env.ELEVENLABS_API_KEY) {
      try {
        const res = await synthesizeElevenLabs(clean, { model: elevenModel, timeoutMs });
        return { audioBase64: res.audioBase64, mimeType: res.mimeType, cached: res.cached, provider: "elevenlabs", model: res.model };
      } catch (err) {
        console.warn(`[tts] elevenlabs (${elevenModel}) failed, falling back to sarvam: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  if (env.SARVAM_API_KEY) {
    const sarvamModel = "bulbul:v3";
    const cacheKeyText = `${language}|${clean}`;
    const hit = getCached(cacheKeyText, sarvamModel);
    if (hit) {
      return { audioBase64: hit, mimeType: TTS_MIME, cached: true, provider: "sarvam", model: sarvamModel };
    }
    try {
      const res = await speakSarvam(clean, language, timeoutMs);
      if (res.audioBase64 && res.mimeType) {
        setCached(cacheKeyText, sarvamModel, res.audioBase64);
        return { ...res, provider: "sarvam", model: sarvamModel };
      }
    } catch (err) {
      console.warn(`[tts] sarvam fallback failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  return { audioBase64: null, mimeType: null, cached: false, provider: null, model: null };
}

/** True when at least one TTS provider can generate audio right now. */
export function isTtsConfigured(): boolean {
  if (env.MOCK_VOICE) return false;
  return Boolean((env.TTS_PROVIDER === "elevenlabs" && env.ELEVENLABS_API_KEY) || env.SARVAM_API_KEY);
}

/** Fill the TTS cache with fixed replies at startup so first calls are instant. */
export function prewarmSpeech(phrases: Array<{ text: string; language: AppLanguage }>): void {
  if (!isTtsConfigured()) return;
  void (async () => {
    const started = Date.now();
    let ok = 0;
    for (const p of phrases) {
      const res = await speak(p.text, p.language, { quality: "fast" });
      if (res.audioBase64) ok++;
    }
    console.log(`tts: pre-warmed ${ok}/${phrases.length} replies via ${env.TTS_PROVIDER} in ${Date.now() - started}ms`);
  })();
}
