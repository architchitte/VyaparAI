import { Router } from "express";
import { briefingAudioResponse, briefingResponse } from "../contracts/briefing";
import { okStub } from "../lib/http";
import { stubBriefing, stubBriefingAudio } from "../services/stubs/briefing";

/** Evening voice briefing. STUB: fixture data in the final shape (docs/api.md), meta.stub = true. */
export const briefingRouter = Router();

briefingRouter.get("/briefing/today", (_req, res) => {
  okStub(res, briefingResponse.parse(stubBriefing()));
});

briefingRouter.get("/briefing/today/audio", (_req, res) => {
  okStub(res, briefingAudioResponse.parse(stubBriefingAudio()));
});
