import { z } from 'zod';
import {
  INBOX_FILTER_PLATFORMS,
  INBOX_FILES_MAX,
  INBOX_KINDS,
  INBOX_LABEL_MAX,
  INBOX_LABELS_PER_THREAD,
  INBOX_NOTE_MAX,
  INBOX_STATUSES,
  INBOX_VIEWS,
} from '../../config/inbox';

export const LEAD_STAGES = ['new', 'contacted', 'qualified', 'won', 'lost'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const INBOX_TRIAGE_LABELS = [
  'question',
  'complaint',
  'lead',
  'spam',
  'praise',
  'other',
] as const;
export type InboxTriageLabel = (typeof INBOX_TRIAGE_LABELS)[number];

export const INBOX_TRIAGE_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type InboxTriagePriority = (typeof INBOX_TRIAGE_PRIORITIES)[number];

export const INBOX_TRIAGE_SENTIMENTS = ['positive', 'neutral', 'negative'] as const;
export type InboxTriageSentiment = (typeof INBOX_TRIAGE_SENTIMENTS)[number];

export const DEFAULT_INBOX_SLA_HOURS = 4;

/** Query of the chat list. `client` is read by the scope, not here. */
export const listThreadsQuerySchema = z.object({
  view: z.enum(INBOX_VIEWS).optional(),
  platform: z.enum(INBOX_FILTER_PLATFORMS).optional(),
  kind: z.enum(INBOX_KINDS).optional(),
  label: z.string().trim().min(1).max(INBOX_LABEL_MAX).optional(),
  q: z.string().trim().max(120).optional(),
});

export const updateThreadSchema = z.object({
  assigneeId: z.string().uuid().nullable().optional(),
  slaDueAt: z.string().datetime().nullable().optional(),
  status: z.enum(INBOX_STATUSES).optional(),
  labels: z
    .array(z.string().trim().min(1).max(INBOX_LABEL_MAX))
    .max(INBOX_LABELS_PER_THREAD, `Up to ${INBOX_LABELS_PER_THREAD} labels per chat`)
    .optional(),
  unread: z.boolean().optional(),
  /** False lets auto replies answer in this chat again. */
  autoPaused: z.boolean().optional(),
});

export const addNoteSchema = z.object({
  text: z.string().trim().min(1, 'Write the note').max(INBOX_NOTE_MAX),
});

export const replyThreadSchema = z.object({
  text: z.string().trim().min(1, 'Reply text is required').max(8000),
  /** Public answer under the comment, or a direct message. Default: the way the person wrote. */
  as: z.enum(INBOX_KINDS).optional(),
});

/** The team's reply: text, files, or both. The client portal keeps the text-only one above. */
export const teamReplySchema = replyThreadSchema
  .extend({
    text: z.string().trim().max(8000).default(''),
    /** Tokens from POST /api/social/inbox/{id}/files. */
    files: z
      .array(z.string().min(1).max(4000))
      .max(INBOX_FILES_MAX, `Up to ${INBOX_FILES_MAX} files in one reply`)
      .default([]),
  })
  .refine(({ text, files }) => text || files.length > 0, 'Reply text is required');

export const triageThreadSchema = z.object({
  /** When false, classify only (no draftReply). Default true. */
  includeDraft: z.boolean().optional().default(true),
});

export const triageResultSchema = z.object({
  label: z.enum(INBOX_TRIAGE_LABELS),
  priority: z.enum(INBOX_TRIAGE_PRIORITIES),
  sentiment: z.enum(INBOX_TRIAGE_SENTIMENTS),
  draftReply: z.string(),
});

/** Query of the leads board. `before` and `beforeId` name the last lead that is already shown. */
export const leadBoardQuerySchema = z.object({
  id: z.string().max(64).optional(),
  stage: z.enum(LEAD_STAGES).optional(),
  source: z.string().trim().max(64).optional(),
  search: z.string().trim().max(120).optional(),
  formId: z.string().trim().max(64).optional(),
  /** Empty or "unassigned": leads of nobody. */
  assigneeId: z
    .string()
    .trim()
    .transform((id) => (id === '' || id === 'unassigned' ? null : id))
    .optional(),
  before: z.iso.datetime().optional(),
  beforeId: z.string().max(64).optional(),
});
export type LeadBoardQuery = z.infer<typeof leadBoardQuerySchema>;

export const updateLeadStageSchema = z.object({
  stage: z.enum(LEAD_STAGES),
});

export const scoreLeadSchema = z.object({
  /** When true, also push the scored lead to PodoCRM if linked. Default false. */
  pushToCrm: z.boolean().optional().default(false),
});

export const assignLeadsSchema = z.object({
  leadIds: z.array(z.string().uuid()).min(1).max(200),
  assigneeId: z.string().uuid().nullable(),
});
