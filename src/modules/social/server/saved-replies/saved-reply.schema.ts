import 'server-only';
import { z } from 'zod';
import { SAVED_REPLY_BODY_MAX, SAVED_REPLY_TITLE_MAX } from '../../lib/saved-reply-vars';

export const saveSavedReplySchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Title is required')
    .max(SAVED_REPLY_TITLE_MAX, 'Title is too long'),
  body: z
    .string()
    .trim()
    .min(1, 'Reply body is required')
    .max(SAVED_REPLY_BODY_MAX, 'Reply body is too long'),
});

export type SaveSavedReplyBody = z.infer<typeof saveSavedReplySchema>;
