import { Router } from "express";
import { env } from "../lib/env";
import { generateText, LlmError } from "../lib/llm";

export const llmRouter = Router();

/** Smoke test: confirms the Gemini key and model work (or that MOCK_LLM is on). */
llmRouter.get("/llm/test", async (_req, res) => {
  const started = Date.now();
  try {
    const reply = await generateText(
      'Reply with only the word "Namaste" written in Hindi (Devanagari script).',
    );
    res.json({
      ok: true,
      mock: env.MOCK_LLM,
      model: env.GEMINI_MODEL ?? null,
      reply: reply.trim(),
      ms: Date.now() - started,
    });
  } catch (err) {
    const message = err instanceof LlmError ? err.message : "Unexpected LLM error";
    res.status(502).json({ ok: false, mock: env.MOCK_LLM, error: message });
  }
});
