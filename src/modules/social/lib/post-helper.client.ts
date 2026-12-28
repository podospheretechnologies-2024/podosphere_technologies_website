import { apiFetch } from '@/shared/lib/fetcher';
import { POST_HELPER_API_ROUTE } from '../config/post-helper';
import type { PostHelperImport, PostSuggestion } from '../types/post-helper';
import type { PostMedia } from '../types/post';

/** The client is named in the address, so it is the client of the post in every open tab. */
export function postHelperUrl(path: string, clientId: string, params: Record<string, string> = {}) {
  return `${POST_HELPER_API_ROUTE}${path}?${new URLSearchParams({ client: clientId, ...params })}`;
}

function sendJson<T>(url: string, method: 'POST' | 'PATCH', body: unknown): Promise<T> {
  return apiFetch<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function suggestForPost(
  clientId: string,
  input: { group: string | null; content: string; integrationIds: string[]; media: PostMedia[] }
): Promise<PostSuggestion> {
  return sendJson(postHelperUrl('', clientId), 'POST', {
    ...input,
    media: input.media.map(({ id, type, alt }) => ({ id, type, alt })),
  });
}

export function askForPost(clientId: string, group: string): Promise<void> {
  return sendJson(postHelperUrl('/ask', clientId), 'POST', { group });
}

export function uploadAnswers(clientId: string, file: File): Promise<PostHelperImport> {
  return apiFetch(postHelperUrl('/work', clientId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: file,
  });
}

/** Without a client the one in the client switcher counts. */
export function saveAltText(
  clientId: string | null,
  mediaId: string,
  alt: string
): Promise<unknown> {
  const client = clientId ? `?client=${encodeURIComponent(clientId)}` : '';
  return sendJson(`/api/social/media/${mediaId}${client}`, 'PATCH', { alt });
}
