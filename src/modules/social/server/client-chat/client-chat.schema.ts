import 'server-only';
import { z } from 'zod';
import { CHAT_MAX_FILES, CHAT_TEXT_MAX_LENGTH } from '../../config/client-chat';

const id = z.string().trim().min(1).max(191);

export const sendChatSchema = z
  .object({
    text: z
      .string()
      .trim()
      .max(CHAT_TEXT_MAX_LENGTH, `Keep a message under ${CHAT_TEXT_MAX_LENGTH} characters`)
      .default(''),
    /** Tokens from the upload route. */
    files: z
      .array(z.string().min(1).max(4000))
      .max(CHAT_MAX_FILES, `Attach up to ${CHAT_MAX_FILES} files`)
      .default([]),
    postGroup: id.optional(),
    requestId: id.optional(),
  })
  .refine((body) => body.text.length > 0 || body.files.length > 0, 'Write a message or attach a file');

export const readChatSchema = z.object({ messageId: id });

export type SendChatBody = z.infer<typeof sendChatSchema>;
