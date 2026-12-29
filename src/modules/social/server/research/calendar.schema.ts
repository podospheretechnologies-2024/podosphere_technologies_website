import { z } from 'zod';
import {
  PLAN_MAX_POSTS,
  PLAN_POSTS_PER_WEEK,
  PLAN_WEEKS,
  RESEARCH_LIMITS,
} from '../../config/research';
import { POST_CONTENT_MAX_LENGTH } from '../../config/posts';

const oneOf = <T extends number>(values: readonly T[], message: string) =>
  z.number().refine((value) => values.some((allowed) => allowed === value), message);

export const calendarStartSchema = z.object({
  from: z.iso.date('Pick a valid start day'),
  weeks: oneOf(PLAN_WEEKS, 'Pick how many weeks'),
  perWeek: oneOf(PLAN_POSTS_PER_WEEK, 'Pick how many posts a week'),
  wish: z.string().trim().max(RESEARCH_LIMITS.wish, 'Say it in fewer words').optional(),
});
export type CalendarStartBody = z.infer<typeof calendarStartSchema>;

export const calendarEditSchema = z.object({
  id: z.string().min(1).max(64),
  day: z.iso.date('Pick a valid day'),
  caption: z
    .string()
    .trim()
    .min(1, 'Write the caption first')
    .max(POST_CONTENT_MAX_LENGTH, 'The caption is too long'),
  brief: z.string().trim().max(2000, 'The notes can have at most 2000 characters'),
  /** What the person started from, to see that nobody changed it since. */
  was: z.object({ day: z.string(), caption: z.string(), brief: z.string() }).optional(),
});
export type CalendarEditBody = z.infer<typeof calendarEditSchema>;

export const calendarDraftsSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1, 'Tick a post first').max(PLAN_MAX_POSTS),
  integrationIds: z.array(z.string().min(1)).min(1, 'Pick at least one channel').max(50),
});
export type CalendarDraftsBody = z.infer<typeof calendarDraftsSchema>;
