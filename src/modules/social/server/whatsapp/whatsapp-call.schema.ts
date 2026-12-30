import { z } from 'zod';
import { CALL_KEEP_DAYS, CALL_LANGUAGES, CALL_PURPOSE_MAX } from '../../config/whatsapp-calls';

/** What a browser says about how it connects. */
const sdp = z
  .string()
  .max(20_000, 'The audio connection of this browser is too long')
  .refine((text) => text.startsWith('v=0'), 'The audio connection of this browser is not readable');

export const answerCallSchema = z.object({ sdp });
export const startCallSchema = z.object({ conversationId: z.string().min(1).max(191), sdp });
export const callChatSchema = startCallSchema.pick({ conversationId: true });

export const declineCallSchema = z.object({
  /** Not only on this screen: the caller is turned away. */
  all: z.boolean().default(false),
});

const numberId = z.string().uuid();
export const saveCallSettingsSchema = z.object({
  numberId,
  enabled: z.boolean().optional(),
  outbound: z.boolean().optional(),
  record: z.boolean().optional(),
  transcribe: z.boolean().optional(),
  summarize: z.boolean().optional(),
  purpose: z
    .string()
    .trim()
    .min(3, 'Say in a few words why calls are recorded')
    .max(CALL_PURPOSE_MAX, `Use at most ${CALL_PURPOSE_MAX} characters`)
    .optional(),
  language: z.enum(Object.keys(CALL_LANGUAGES) as [keyof typeof CALL_LANGUAGES]).optional(),
  keepDays: z.number().int().min(CALL_KEEP_DAYS.min).max(CALL_KEEP_DAYS.max).optional(),
});
export type SaveCallSettings = Omit<z.infer<typeof saveCallSettingsSchema>, 'numberId'>;

export const checkCallNumberSchema = z.object({ numberId });
export const switchCallingAtMetaSchema = z.object({ numberId, on: z.boolean() });

/** What the AI makes of a transcript. */
export const callSummarySchema = z.object({
  summary: z.string(),
  nextSteps: z.array(z.string()),
});
