import { apiFetch } from '@/shared/lib/fetcher';
import { WEBSITE_CHAT_NAME_MAX } from '../config/website-chat';
import type {
  SaveWebsiteChannelInput,
  WebsiteChannelItem,
  WebsiteChannelList,
  WebsiteChannelWithKey,
  WebsiteVisitorInfo,
} from '../types/website-chat';
import { formatTime, forClient, INBOX_API_ROUTE, sendJson } from './inbox.client';

export const WEBSITE_CHAT_API_ROUTE = '/api/social/website-chat';
export const WEBSITE_CHANNELS_MAX = 3;
export const WEBSITE_URL_MAX = 255;

const HERE_MS = 30 * 60 * 1000;
/** The visitor's browser throws its key to the chat away after this long. */
const COMES_BACK_MS = 7 * 24 * 60 * 60 * 1000;

export function loadWebsiteChannels(clientId: string): Promise<WebsiteChannelList> {
  return apiFetch(WEBSITE_CHAT_API_ROUTE, { headers: forClient(clientId) });
}

export function createWebsiteChannel(
  clientId: string,
  input: SaveWebsiteChannelInput
): Promise<WebsiteChannelWithKey> {
  return sendJson(WEBSITE_CHAT_API_ROUTE, 'POST', input, forClient(clientId));
}

export function setWebsiteChannelActive(
  { id, clientId }: WebsiteChannelItem,
  active: boolean
): Promise<WebsiteChannelItem> {
  return sendJson(`${WEBSITE_CHAT_API_ROUTE}/${id}`, 'PATCH', { active }, forClient(clientId));
}

export function newWebsiteChannelKey({
  id,
  clientId,
}: WebsiteChannelItem): Promise<WebsiteChannelWithKey> {
  return apiFetch(`${WEBSITE_CHAT_API_ROUTE}/${id}/key`, {
    method: 'POST',
    headers: forClient(clientId),
  });
}

export function removeWebsiteChannel({ id, clientId }: WebsiteChannelItem): Promise<{ ok: true }> {
  return apiFetch(`${WEBSITE_CHAT_API_ROUTE}/${id}`, {
    method: 'DELETE',
    headers: forClient(clientId),
  });
}

export function deleteVisitorChat(threadId: string): Promise<{ ok: true }> {
  return apiFetch(`${INBOX_API_ROUTE}/${threadId}/visitor`, { method: 'DELETE' });
}

/** What is sent: trimmed, and an address typed without "https://" gets it. */
export function cleanWebsiteChannel({
  name,
  siteUrl,
}: SaveWebsiteChannelInput): SaveWebsiteChannelInput {
  const url = siteUrl.trim();
  return { name: name.trim(), siteUrl: !url || url.includes('://') ? url : `https://${url}` };
}

/** Why the form cannot be saved yet, or null. */
export function websiteChannelProblem(input: SaveWebsiteChannelInput): string | null {
  const { name, siteUrl } = cleanWebsiteChannel(input);
  if (!name) return 'Give this website a name.';
  if (name.length > WEBSITE_CHAT_NAME_MAX) return 'The name is too long.';
  if (!siteUrl) return 'Write the address of the website.';
  if (siteUrl.length > WEBSITE_URL_MAX) return 'The website address is too long.';
  if (!URL.canParse(siteUrl) || !new URL(siteUrl).hostname.includes('.')) {
    return 'This is not a website address. It looks like https://example.com.';
  }
  return new URL(siteUrl).protocol === 'https:'
    ? null
    : 'The website address must start with https://.';
}

/** Address without "https://" and the slash at the end, as people say it. */
export function siteName(siteUrl: string): string {
  return siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/** The page the visitor wrote from, with the site's address in front. */
export function visitorPage({ siteUrl, pagePath }: WebsiteVisitorInfo): string {
  const host = siteName(siteUrl).split('/')[0];
  return pagePath && pagePath !== '/' ? `${host}${pagePath}` : host;
}

/** Whether, and how, an answer still reaches the visitor. Null once the chat has ended. */
export function visitorLine(
  { phone, lastSeenAt, endedAt }: WebsiteVisitorInfo,
  now: number
): string | null {
  if (endedAt) return null;
  const away = now - new Date(lastSeenAt).getTime();
  if (away <= HERE_MS) return `They see it on the website. Last seen ${formatTime(lastSeenAt)}.`;
  if (away <= COMES_BACK_MS) {
    return `The visitor has left the page. They see your answer when they come back within 7 days${phone ? `, or call ${phone}` : ''}.`;
  }
  return `The visitor left more than 7 days ago and can no longer open this chat.${phone ? ` You can call ${phone}.` : ''}`;
}
