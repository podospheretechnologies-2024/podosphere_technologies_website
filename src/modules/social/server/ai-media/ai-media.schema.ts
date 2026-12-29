import 'server-only';
import { z } from 'zod';
import {
  AI_CLIP_PROMPT_MAX_LENGTH,
  AI_CLIP_SECONDS,
  AI_CONSENT_NAME_MAX_LENGTH,
  AI_CONSENT_PURPOSE_MAX_LENGTH,
  AI_DIALOGUE_MAX_LENGTH,
  AI_MEDIA_MAX_LIMIT_USD,
  AI_SCRIPT_MAX_LENGTH,
  AI_SPOKEN_LANGUAGES,
  AI_VOICE_IDS,
  AI_VOICE_STYLE_IDS,
} from '../../config/ai-media';

/** The price that was on the button. A higher one is refused, so nobody pays more than they saw. */
const shownCostUsd = z.number().min(0).max(AI_MEDIA_MAX_LIMIT_USD);

export const makeVoiceSchema = z.object({
  script: z.string().trim().min(2, 'Write what the voice should say').max(AI_SCRIPT_MAX_LENGTH),
  voiceId: z.enum(AI_VOICE_IDS),
  style: z.enum(AI_VOICE_STYLE_IDS),
  shownCostUsd,
});
export type MakeVoiceBody = z.infer<typeof makeVoiceSchema>;

export const makeClipSchema = z
  .object({
    prompt: z
      .string()
      .trim()
      .min(10, 'Describe the scene in a sentence')
      .max(AI_CLIP_PROMPT_MAX_LENGTH),
    seconds: z.literal(AI_CLIP_SECONDS),
    shape: z.enum(['portrait', 'landscape']),
    dialogue: z.string().trim().max(AI_DIALOGUE_MAX_LENGTH).optional(),
    dialogueLanguage: z.enum(AI_SPOKEN_LANGUAGES).optional(),
    referenceMediaId: z.string().min(1).max(64).optional(),
    /** Asked for every reference picture. */
    realPerson: z.boolean().optional(),
    consentId: z.string().min(1).max(64).optional(),
    shownCostUsd,
  })
  .refine((body) => !body.referenceMediaId || body.realPerson !== undefined, {
    message: 'Say whether the picture shows a real person',
  })
  .refine((body) => !body.realPerson || body.consentId, {
    message: 'A real person needs an approved consent recording first',
  });
export type MakeClipBody = z.infer<typeof makeClipSchema>;

export const mediaLimitSchema = z.object({
  limitUsd: z.number().min(0).max(AI_MEDIA_MAX_LIMIT_USD),
});

export const consentDetailsSchema = z.object({
  personName: z.string().trim().min(2, 'Write the person’s name').max(AI_CONSENT_NAME_MAX_LENGTH),
  purpose: z
    .string()
    .trim()
    .min(3, 'Write what the videos are for')
    .max(AI_CONSENT_PURPOSE_MAX_LENGTH),
  adult: z.literal('true', { error: 'Confirm that the person is 18 or older' }),
});
export type ConsentDetails = z.infer<typeof consentDetailsSchema>;

export const newVoiceSchema = z.object({
  personName: consentDetailsSchema.shape.personName,
  purpose: consentDetailsSchema.shape.purpose,
  adult: z.literal(true, { error: 'Confirm that the person is 18 or older' }),
});
export type NewVoiceBody = z.infer<typeof newVoiceSchema>;

export const copiedSpeechSchema = z.object({
  script: makeVoiceSchema.shape.script,
  speech: z.instanceof(Blob, { error: 'The voice is missing' }),
});

export const consentChangeSchema = z.object({ action: z.enum(['approve', 'withdraw']) });

/** Runs a finished video was made from. */
export const videoJobIdsSchema = z
  .string()
  .transform((value) => value.split(',').filter(Boolean))
  .pipe(z.array(z.string().max(64)).min(1, 'Make a voice or a clip first').max(4));
