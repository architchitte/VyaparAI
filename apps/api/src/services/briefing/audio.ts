/**
 * Briefing audio storage. Primary: private Supabase Storage bucket "briefings" (created if missing),
 * saved in briefings.audio_url as "supabase://briefings/<path>". Fallback (Storage down / not
 * configured): apps/api/.cache/briefings/<file> (gitignored), saved as "local:<file>".
 * File names carry a hash of the text, so a rebuilt briefing with new numbers gets new audio.
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getSupabase, isSupabaseConfigured } from "../../lib/supabase";

export const BUCKET = "briefings";
const STORAGE_PREFIX = `supabase://${BUCKET}/`;
const LOCAL_PREFIX = "local:";
const CACHE_DIR = path.join(__dirname, "..", "..", "..", ".cache", "briefings");

export const textHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

export function audioFileName(merchantId: string, date: string, text: string): string {
  return `${merchantId}-${date}-${textHash(text)}.mp3`;
}

/** True when a stored audio_url was made for exactly this text. */
export const audioMatches = (audioUrl: string | null, fileName: string) => Boolean(audioUrl?.endsWith(fileName));

let bucketReady = false;

async function ensureBucket(): Promise<void> {
  if (bucketReady) return;
  const storage = getSupabase().storage;
  const { data } = await storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await storage.createBucket(BUCKET, { public: false });
    if (error && !/already exists/i.test(error.message)) throw new Error(`createBucket: ${error.message}`);
  }
  bucketReady = true;
}

/** Store an MP3; returns the audio_url to save. Storage first, local file as fallback. */
export async function storeAudio(merchantId: string, fileName: string, mp3: Buffer): Promise<{ audioUrl: string; storage: "supabase" | "local"; warning?: string }> {
  let warning: string | undefined;
  if (isSupabaseConfigured()) {
    try {
      await ensureBucket();
      const objectPath = `${merchantId}/${fileName}`;
      const { error } = await getSupabase().storage.from(BUCKET).upload(objectPath, mp3, { contentType: "audio/mpeg", upsert: true });
      if (error) throw new Error(error.message);
      remember(STORAGE_PREFIX + objectPath, mp3);
      return { audioUrl: STORAGE_PREFIX + objectPath, storage: "supabase" };
    } catch (err) {
      warning = `Supabase Storage failed (${err instanceof Error ? err.message : err}); using local cache`;
      console.warn(`[briefing] ${warning}`);
    }
  }
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(path.join(CACHE_DIR, fileName), mp3);
  return { audioUrl: LOCAL_PREFIX + fileName, storage: "local", ...(warning ? { warning } : {}) };
}

// Recently served briefing files (a few per merchant per day): repeat plays skip the Storage download.
const memory = new Map<string, Buffer>();
const MEMORY_MAX = 20;

function remember(audioUrl: string, mp3: Buffer): Buffer {
  memory.set(audioUrl, mp3);
  if (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value!);
  return mp3;
}

/** Load a stored MP3, or undefined if it is gone. */
export async function loadAudio(audioUrl: string): Promise<Buffer | undefined> {
  const hit = memory.get(audioUrl);
  if (hit) return hit;
  try {
    if (audioUrl.startsWith(STORAGE_PREFIX)) {
      const { data, error } = await getSupabase().storage.from(BUCKET).download(audioUrl.slice(STORAGE_PREFIX.length));
      if (error || !data) return undefined;
      return remember(audioUrl, Buffer.from(await data.arrayBuffer()));
    }
    if (audioUrl.startsWith(LOCAL_PREFIX)) {
      return remember(audioUrl, await fs.readFile(path.join(CACHE_DIR, path.basename(audioUrl.slice(LOCAL_PREFIX.length)))));
    }
  } catch {
    return undefined;
  }
  return undefined;
}
