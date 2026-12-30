import { z } from 'zod';
import {
  ASSIGN_CHANNELS,
  ASSIGN_COUNTRIES_MAX,
  ASSIGN_RULE_NAME_MAX,
  ASSIGN_RULES_MAX,
  ASSIGN_TEAM_MAX,
  ASSIGN_WORD_LENGTH_MAX,
  ASSIGN_WORDS_MAX,
} from '../../config/chat-assign';
import { COUNTRY_CODES } from '../../config/dial-codes';

const once = <T>(items: T[]) => [...new Set(items)];
const memberIds = z.array(z.string().uuid()).max(ASSIGN_TEAM_MAX).transform(once);

export const saveChatAssignSettingsSchema = z.object({
  autoAssign: z.boolean(),
  ownOnly: z.boolean(),
  membersSeeUnassigned: z.boolean(),
  assignCrmChats: z.boolean(),
  fallbackMemberIds: memberIds,
});
export type SaveChatAssignSettingsBody = z.infer<typeof saveChatAssignSettingsSchema>;

export const saveChatAssignRuleSchema = z.object({
  name: z.string().trim().min(1, 'Name the rule').max(ASSIGN_RULE_NAME_MAX),
  active: z.boolean(),
  channels: z.array(z.enum(ASSIGN_CHANNELS)).transform(once),
  countries: z
    .array(z.string().refine((code) => COUNTRY_CODES.includes(code), 'Unknown country'))
    .max(ASSIGN_COUNTRIES_MAX)
    .transform(once),
  productWords: z
    .array(z.string().trim().min(1).max(ASSIGN_WORD_LENGTH_MAX))
    .max(ASSIGN_WORDS_MAX)
    .transform(once),
  memberIds: memberIds.refine((ids) => ids.length > 0, 'Pick at least one person'),
});
export type SaveChatAssignRuleBody = z.infer<typeof saveChatAssignRuleSchema>;

export const orderChatAssignRulesSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(ASSIGN_RULES_MAX),
});
