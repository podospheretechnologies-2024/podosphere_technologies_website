import 'server-only';
import { z } from 'zod';
import { channelOptionsSchema } from '../../config/channel-options';
import { MEDIA_ALT_TEXT_MAX_LENGTH, MEDIA_FORMATS } from '../../config/media';
import {
  POST_CONTENT_MAX_LENGTH,
  POST_LIST_FILTER_VALUES,
  POST_MAX_MEDIA,
  POST_MAX_THREAD_ITEMS,
  POST_SAVE_TYPES,
  RECURRENCE_MAX_RUNS_CAP,
  RECURRENCE_RULES,
} from '../../config/posts';
import { POST_MAX_TAGS } from '../../config/settings';

const recurrenceSchema = z
  .object({
    rule: z.enum(RECURRENCE_RULES),
    until: z.iso.datetime({ offset: true }).nullable().optional(),
    maxRuns: z
      .number()
      .int()
      .min(1)
      .max(RECURRENCE_MAX_RUNS_CAP, `At most ${RECURRENCE_MAX_RUNS_CAP} repeats`)
      .nullable()
      .optional(),
    evergreen: z.boolean().optional().default(false),
  })
  .nullable()
  .optional();

const threadItemSchema = z.object({
  content: z.string().max(POST_CONTENT_MAX_LENGTH, 'Post is too long'),
  mediaIds: z.array(z.string().min(1)).max(POST_MAX_MEDIA, 'Too many media files').default([]),
  /** Post, reel or story, by media id. Left out, the format in the library is used. */
  mediaFormats: z.record(z.string(), z.enum(MEDIA_FORMATS)).optional(),
  /** Alt text by media id; empty for none. It belongs to this post, not to the library. */
  mediaAlts: z
    .record(
      z.string(),
      z
        .string()
        .trim()
        .max(
          MEDIA_ALT_TEXT_MAX_LENGTH,
          `The alt text can have at most ${MEDIA_ALT_TEXT_MAX_LENGTH} characters`
        )
    )
    .optional(),
  delay: z.number().int().min(0).max(10_080).default(0),
});

const channelPostSchema = z.object({
  integrationId: z.string().min(1),
  /** Posted as the first comment after the main post (FB / IG / LinkedIn). */
  firstComment: z.string().max(POST_CONTENT_MAX_LENGTH, 'First comment is too long').optional(),
  /** Channel options; null clears them. Left out on an edit, the post keeps the ones it has. */
  options: channelOptionsSchema.nullable().optional(),
  values: z
    .array(threadItemSchema)
    .min(1, 'A post needs content')
    .max(POST_MAX_THREAD_ITEMS, 'Too many comments'),
});

export const savePostSchema = z.object({
  type: z.enum(POST_SAVE_TYPES),
  date: z.iso.datetime({ offset: true }),
  tagIds: z.array(z.string().min(1)).max(POST_MAX_TAGS, 'Too many tags').default([]),
  recurrence: recurrenceSchema,
  posts: z
    .array(channelPostSchema)
    .min(1, 'Select at least one channel')
    .refine(
      (posts) => new Set(posts.map((post) => post.integrationId)).size === posts.length,
      'Each channel can only be selected once'
    ),
});

export type SavePostBody = z.infer<typeof savePostSchema>;

export const listPostsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  state: z.enum(POST_LIST_FILTER_VALUES).default('all'),
  /** Only this channel; it still has to be in the caller's scope. */
  channel: z.string().max(64).optional(),
  tag: z.string().max(64).optional(),
});

export type ListPostsQuery = z.infer<typeof listPostsQuerySchema>;

export const calendarQuerySchema = z.object({
  startDate: z.iso.datetime({ offset: true }),
  endDate: z.iso.datetime({ offset: true }),
});

export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

export const reschedulePostSchema = z.object({
  date: z.iso.datetime({ offset: true }),
});

export type ReschedulePostBody = z.infer<typeof reschedulePostSchema>;
