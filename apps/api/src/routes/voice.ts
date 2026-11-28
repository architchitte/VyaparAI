import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { AppError } from "../lib/errors";
import { ok, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { normalizeAudioMime, SarvamError, speak } from "../lib/sarvam";
import { runVoiceCommand } from "../services/agent/voiceCommand";

export const voiceRouter = Router();

// Sarvam's sync STT takes ≤30 s of audio; an m4a of that length is well under 2 MB.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

const language = z.enum(["hi", "mr", "en"]);
const commandBody = z.object({
  text: z.string().trim().min(1).max(500).optional(),
  language: language.optional(),
  // multipart sends strings
  tts: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).default(true),
});

/** multipart: audio=<file> [text] [language] [tts] · JSON: { text, language?, tts? } */
voiceRouter.post("/voice/command", upload.single("audio"), async (req, res) => {
  const body = parseBody(req, commandBody);
  const file = req.file;
  try {
    const data = await runVoiceCommand(currentMerchant(res), {
      audio: file ? { buffer: file.buffer, mimeType: normalizeAudioMime(file.mimetype, file.originalname) } : undefined,
      text: body.text,
      languageHint: body.language,
      tts: body.tts,
    });
    ok(res, data);
  } catch (err) {
    if (err instanceof SarvamError) throw new AppError(502, "STT_FAILED", err.message);
    throw err;
  }
});

voiceRouter.post("/voice/tts", async (req, res) => {
  const body = parseBody(req, z.object({ text: z.string().trim().min(1).max(2500), language: language.default("hi") }));
  const started = Date.now();
  try {
    const audio = await speak(body.text, body.language);
    ok(res, { ...audio, ms: Date.now() - started });
  } catch (err) {
    if (err instanceof SarvamError) throw new AppError(502, "TTS_FAILED", err.message);
    throw err;
  }
});
