import { z } from 'zod';
import { RESEARCH_LIMITS } from '../../config/research';

export const reportStartSchema = z.object({
  topics: z
    .array(
      z
        .string()
        .trim()
        .max(RESEARCH_LIMITS.topic, `A topic can have at most ${RESEARCH_LIMITS.topic} characters`)
    )
    .max(RESEARCH_LIMITS.topics, `At most ${RESEARCH_LIMITS.topics} topics`)
    .transform((topics) => [...new Set(topics.filter(Boolean))]),
  wish: z.string().trim().max(RESEARCH_LIMITS.wish, 'Say it in fewer words').optional(),
});
export type ReportStartBody = z.infer<typeof reportStartSchema>;

export const reportIdeasSchema = z.object({
  kept: z.array(z.string().max(64)).max(RESEARCH_LIMITS.ideas),
});
