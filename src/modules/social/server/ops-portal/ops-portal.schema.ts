import 'server-only';
import { z } from 'zod';
import {
  OPS_CLIENT_STATUSES,
  OPS_ENGAGEMENT_TYPES,
  OPS_SERVICE_CATEGORIES,
} from '../ops/ops.constants';

const id = z.string().trim().min(1).max(64);
/** Cut to a column size, counting characters the way MySQL does. */
const truncate = (max: number) => (value: string) => Array.from(value).slice(0, max).join('');
const name = z.string().trim().min(1).max(10_000).transform(truncate(191));
const phone = z.string().trim().max(32).nullable();

export const linkClientSchema = z.object({
  opsPortalClientId: id,
  name,
  whatsappPhone: phone.optional(),
  socialCustomerId: id.optional(),
});

export const updateClientSchema = z.object({
  name: name.optional(),
  whatsappPhone: phone.optional(),
});

/** Free text is cut to the column size so one long note never fails a whole sync chunk. */
const text = (max: number) =>
  z
    .string()
    .max(100_000)
    .transform((value) => value.slice(0, max))
    .nullable();

const money = z.number().min(-999_999_999_999).max(999_999_999_999).nullable();
const date = z.iso.date().nullable();
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const deskClientSchema = z.object({
  opsPortalClientId: id,
  socialCustomerId: id.nullable(),
  name: z.string().trim().min(1).max(500).transform((value) => value.slice(0, 160)),
  status: z.enum(OPS_CLIENT_STATUSES),
  engagementType: z.enum(OPS_ENGAGEMENT_TYPES).nullable(),
  monthlyFee: money,
  retainerStart: date,
  retainerMonths: z.number().int().min(0).max(1200).nullable(),
  teamNames: text(500),
  notes: text(16_000),
  workStatus: text(64),
  escalation: text(64),
  category: text(64),
  services: z
    .array(
      z.object({
        category: z.enum(OPS_SERVICE_CATEGORIES),
        subtype: z.string().trim().min(1).max(500).transform((value) => value.slice(0, 80)),
        groupLabel: text(64),
      })
    )
    .max(200),
  payments: z
    .array(
      z.object({
        externalId: id,
        amount: money,
        description: text(500),
        dueDate: date,
        paidAt: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).nullable(),
        monthKey,
      })
    )
    .max(2000),
});

export const deskSyncSchema = z.object({
  clients: z.array(deskClientSchema).max(200),
  fullSync: z.boolean(),
});

export const syncIdSchema = z.uuid().nullable();

/** `from` and `to` of the metrics and posts of a client. */
export const rangeQuerySchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine((q) => q.from <= q.to, { message: '"from" must not be after "to"' })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 + 1 <= 92, {
    message: 'The range can be at most 92 days',
  });

export const threadQuerySchema = z.object({
  before: z.iso.datetime({ offset: true }).optional(),
  /** Id of the oldest message already shown; with `before` it forms an exact cursor. */
  beforeId: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// The sender label column holds 191 characters, 13 of which are " (PodoSocial)".
const sentBy = z.string().trim().max(10_000).transform(truncate(178)).optional();

export const sendMessageSchema = z.union([
  z.strictObject({ text: z.string().trim().min(1).max(4096), sentBy }),
  z.strictObject({
    template: z.object({
      name: z.string().trim().min(1).max(512),
      language: z.string().trim().min(2).max(16),
      variables: z.array(z.string().min(1).max(1024)).max(30),
    }),
    sentBy,
  }),
]);

export const REQUEST_STATUSES = ['open', 'in_progress', 'done', 'declined'] as const;

export const requestsQuerySchema = z.object({ status: z.enum(REQUEST_STATUSES).optional() });

export const updateRequestSchema = z.object({
  status: z.enum(REQUEST_STATUSES),
  reply: z.string().trim().max(5000).optional(),
});

export const ssoSchema = z.object({
  email: z.email().max(320),
  customerId: id.optional(),
});

export const connectPortalSchema = z.object({
  baseUrl: z.url().max(500),
});

export type LinkClientBody = z.infer<typeof linkClientSchema>;
export type UpdateClientBody = z.infer<typeof updateClientSchema>;
export type DeskSyncBody = z.infer<typeof deskSyncSchema>;
export type SendMessageBody = z.infer<typeof sendMessageSchema>;
export type UpdateRequestBody = z.infer<typeof updateRequestSchema>;
export type SsoBody = z.infer<typeof ssoSchema>;
