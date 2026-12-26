import { z } from 'zod';
import {
  INBOX_AUTO_COMMENT_MAX,
  INBOX_AUTO_DM_MAX,
  INBOX_AUTO_KEYWORD_LENGTH_MAX,
  INBOX_AUTO_KEYWORDS_MAX,
  INBOX_AUTO_REPLY_WITH,
  INBOX_AUTO_SOURCES,
  INBOX_AUTO_TRIGGERS,
  INBOX_AUTO_WHEN,
  INBOX_KINDS,
  INBOX_PLATFORMS,
} from '../../config/inbox';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Use HH:mm (24h)');

const keywords = z
  .array(z.string().trim().min(1).max(INBOX_AUTO_KEYWORD_LENGTH_MAX))
  .max(INBOX_AUTO_KEYWORDS_MAX);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null);

const postExternalId = z.string().trim().min(1).max(191).nullable();

/** Instagram counts bytes, and Hindi takes three per letter. */
const INSTAGRAM_DM_BYTES = 1000;
const fitsInstagram = (text: string) => new TextEncoder().encode(text).length <= INSTAGRAM_DM_BYTES;
const TOO_LONG_FOR_INSTAGRAM = 'This direct message is too long for Instagram. Make it shorter';

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const saveInboxAutoSettingsSchema = z.object({
  enabled: z.boolean(),
  hoursStart: hhmm,
  hoursEnd: hhmm,
  hoursTimezone: z.string().trim().max(64).refine(isTimeZone, 'Unknown time zone'),
  hoursDays: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one day').max(7),
  handoverKeywords: keywords,
  handoverMessage: z
    .string()
    .trim()
    .min(1, 'Write the message for "talk to a person"')
    .max(INBOX_AUTO_DM_MAX)
    .refine(fitsInstagram, TOO_LONG_FOR_INSTAGRAM),
  signature: z.string().trim().max(300),
  assigneeId: z.string().uuid().nullable(),
});
export type SaveInboxAutoSettingsBody = z.infer<typeof saveInboxAutoSettingsSchema>;

export const saveInboxAutoRuleSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the rule').max(120),
    active: z.boolean(),
    source: z.enum(INBOX_AUTO_SOURCES),
    platform: z.enum(INBOX_PLATFORMS).nullable(),
    postExternalId,
    trigger: z.enum(INBOX_AUTO_TRIGGERS),
    keywords,
    when: z.enum(INBOX_AUTO_WHEN),
    replyWith: z.enum(INBOX_AUTO_REPLY_WITH),
    commentText: optionalText(INBOX_AUTO_COMMENT_MAX),
    dmText: optionalText(INBOX_AUTO_DM_MAX),
    aiNotes: optionalText(4000),
    handOver: z.boolean(),
    priority: z.number().int().min(0).max(10_000),
  })
  .superRefine((rule, ctx) => {
    if (rule.trigger === 'keyword' && rule.keywords.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Add at least one keyword', path: ['keywords'] });
    }
    if (rule.trigger === 'first_message' && rule.source === 'comment') {
      ctx.addIssue({
        code: 'custom',
        message: 'A greeting works on direct messages, not on comments',
        path: ['trigger'],
      });
    }
    if (rule.postExternalId && rule.source !== 'comment') {
      ctx.addIssue({
        code: 'custom',
        message: 'A rule for one post answers comments only',
        path: ['source'],
      });
    }
    if (rule.dmText && rule.platform !== 'facebook' && !fitsInstagram(rule.dmText)) {
      ctx.addIssue({ code: 'custom', message: TOO_LONG_FOR_INSTAGRAM, path: ['dmText'] });
    }
    if (rule.replyWith !== 'text') return;
    if (rule.source !== 'comment' && !rule.dmText) {
      ctx.addIssue({ code: 'custom', message: 'Write the direct message', path: ['dmText'] });
    }
    if (rule.source === 'comment' && !rule.commentText && !rule.dmText) {
      ctx.addIssue({
        code: 'custom',
        message: 'Write a comment reply, a direct message, or both',
        path: ['commentText'],
      });
    }
  });
export type SaveInboxAutoRuleBody = z.infer<typeof saveInboxAutoRuleSchema>;

export const testInboxAutoSchema = z.object({
  text: z.string().trim().min(1, 'Type a message to try').max(2000),
  kind: z.enum(INBOX_KINDS),
  platform: z.enum(INBOX_PLATFORMS),
  firstMessage: z.boolean(),
  postExternalId,
});
