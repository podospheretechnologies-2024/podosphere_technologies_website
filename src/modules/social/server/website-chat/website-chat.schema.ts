import { z } from 'zod';
import {
  WEBSITE_CHAT_CONSENT_VERSION,
  WEBSITE_CHAT_NAME_MAX,
  WEBSITE_CHAT_PHONE_MAX,
  WEBSITE_CHAT_TEXT_MAX,
  WEBSITE_CHAT_TRANSCRIPT_LINE_MAX,
  WEBSITE_CHAT_TRANSCRIPT_LINES,
} from '../../config/website-chat';

/** Plain text as typed, without characters that are invisible or turn the text around. */
export function cleanText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[^\P{Cc}\n]|[\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/\n(?:[^\S\n]*\n){2,}/g, '\n\n')
    .trim();
}

const oneLine = (text: string) => cleanText(text).replace(/\s+/g, ' ');

/** An empty optional field of a form counts as not given. */
const emptyIsMissing = (value: unknown) =>
  value === null || (typeof value === 'string' && !value.trim()) ? undefined : value;

const messageId = z.string().regex(/^[\w-]{8,64}$/, 'The message id is not valid');

const text = z
  .string()
  .max(WEBSITE_CHAT_TEXT_MAX, `Up to ${WEBSITE_CHAT_TEXT_MAX} characters per message`)
  .transform(cleanText)
  .refine((value) => value.length > 0, 'Write a message');

const contact = {
  name: z.preprocess(
    emptyIsMissing,
    z
      .string()
      .transform(oneLine)
      .refine((value) => value.length <= WEBSITE_CHAT_NAME_MAX, 'The name is too long')
      // Only invisible characters: not a name either.
      .transform((value) => value || undefined)
      .optional()
  ),
  phone: z.preprocess(
    emptyIsMissing,
    z
      .string()
      .trim()
      .max(WEBSITE_CHAT_PHONE_MAX, 'Check the phone number')
      .regex(/^\+?[0-9 ()-]{7,20}$/, 'Check the phone number')
      .optional()
  ),
};

const transcriptLine = z.object({
  from: z.enum(['visitor', 'bot']),
  text: z.string().transform((value) => oneLine(value).slice(0, WEBSITE_CHAT_TRANSCRIPT_LINE_MAX)),
});

export const startConversationSchema = z.object({
  consent: z.literal(true, 'The visitor has to agree first'),
  consentVersion: z
    .string()
    .regex(/^[\w.-]{1,16}$/, 'The consent version is not valid')
    .default(WEBSITE_CHAT_CONSENT_VERSION),
  message: z.object({ id: messageId, text }),
  transcript: z
    .array(transcriptLine)
    .default([])
    .transform((lines) => lines.filter((line) => line.text).slice(-WEBSITE_CHAT_TRANSCRIPT_LINES)),
  // Only shown to the team, so a wrong one is dropped and never stops the chat.
  page: z
    .string()
    .max(190)
    .regex(/^\/[\w/-]*$/)
    .optional()
    .catch(undefined),
  lang: z
    .string()
    .regex(/^[a-z]{2}(-[A-Za-z]{2,4})?$/)
    .optional()
    .catch(undefined),
  ...contact,
});

export const sendMessageSchema = z.object({ id: messageId, text, ...contact });

export const pollSchema = z.object({
  after: z.iso.datetime('"after" is not a valid time').optional(),
});

/** Only shown to the team, never opened by the server. */
const siteUrl = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (
      url?.protocol !== 'https:' ||
      !url.hostname.includes('.') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      ctx.addIssue({ code: 'custom', message: 'Enter the address as https://www.example.com' });
      return z.NEVER;
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  })
  // After the change above, which writes other letters than a to z as longer codes.
  .refine((value) => value.length <= 255, 'The address is too long');

const channelName = z.string().trim().min(1, 'Enter a name').max(80, 'The name is too long');

export const saveWebsiteChannelSchema = z.object({ name: channelName, siteUrl });

export const updateWebsiteChannelSchema = z.object({
  name: channelName.optional(),
  siteUrl: siteUrl.optional(),
  active: z.boolean().optional(),
});

export type StartConversationBody = z.output<typeof startConversationSchema>;
export type SendMessageBody = z.output<typeof sendMessageSchema>;
export type SaveWebsiteChannelBody = z.output<typeof saveWebsiteChannelSchema>;
export type UpdateWebsiteChannelBody = z.output<typeof updateWebsiteChannelSchema>;
