import 'server-only';
import { z } from 'zod';
import {
  AI_TEAM_MAX_POSTS,
  CLIENT_MESSAGE_LANGUAGES,
  MADE_FORMATS,
  MADE_LIMITS,
  RESEARCH_MAX_IDEAS,
  SLIDE_LAYOUTS,
  SLIDE_LIMITS,
  SLIDE_LOOKS,
} from '../../config/ai-team';

const WEBSITE_ERROR = 'Enter the website, for example example.com';
/** People type "example.com"; https is assumed. */
const website = z
  .string()
  .trim()
  .min(1, WEBSITE_ERROR)
  .max(500, WEBSITE_ERROR)
  .transform((value) => (/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`))
  .pipe(z.url({ protocol: /^https?$/, error: WEBSITE_ERROR }));

const wish = z.string().trim().max(MADE_LIMITS.wish, 'Say it in fewer words').optional();
const groups = z
  .array(z.string().min(1).max(191))
  .min(1, 'Pick a post first')
  .max(AI_TEAM_MAX_POSTS, `At most ${AI_TEAM_MAX_POSTS} posts at once`);
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month');

export const competitorSchema = z.object({
  url: website,
  name: z.string().trim().max(100).optional(),
});
export const researchSchema = z.object({ website: website.optional(), wish });
export const keepIdeasSchema = z.object({
  kept: z.array(z.string().max(64)).max(RESEARCH_MAX_IDEAS),
});
export const makeSchema = z.object({ groups, format: z.enum(MADE_FORMATS).optional(), wish });
export const reviewSchema = z.object({ groups });
/** `updatedAt` of the version on screen, so that nobody writes over what they did not see. */
const version = z.iso.datetime('Load the page again');
export const usePostSchema = z.object({ version, replaceMedia: z.boolean().default(false) });
/** The message on screen; `done` false when sending it did not work after all. */
export const closeMessageSchema = z.object({ version, done: z.boolean() });
export const messageSchema = z.object({
  kind: z.enum(['approval', 'reply']),
  language: z.enum(CLIENT_MESSAGE_LANGUAGES),
  month: monthSchema,
  wish,
});

const text = (label: string, max: number) =>
  z.string().trim().max(max, `${label} can have at most ${max} characters`);

const slideSchema = z
  .object({
    layout: z.enum(SLIDE_LAYOUTS),
    label: text('The label', SLIDE_LIMITS.label),
    title: text('The title', SLIDE_LIMITS.title),
    highlight: text('The highlight', SLIDE_LIMITS.title),
    text: text('The text', SLIDE_LIMITS.text),
    items: z
      .array(text('A line', SLIDE_LIMITS.item))
      .max(SLIDE_LIMITS.items, `A slide can have ${SLIDE_LIMITS.items} lines`)
      .transform((items) => items.filter(Boolean)),
    leftLabel: text('The left label', SLIDE_LIMITS.sideLabel),
    leftText: text('The left text', SLIDE_LIMITS.sideText),
    rightLabel: text('The right label', SLIDE_LIMITS.sideLabel),
    rightText: text('The right text', SLIDE_LIMITS.sideText),
  })
  .refine((slide) => slide.title || slide.text, 'A slide needs a title');

export const editMadeSchema = z.object({
  version,
  look: z.enum(SLIDE_LOOKS).optional(),
  slides: z
    .array(slideSchema)
    .min(1, 'Keep at least one slide')
    .max(SLIDE_LIMITS.slides, `At most ${SLIDE_LIMITS.slides} slides`)
    .optional(),
  reel: z
    .object({
      hook: text('The hook', 300),
      scenes: z
        .array(
          z.object({
            timecode: text('The time', 40),
            visual: text('A scene', 600),
            onScreenText: text('The text on screen', 200),
          })
        )
        .max(12, 'At most 12 scenes'),
      voiceover: text('The voiceover', 2000),
      cta: text('The call to action', 300),
    })
    .optional(),
  caption: text('The caption', MADE_LIMITS.caption).optional(),
  hashtags: z
    .array(z.string().trim().max(60))
    .max(MADE_LIMITS.hashtags, `At most ${MADE_LIMITS.hashtags} hashtags`)
    .optional(),
});

export type EditMadeBody = z.infer<typeof editMadeSchema>;
