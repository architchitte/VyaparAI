/**
 * Audio conversion with the bundled ffmpeg (ffmpeg-static). Used only as a fallback when
 * Sarvam rejects an upload: anything → 16 kHz mono 16-bit WAV (what Sarvam recommends).
 * Temp files instead of pipes: phone m4a files usually keep the "moov" index at the END,
 * which ffmpeg cannot read from a non-seekable pipe.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";

const CONVERT_TIMEOUT_MS = 8000;

export class AudioConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudioConversionError";
  }
}

/**
 * Path of the bundled ffmpeg (ffmpeg.exe on Windows). ffmpeg-static downloads it in its own
 * install script, so it is missing if npm ran with --ignore-scripts.
 */
export function ffmpegBinary(): string {
  if (!ffmpegPath) throw new AudioConversionError(`ffmpeg-static has no binary for ${process.platform}-${process.arch}`);
  if (!existsSync(ffmpegPath)) {
    throw new AudioConversionError(`ffmpeg binary missing at ${ffmpegPath}. Run: npm rebuild ffmpeg-static --prefix apps/api`);
  }
  return ffmpegPath;
}

export async function toWav16kMono(input: Buffer, extension = "m4a"): Promise<Buffer> {
  const binary = ffmpegBinary();
  const id = randomUUID();
  const inFile = path.join(os.tmpdir(), `vyaparai-${id}.${extension.replace(/[^a-z0-9]/gi, "") || "bin"}`);
  const outFile = path.join(os.tmpdir(), `vyaparai-${id}.wav`);
  await fs.writeFile(inFile, input);
  try {
    await new Promise<void>((resolve, reject) => {
      // execFile (no shell): paths with spaces such as "New folder" are passed safely on Windows.
      execFile(
        binary,
        ["-hide_banner", "-loglevel", "error", "-y", "-i", inFile, "-ac", "1", "-ar", "16000", "-sample_fmt", "s16", "-f", "wav", outFile],
        { timeout: CONVERT_TIMEOUT_MS, windowsHide: true },
        (err, _stdout, stderr) =>
          err ? reject(new AudioConversionError(`ffmpeg failed: ${stderr.trim().split("\n").pop() || err.message}`)) : resolve(),
      );
    });
    return await fs.readFile(outFile);
  } finally {
    await Promise.allSettled([fs.unlink(inFile), fs.unlink(outFile)]);
  }
}
