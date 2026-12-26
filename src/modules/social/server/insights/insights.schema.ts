import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must look like 2026-01-31');

/** Query of GET /api/social/insights. "Lifetime" is left out on purpose: it is a per-client range. */
export const insightsQuerySchema = z
  .object({
    preset: z.enum(['7d', '30d', 'month', 'custom']).default('7d'),
    from: day.optional(),
    to: day.optional(),
  })
  .refine((q) => q.preset !== 'custom' || Boolean(q.from && q.to), {
    message: 'Pick a start and an end date',
  });

export type InsightsQuery = z.infer<typeof insightsQuerySchema>;
