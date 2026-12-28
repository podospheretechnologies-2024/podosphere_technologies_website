import 'server-only';
import { z } from 'zod';
import { LEAD_STAGES } from '../inbox/inbox.schema';

export const updatePortalLeadStageSchema = z.object({
  stage: z.enum(LEAD_STAGES),
});

/** All filters are combined. `after` is the `next` of the page before. */
export const portalLeadsQuerySchema = z.object({
  stage: z.enum(LEAD_STAGES).optional(),
  search: z.string().trim().max(100).optional(),
  after: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z_[\w-]+$/)
    .refine((value) => !Number.isNaN(Date.parse(value.split('_')[0]!)))
    .optional(),
});

export type PortalLeadsQuery = z.infer<typeof portalLeadsQuerySchema>;
export type UpdatePortalLeadStageBody = z.infer<typeof updatePortalLeadStageSchema>;
