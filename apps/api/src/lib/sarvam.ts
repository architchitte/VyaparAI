/**
 * Sarvam AI voice client (plain fetch, docs.sarvam.ai):
 *   STT  POST /speech-to-text  model saaras:v4, mode codemix (Hinglish: English words in
 *        Latin, Hindi/Marathi words in native script). Accepts m4a/AAC/WAV/MP3/OGG directly;
 *        if Sarvam still rejects a file (400), it is converted with ffmpeg to 16 kHz mono WAV
 *        (lib/audio.ts) and sent once more. Max 30 s per request.
 *   TTS  POST /text-to-speech  model bulbul:v3, MP3 output, number normalisation on.
 * MOCK_VOICE=true: transcribe() returns the client's text, speak() returns no audio
 * (the app falls back to on-device speech).
 */
import { toWav16kMono } from "./audio";
import { env } from "./env";

const BASE_URL = "https://api.sarvam.ai";
// Short timeouts keep the voice loop snappy; a failed TTS just means on-device speech.
const STT_TIMEOUT_MS = 6000;
const TTS_TIMEOUT_MS = 5000;
const STT_MODEL = "saaras:v4";
const STT_MODE = "codemix";
const TTS_MODEL = "bulbul:v3";
const TTS_SPEAKER = "ritu";
const TTS_CODEC = "mp3";
const TTS_MIME = "audio/mpeg";
const TTS_CACHE_MAX = 300;

export type AppLanguage = "hi" | "mr" | "en";

const TO_SARVAM: Record<AppLanguage, string> = { hi: "hi-IN", mr: "mr-IN", en: "en-IN" };

export function fromSarvamLanguage(code: string | null | undefined): AppLanguage | null {
  if (!code) return null;
  if (code.startsWith("mr")) return "mr";
  if (code.startsWith("en")) return "en";
  if (code.startsWith("hi")) return "hi";
  return null;
}

export class SarvamError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "SarvamError";
  }
}

function apiKey(): string {
  if (!env.SARVAM_API_KEY) throw new SarvamError("SARVAM_API_KEY is not set (or set MOCK_VOICE=true)");
  return env.SARVAM_API_KEY;
}

async function sarvamFetch(path: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(BASE_URL + path, {
      ...init,
      headers: { "api-subscription-key": apiKey(), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new SarvamError(`Sarvam ${path} did not respond within ${timeoutMs / 1000}s`);
    }
    throw new SarvamError(`Sarvam request failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    const hint = res.status === 403 ? " (check SARVAM_API_KEY)" : res.status === 429 ? " (rate limited)" : "";
    throw new SarvamError(`Sarvam ${path} ${res.status}${hint}: ${body.error?.message ?? "unknown error"}`, res.status);
  }
  return body;
}

const EXTENSIONS: Record<string, string> = {
  "audio/mp4": "m4a", "audio/m4a": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3",
  "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/ogg": "ogg",
  "audio/webm": "webm", "audio/3gpp": "3gp", "audio/amr": "amr", "audio/flac": "flac",
};

/**
 * Sarvam checks the declared content type: "audio/m4a" (what Expo / React Native usually send)
 * is rejected, while the same bytes as "audio/x-m4a" are accepted. Map aliases to the names
 * Sarvam lists, so we don't pay ~1 s for an ffmpeg conversion.
 */
const MIME_ALIASES: Record<string, string> = {
  "audio/m4a": "audio/x-m4a", "audio/x-mp4": "audio/mp4", "audio/mp3": "audio/mpeg", "audio/x-mp3": "audio/mpeg",
  "audio/wave": "audio/wav", "audio/vnd.wave": "audio/wav", "audio/x-aac": "audio/aac", "audio/x-flac": "audio/flac",
};
const MIME_BY_EXTENSION: Record<string, string> = {
  m4a: "audio/x-m4a", mp4: "audio/mp4", aac: "audio/aac", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg",
  opus: "audio/ogg", webm: "audio/webm", "3gp": "audio/3gpp", amr: "audio/amr", flac: "audio/flac", caf: "audio/x-caf",
};

/** Upload types Sarvam STT documents as accepted. Anything else is converted to WAV first. */
const SARVAM_ACCEPTED = new Set([
  "audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg", "audio/mp3", "audio/aac", "audio/x-aac", "audio/aiff", "audio/x-aiff",
  "audio/ogg", "audio/opus", "audio/flac", "audio/x-flac", "audio/mp4", "audio/x-m4a", "audio/amr", "audio/x-ms-wma", "audio/webm",
]);

const MIME_BY_EXTENSION_REVERSE: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_BY_EXTENSION).map(([ext, mime]) => [mime, ext]),
);

/** Content type to declare to Sarvam; guesses from the file name when the phone sends octet-stream. */
export function normalizeAudioMime(mimeType: string | undefined, filename?: string): string {
  const declared = (mimeType ?? "").split(";")[0]!.trim().toLowerCase();
  if (declared.startsWith("audio/")) return MIME_ALIASES[declared] ?? declared;
  const ext = filename?.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[ext] ?? "audio/x-m4a"; // Expo's default recording format
}

/**
 * Speech → text. `mockText` is used when MOCK_VOICE=true (the client sends its own text).
 * `langHint` narrows detection; omit for auto-detect (Hindi / Marathi / English / Hinglish).
 */
export type Transcript = {
  text: string;
  languageCode: AppLanguage | null;
  rawLanguageCode: string | null;
  /** True when Sarvam rejected the original file and we retried with ffmpeg → 16 kHz WAV. */
  converted: boolean;
};

async function sttRequest(audio: Buffer, type: string, filename: string, langHint?: AppLanguage) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type }), filename);
  form.append("model", STT_MODEL);
  form.append("mode", STT_MODE);
  form.append("language_code", langHint ? TO_SARVAM[langHint] : "unknown");
  return (await sarvamFetch("/speech-to-text", { method: "POST", body: form }, STT_TIMEOUT_MS)) as {
    transcript?: string;
    language_code?: string | null;
  };
}

export async function transcribe(
  audio: Buffer,
  mimeType: string,
  langHint?: AppLanguage,
  mockText?: string,
): Promise<Transcript> {
  if (env.MOCK_VOICE) {
    if (!mockText) throw new SarvamError("MOCK_VOICE=true: send the spoken text in the 'text' field");
    return { text: mockText, languageCode: langHint ?? null, rawLanguageCode: null, converted: false };
  }
  const type = normalizeAudioMime(mimeType);
  const ext = EXTENSIONS[type] ?? MIME_BY_EXTENSION_REVERSE[type] ?? "m4a";

  let body: Awaited<ReturnType<typeof sttRequest>>;
  let converted = false;

  // Not a format Sarvam lists → convert straight away instead of paying for a rejected upload.
  if (!SARVAM_ACCEPTED.has(type)) {
    const wav = await toWav16kMono(audio, ext).catch((e: unknown) => {
      throw new SarvamError(`Unsupported audio ${type} and conversion failed: ${e instanceof Error ? e.message : e}`, 400);
    });
    body = await sttRequest(wav, "audio/wav", "command.wav", langHint);
    return { ...toTranscript(body), converted: true };
  }

  try {
    body = await sttRequest(audio, type, `command.${ext}`, langHint);
  } catch (err) {
    // Format rejected → convert with ffmpeg and retry once. (Too-long audio can't be fixed this way.)
    const rejected = err instanceof SarvamError && err.status === 400 && !/duration/i.test(err.message);
    if (!rejected) throw err;
    console.warn(`sarvam: STT rejected ${type} (${err.message}); retrying as 16 kHz WAV`);
    let wav: Buffer;
    try {
      wav = await toWav16kMono(audio, ext);
    } catch (convErr) {
      throw new SarvamError(`${err.message}; conversion also failed: ${convErr instanceof Error ? convErr.message : convErr}`, 400);
    }
    body = await sttRequest(wav, "audio/wav", "command.wav", langHint);
    converted = true;
  }
  return { ...toTranscript(body), converted };
}

function toTranscript(body: { transcript?: string; language_code?: string | null }): Omit<Transcript, "converted"> {
  return {
    text: (body.transcript ?? "").trim(),
    languageCode: fromSarvamLanguage(body.language_code),
    rawLanguageCode: body.language_code ?? null,
  };
}

// In-memory TTS cache: common replies ("Nahi aaya. Saaman mat dena.") become instant.
const ttsCache = new Map<string, string>();

export type SpeechAudio = { audioBase64: string | null; mimeType: string | null; cached: boolean };

/** Text → speech (base64 MP3). Returns no audio when MOCK_VOICE=true. */
/** `timeoutMs` defaults to 5 s; the live voice loop passes a shorter budget (no audio = on-device speech). */
export async function speak(text: string, language: AppLanguage, timeoutMs = TTS_TIMEOUT_MS): Promise<SpeechAudio> {
  if (env.MOCK_VOICE) return { audioBase64: null, mimeType: null, cached: false };
  const clean = text.trim().slice(0, 2500);
  const key = `${language}|${clean}`;
  const hit = ttsCache.get(key);
  if (hit) {
    ttsCache.delete(key); // refresh LRU position
    ttsCache.set(key, hit);
    return { audioBase64: hit, mimeType: TTS_MIME, cached: true };
  }

  const body = (await sarvamFetch("/text-to-speech", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: clean,
      language_code: TO_SARVAM[language],
      model: TTS_MODEL,
      speaker: TTS_SPEAKER,
      output_audio_codec: TTS_CODEC,
      enable_preprocessing: true, // reads "2100 रुपये" / dates naturally
    }),
  }, timeoutMs)) as { audios?: string[] };
  const audioBase64 = (body.audios ?? []).join("");
  if (!audioBase64) throw new SarvamError("Sarvam TTS returned no audio");

  ttsCache.set(key, audioBase64);
  if (ttsCache.size > TTS_CACHE_MAX) ttsCache.delete(ttsCache.keys().next().value!);
  return { audioBase64, mimeType: TTS_MIME, cached: false };
}

/**
 * Fill the TTS cache with fixed replies at startup so they are instant from the first use.
 * Runs in the background, one at a time; failures are ignored.
 */
export function prewarmSpeech(phrases: Array<{ text: string; language: AppLanguage }>): void {
  if (env.MOCK_VOICE || !env.SARVAM_API_KEY) return;
  void (async () => {
    const started = Date.now();
    let ok = 0;
    for (const p of phrases) {
      try {
        await speak(p.text, p.language);
        ok++;
      } catch {
        // not critical: that reply will just be generated on first use
      }
    }
    console.log(`sarvam: pre-warmed ${ok}/${phrases.length} TTS replies in ${Date.now() - started}ms`);
  })();
}

export type ServicePing = { ok: boolean; mode: "mock" | "real"; detail: string; latencyMs: number | null };

/**
 * Lightweight live check for GET /health/full: an empty TTS request. Sarvam answers 400/422
 * (validation) when the key is accepted and 401/403 when it is not; no audio is generated.
 */
export async function pingSarvam(timeoutMs = 4000): Promise<ServicePing> {
  if (env.MOCK_VOICE) return { ok: true, mode: "mock", detail: "MOCK_VOICE on (typed text, on-device speech)", latencyMs: null };
  if (!env.SARVAM_API_KEY) return { ok: false, mode: "real", detail: "SARVAM_API_KEY not set", latencyMs: null };
  const started = Date.now();
  try {
    const res = await fetch(`${BASE_URL}/text-to-speech`, {
      method: "POST",
      headers: { "api-subscription-key": env.SARVAM_API_KEY, "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - started;
    if (res.status === 401 || res.status === 403) return { ok: false, mode: "real", detail: `key rejected (HTTP ${res.status})`, latencyMs };
    if (res.status >= 500) return { ok: false, mode: "real", detail: `Sarvam error HTTP ${res.status}`, latencyMs };
    return { ok: true, mode: "real", detail: `reachable, key accepted (HTTP ${res.status})`, latencyMs };
  } catch (err) {
    return { ok: false, mode: "real", detail: err instanceof Error && err.name === "TimeoutError" ? `no answer in ${timeoutMs / 1000}s` : "unreachable (network)", latencyMs: null };
  }
}
