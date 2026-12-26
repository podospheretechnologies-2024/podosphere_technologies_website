import 'server-only';
import { z } from 'zod';
import { CHAT_MAX_FILES, CHAT_TEXT_MAX_LENGTH } from '../../config/client-chat';
import {
  TEAM_GROUP_MAX_MEMBERS,
  TEAM_GROUP_NAME_MAX_LENGTH,
  TEAM_MAX_MENTIONS,
} from '../../config/team-chat';

const id = z.string().trim().min(1).max(191);
const ids = z
  .array(id)
  .max(TEAM_GROUP_MAX_MEMBERS, `A group can have up to ${TEAM_GROUP_MAX_MEMBERS} people`);
const name = z
  .string()
  .trim()
  .min(1, 'Give the group a name')
  .max(
    TEAM_GROUP_NAME_MAX_LENGTH,
    `Keep the name under ${TEAM_GROUP_NAME_MAX_LENGTH + 1} characters`
  );

export const createTeamChatSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('DIRECT'), userId: id }),
  z.object({ kind: z.literal('GROUP'), name, userIds: ids.min(1, 'Pick at least one person') }),
]);

export const updateTeamChatSchema = z
  .object({ name: name.optional(), add: ids.default([]), remove: ids.default([]) })
  .refine(
    (body) => body.name !== undefined || body.add.length > 0 || body.remove.length > 0,
    'Nothing to change'
  )
  .refine(
    (body) => !body.add.some((userId) => body.remove.includes(userId)),
    'The same person cannot be added and removed'
  );

export const sendTeamMessageSchema = z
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
    mentions: z
      .array(id)
      .max(TEAM_MAX_MENTIONS, `Mention up to ${TEAM_MAX_MENTIONS} people`)
      .default([]),
  })
  .refine(
    (body) => body.text.length > 0 || body.files.length > 0,
    'Write a message or attach a file'
  );

export type CreateTeamChatBody = z.infer<typeof createTeamChatSchema>;
export type UpdateTeamChatBody = z.infer<typeof updateTeamChatSchema>;
export type SendTeamMessageBody = z.infer<typeof sendTeamMessageSchema>;
