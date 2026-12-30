import { z } from 'zod';

/** What a browser says about how it connects. */
export const answerCallSchema = z.object({
  sdp: z
    .string()
    .max(20_000, 'The audio connection of this browser is too long')
    .refine((sdp) => sdp.startsWith('v=0'), 'The audio connection of this browser is not readable'),
});

export const declineCallSchema = z.object({
  /** Not only on this screen: the caller is turned away. */
  all: z.boolean().default(false),
});

const numberId = z.string().uuid();
export const saveCallSettingsSchema = z.object({ numberId, enabled: z.boolean() });
export const checkCallNumberSchema = z.object({ numberId });
export const switchCallingAtMetaSchema = z.object({ numberId, on: z.boolean() });
