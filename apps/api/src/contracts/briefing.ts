import { z } from "zod";
import { isoDate } from "./common";

export const briefingIcon = z.enum(["sales", "udhaar", "recovered", "regulars", "stock", "festival"]);
export const navigateTarget = z.enum(["home", "khata", "suggestions", "stock", "restock", "regulars", "loan"]);

export const briefingResponse = z.object({
  date: isoDate,
  /** Full briefing in Hindi (what the audio says). */
  text: z.string(),
  points: z.array(z.object({ icon: briefingIcon, labelHi: z.string(), labelEn: z.string(), value: z.string() })),
  tomorrowAction: z.object({ textHi: z.string(), textEn: z.string(), navigateTo: navigateTarget }),
  audioAvailable: z.boolean(),
});

/** audioBase64 / mimeType are null when MOCK_VOICE=true (speak `text` on-device). cached = served from storage. */
export const briefingAudioResponse = z.object({
  audioBase64: z.string().min(1).nullable(),
  mimeType: z.literal("audio/mpeg").nullable(),
  cached: z.boolean(),
});

export type BriefingResponse = z.infer<typeof briefingResponse>;
export type BriefingAudioResponse = z.infer<typeof briefingAudioResponse>;
