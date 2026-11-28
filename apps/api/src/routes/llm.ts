import { Router } from "express";
import { env } from "../lib/env";
import { AppError } from "../lib/errors";
import { ok } from "../lib/http";
import { generateText, LlmError } from "../lib/llm";

export const llmRouter = Router();

/** Smoke test: confirms the Gemini key and model work (or that MOCK_LLM is on). */
llmRouter.get("/llm/test", async (_req, res) => {
  const started = Date.now();
  try {
    const reply = await generateText('Reply with only the word "Namaste" written in Hindi (Devanagari script).');
    ok(res, { mock: env.MOCK_LLM, model: env.GEMINI_MODEL ?? null, reply: reply.trim(), ms: Date.now() - started });
  } catch (err) {
    if (err instanceof LlmError) throw new AppError(502, "LLM_ERROR", err.message);
    throw err;
  }
});
