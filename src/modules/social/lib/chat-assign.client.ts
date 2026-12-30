import { apiFetch } from '@/shared/lib/fetcher';
import { ASSIGN_CHANNEL_LABELS } from '../config/chat-assign';
import type {
  ChatAssignMember,
  ChatAssignOverview,
  ChatAssignRuleInput,
  ChatAssignRuleItem,
  ChatAssignSettings,
  ShareOutResult,
} from '../types/chat-assign';
import { countryName } from './countries';
import { forClient, sendJson } from './inbox.client';

export const CHAT_ASSIGN_API_ROUTE = '/api/social/settings/chat-assign';

export function saveChatAssignSettings(
  clientId: string,
  settings: ChatAssignSettings
): Promise<ChatAssignOverview> {
  return sendJson(CHAT_ASSIGN_API_ROUTE, 'PUT', settings, forClient(clientId));
}

export function saveChatAssignRule(
  clientId: string,
  rule: ChatAssignRuleInput,
  id?: string
): Promise<ChatAssignRuleItem> {
  const url = `${CHAT_ASSIGN_API_ROUTE}/rules`;
  return id
    ? sendJson(`${url}/${id}`, 'PUT', rule, forClient(clientId))
    : sendJson(url, 'POST', rule, forClient(clientId));
}

export function deleteChatAssignRule(clientId: string, id: string): Promise<{ ok: true }> {
  return apiFetch(`${CHAT_ASSIGN_API_ROUTE}/rules/${id}`, {
    method: 'DELETE',
    headers: forClient(clientId),
  });
}

export function orderChatAssignRules(clientId: string, ids: string[]): Promise<{ ok: true }> {
  return sendJson(`${CHAT_ASSIGN_API_ROUTE}/rules/order`, 'PUT', { ids }, forClient(clientId));
}

export function shareOutChats(clientId: string): Promise<ShareOutResult> {
  return apiFetch(`${CHAT_ASSIGN_API_ROUTE}/share-out`, {
    method: 'POST',
    headers: forClient(clientId),
  });
}

/** The ids with one rule moved a place up or down. */
export function movedRule(ids: readonly string[], id: string, by: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** One line on what a rule takes, for example `WhatsApp ad · India, Nepal · "sofa"`. */
export function ruleSummary({ channels, countries, productWords }: ChatAssignRuleInput): string {
  const parts = [
    channels.map((channel) => ASSIGN_CHANNEL_LABELS[channel]).join(', '),
    countries.map(countryName).join(', '),
    productWords.map((word) => `“${word}”`).join(' or '),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Every new chat and lead';
}

/** Said next to a name: someone may be left out of one kind. */
export function memberNote({ chats, leads }: ChatAssignMember): string | null {
  if (chats && leads) return null;
  return chats ? 'chats only' : 'leads only';
}
