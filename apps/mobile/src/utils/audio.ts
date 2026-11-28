import { Platform } from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import * as Speech from "expo-speech";
import type { AppLanguage } from "@/api/types";

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, "");
  const len = clean.length;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array(Math.floor((len * 3) / 4) - padding);
  let outIdx = 0;

  for (let i = 0; i < len; i += 4) {
    const a = BASE64_CHARS.indexOf(clean[i]);
    const b = BASE64_CHARS.indexOf(clean[i + 1]);
    const c = clean[i + 2] === "=" ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const d = clean[i + 3] === "=" ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (outIdx < out.length) out[outIdx++] = (n >> 16) & 255;
    if (outIdx < out.length) out[outIdx++] = (n >> 8) & 255;
    if (outIdx < out.length) out[outIdx++] = n & 255;
  }
  return out;
}

let activePlayer: AudioPlayer | null = null;

export function stopAllSpeech(): void {
  try {
    Speech.stop();
  } catch {
    // ignore
  }
  if (activePlayer) {
    try {
      activePlayer.pause();
      activePlayer.remove();
    } catch {
      // ignore
    }
    activePlayer = null;
  }
}

function toBcp47(lang: AppLanguage): string {
  if (lang === "mr") return "mr-IN";
  if (lang === "en") return "en-IN";
  return "hi-IN";
}

export function speakOnDevice(text: string, language: AppLanguage = "hi", onDone?: () => void): void {
  stopAllSpeech();
  Speech.speak(text, {
    language: toBcp47(language),
    rate: 0.95,
    pitch: 1.0,
    onDone,
    onStopped: onDone,
    onError: onDone,
  });
}

export async function cacheBase64Audio(
  audioBase64: string,
  mimeType?: string | null,
  cacheName = `vyapar-tts-${Date.now()}`,
): Promise<string> {
  if (Platform.OS === "web") {
    return `data:${mimeType || "audio/mpeg"};base64,${audioBase64}`;
  }
  const ext = mimeType?.includes("wav") ? "wav" : "mp3";
  const safeName = cacheName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const file = new File(Paths.cache, `${safeName}.${ext}`);
  file.create({ overwrite: true });
  await file.write(decodeBase64(audioBase64));
  return file.uri;
}

/**
 * Plays Sarvam base64 audio when available; falls back cleanly to on-device expo-speech
 * when MOCK_VOICE=true, replyAudioBase64 is null, or TTS was skipped/errored.
 */
export async function playVoiceReply(opts: {
  audioBase64?: string | null;
  mimeType?: string | null;
  fallbackText: string;
  language?: AppLanguage;
  onStatus?: (playing: boolean) => void;
}): Promise<void> {
  const { audioBase64, mimeType, fallbackText, language = "hi", onStatus } = opts;
  stopAllSpeech();

  if (!audioBase64) {
    onStatus?.(true);
    speakOnDevice(fallbackText, language, () => onStatus?.(false));
    return;
  }

  try {
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
    const uri = await cacheBase64Audio(audioBase64, mimeType);

    const player = createAudioPlayer(uri);
    activePlayer = player;
    onStatus?.(true);

    const sub = player.addListener("playbackStatusUpdate", (status) => {
      if (status.didJustFinish) {
        onStatus?.(false);
        sub.remove();
        if (activePlayer === player) {
          player.remove();
          activePlayer = null;
        }
      }
    });

    player.play();
  } catch {
    onStatus?.(true);
    speakOnDevice(fallbackText, language, () => onStatus?.(false));
  }
}
