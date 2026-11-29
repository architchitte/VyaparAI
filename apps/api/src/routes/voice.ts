import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { speak } from "../lib/elevenlabs";
import { AppError } from "../lib/errors";
import { ok, parseBody } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import { normalizeAudioMime, SarvamError } from "../lib/sarvam";
import { cancelDraft, confirmDraft, undoLastAction } from "../services/agent/draftExec";
import { runVoiceCommand } from "../services/agent/voiceCommand";

export const voiceRouter = Router();

// Sarvam's sync STT takes <=30 s of audio; an m4a of that length is well under 2 MB.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

const language = z.enum(["hi", "mr", "en"]);
const contextSchema = z.object({
  screen: z.string().max(60).optional(),
  focusedProposalId: z.uuid().nullable().optional(),
  visibleProposalIds: z.array(z.uuid()).max(20).optional(),
});

const commandBody = z.object({
  text: z.string().trim().min(1).max(500).optional(),
  language: language.optional(),
  sessionId: z.uuid().optional(),
  context: z.union([
    contextSchema,
    z.string().transform((s, ctx) => {
      try {
        return contextSchema.parse(JSON.parse(s));
      } catch {
        ctx.addIssue({ code: "custom", message: "Invalid JSON context" });
        return z.NEVER;
      }
    }),
  ]).optional(),
  // multipart sends strings
  tts: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).default(true),
});

/** multipart: audio=<file> [text] [language] [sessionId] [context] [tts] · JSON: { text, language?, sessionId?, context?, tts? } */
voiceRouter.post("/voice/command", upload.single("audio"), async (req, res) => {
  const body = parseBody(req, commandBody);
  const file = req.file;
  try {
    const data = await runVoiceCommand(currentMerchant(res), {
      audio: file ? { buffer: file.buffer, mimeType: normalizeAudioMime(file.mimetype, file.originalname) } : undefined,
      text: body.text,
      languageHint: body.language,
      tts: body.tts,
      sessionId: body.sessionId,
      context: body.context,
    });
    ok(res, data);
  } catch (err) {
    if (err instanceof SarvamError) throw new AppError(502, "STT_FAILED", err.message);
    throw err;
  }
});

voiceRouter.post("/voice/confirm", async (req, res) => {
  const body = parseBody(req, z.object({
    draftId: z.uuid(),
    edits: z.record(z.string(), z.unknown()).optional(),
  }));
  ok(res, await confirmDraft(currentMerchant(res), body.draftId, body.edits ?? {}));
});

voiceRouter.post("/voice/cancel", async (req, res) => {
  const body = parseBody(req, z.object({ draftId: z.uuid() }));
  ok(res, await cancelDraft(currentMerchant(res), body.draftId));
});

voiceRouter.post("/voice/undo-last", async (req, res) => {
  const body = parseBody(req, z.object({ sessionId: z.uuid().optional() }));
  ok(res, await undoLastAction(currentMerchant(res), body.sessionId));
});

voiceRouter.post("/voice/tts", async (req, res) => {
  const body = parseBody(req, z.object({ text: z.string().trim().min(1).max(2500), language: language.default("hi") }));
  const started = Date.now();
  const audio = await speak(body.text, body.language, { quality: "fast" });
  ok(res, { audioBase64: audio.audioBase64, mimeType: audio.mimeType, cached: audio.cached, ms: Date.now() - started });
});
