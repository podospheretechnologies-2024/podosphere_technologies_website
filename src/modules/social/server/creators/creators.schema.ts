import { z } from 'zod';
import {
  CREATOR_DEALS,
  CREATOR_STAGES,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  DISCLOSURES,
} from '../../config/creators';
import { SHORT_LINK_URL_MAX_LENGTH } from '../../config/short-links';
import { postCodeSchema } from '../post-sales/post-sales.schema';

const id = z.string().min(1).max(191);
const ids = <T extends string>(list: readonly { id: T }[]) =>
  z.enum(list.map((item) => item.id) as [T, ...T[]]);

const required = (max: number, message: string) =>
  z.string().trim().min(1, message).max(max, `At most ${max} characters`);
/** Empty text clears the field. */
const text = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label}: at most ${max} characters`)
    .transform((value) => value || null)
    .nullable()
    .optional();
const handle = (max: number, label: string) =>
  z
    .string()
    .transform((value) => value.trim().replace(/^@/, ''))
    .pipe(z.string().max(max, `${label}: at most ${max} characters`))
    .transform((value) => value || null)
    .nullable()
    .optional();
const amount = (label: string) =>
  z
    .number(`${label}: enter an amount`)
    .min(0, `${label} cannot be less than 0`)
    .max(9_999_999_999, `${label} is too large`)
    .transform((value) => Math.round(value * 100) / 100)
    .nullable()
    .optional();
const day = z.iso.date('Pick a date');
/** `updatedAt` of what the person was looking at, so that nobody overwrites what they never saw. */
const seen = {
  updatedAt: z.iso
    .datetime('Load the page again, then save.')
    .transform((value) => new Date(value)),
};

const person = {
  name: required(120, 'Enter the name of the creator'),
  instagram: handle(64, 'Instagram'),
  youtube: handle(120, 'YouTube'),
  otherHandle: text(120, 'Other profile'),
  phone: text(32, 'Phone').refine(
    (value) => !value || /^\+?[\d\s()-]{6,}$/.test(value),
    'Enter a phone number with digits only'
  ),
  email: text(191, 'Email').refine(
    (value) => !value || z.email().safeParse(value).success,
    'This is not an email address'
  ),
  city: text(80, 'City'),
  notes: text(5000, 'Notes'),
};

const collab = {
  title: required(160, 'Say what the collaboration is about'),
  dealType: ids(CREATOR_DEALS),
  feeAmount: amount('Fee'),
  commissionPercent: z
    .number('Commission: enter a number')
    .min(0, 'Commission cannot be less than 0')
    .max(100, 'Commission can be at most 100 percent')
    .transform((value) => Math.round(value * 100) / 100)
    .nullable()
    .optional(),
  productValue: amount('Product value'),
  agreedNote: text(5000, 'What was agreed'),
};

/** A new collaboration, with somebody the agency knows (`creatorId`) or a new person. */
export const createCollabSchema = z
  .object({
    creatorId: id.optional(),
    creator: z.object(person).optional(),
    collab: z.object({ ...collab, stage: ids(CREATOR_STAGES).default('to_contact') }),
  })
  .refine((body) => Boolean(body.creatorId) !== Boolean(body.creator), {
    message: 'Pick a creator or enter a new one',
  });

/** Changes hold only what was changed: everything left out stays as it is. */
export const updateCreatorSchema = z.object(person).partial().extend(seen);
export const updateCollabSchema = z
  .object({ ...collab, stage: ids(CREATOR_STAGES) })
  .partial()
  .extend(seen);

export const searchCreatorsSchema = z.object({
  q: z.string().trim().min(2, 'Type at least 2 letters').max(120),
});

export const createDeliverableSchema = z.object({
  kind: ids(DELIVERABLE_KINDS),
  dueDate: day.nullable().optional(),
});

export const updateDeliverableSchema = z
  .object({
    kind: ids(DELIVERABLE_KINDS),
    dueDate: day.nullable(),
    status: ids(DELIVERABLE_STATUSES),
    /** Only kept to be opened by a person; the server never asks for it. */
    postUrl: z
      .string()
      .trim()
      .transform((value) => value || null)
      .nullable()
      .refine((value) => {
        if (!value) return true;
        const url = URL.canParse(value) ? new URL(value) : null;
        return url?.protocol === 'https:' && !url.username && !url.password;
      }, 'The link to the post must start with https://')
      .refine((value) => !value || value.length <= 2048, 'The link to the post is too long'),
    postedAt: day.nullable(),
    disclosure: ids(DISCLOSURES),
    mediaId: id.nullable(),
    /** For the file `mediaId` and no other. Who wrote it down and when is set by the server. */
    reuse: z.discriminatedUnion('allowed', [
      z.object({ allowed: z.literal(false), mediaId: id }),
      z.object({
        allowed: z.literal(true),
        mediaId: id,
        scope: required(255, 'Say what the file may be used for'),
        proof: required(255, 'Say how the creator gave permission'),
        until: day.nullable().default(null),
      }),
    ]),
  })
  .partial()
  .extend(seen);

export const createCreatorCodeSchema = z.object({
  code: postCodeSchema.shape.code,
  /** Day the creator got it, in the store's time zone. Today when left out. */
  startsOn: day.optional(),
});

export const creatorLinkSchema = z.object({
  /** Page of the store; empty = its home page. */
  targetUrl: z
    .url({ protocol: /^https?$/, error: 'The page must start with https://' })
    .max(SHORT_LINK_URL_MAX_LENGTH, 'The address is too long')
    .optional(),
});

export const removeCreatorSchema = z.object({
  /** From every client of the agency, not only this one. Owner or admin. */
  everywhere: z.boolean().default(false),
  /** Also the files the creator sent. */
  files: z.boolean().default(false),
});

export type CreateCollabBody = z.infer<typeof createCollabSchema>;
export type UpdateCreatorBody = z.infer<typeof updateCreatorSchema>;
export type UpdateCollabBody = z.infer<typeof updateCollabSchema>;
export type CreateDeliverableBody = z.infer<typeof createDeliverableSchema>;
export type UpdateDeliverableBody = z.infer<typeof updateDeliverableSchema>;
export type CreateCreatorCodeBody = z.infer<typeof createCreatorCodeSchema>;
export type RemoveCreatorBody = z.infer<typeof removeCreatorSchema>;
