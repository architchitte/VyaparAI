import { z } from "zod";

export const remindResponse = z.object({
  proposalId: z.uuid(),
  status: z.literal("sent"),
  messagePreview: z.string(),
});

export const remindAllResponse = z.object({
  count: z.number().int().nonnegative(),
  proposalIds: z.array(z.uuid()),
});

export type RemindResponse = z.infer<typeof remindResponse>;
export type RemindAllResponse = z.infer<typeof remindAllResponse>;
