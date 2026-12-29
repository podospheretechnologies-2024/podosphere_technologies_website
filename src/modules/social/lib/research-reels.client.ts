import { ApiError, apiFetch } from '@/shared/lib/fetcher';
import { uploadFile, type UploadOptions } from '@/shared/lib/upload';
import { RESEARCH_API_ROUTE } from '../config/research';
import { cleanReelLink } from './research-reels';

/** The client is named in the address, so it is the one on screen in every open tab. */
export function reelsUrl(clientId: string, path = ''): string {
  return `${RESEARCH_API_ROUTE}/reels${path}?${new URLSearchParams({ client: clientId })}`;
}

const reelPath = (id: string) => `/${encodeURIComponent(id)}`;
export const reelUrl = (clientId: string, id: string) => reelsUrl(clientId, reelPath(id));
export const reelVideoUrl = (clientId: string, id: string) =>
  reelsUrl(clientId, `${reelPath(id)}/video`);

function send<T>(url: string, body: unknown = {}): Promise<T> {
  return apiFetch<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** `key`: a reel of the list. `link`: one somebody pasted. */
export function addReel(
  clientId: string,
  input: { key: string } | { link: string }
): Promise<{ id: string }> {
  return send(reelsUrl(clientId), input);
}

export function uploadReel(
  clientId: string,
  file: File,
  link: string | null,
  options: UploadOptions
): Promise<{ id: string }> {
  return uploadFile(
    reelsUrl(clientId, '/upload'),
    file,
    {
      'x-file-name': encodeURIComponent(file.name.toWellFormed().slice(0, 200)),
      ...(link ? { 'x-reel-link': encodeURIComponent(link) } : {}),
    },
    options
  );
}

export function removeReel(clientId: string, id: string): Promise<void> {
  return apiFetch(reelUrl(clientId, id), { method: 'DELETE' });
}

export function takeApart(clientId: string, id: string): Promise<void> {
  return send(reelsUrl(clientId, `${reelPath(id)}/breakdown`));
}

export function makeVersion(clientId: string, id: string, wish: string): Promise<void> {
  return send(reelsUrl(clientId, `${reelPath(id)}/version`), { wish: wish.trim() || undefined });
}

/** Takes it out of the work file. */
export function stopVersion(clientId: string, id: string): Promise<void> {
  return apiFetch(reelsUrl(clientId, `${reelPath(id)}/version`), { method: 'DELETE' });
}

export function draftVersion(
  clientId: string,
  id: string,
  input: { version: string; content: string; integrationIds: string[]; date: string }
): Promise<{ group: string }> {
  return send(reelsUrl(clientId, `${reelPath(id)}/draft`), input);
}

/** The reel an error is about: the file somebody chooses next belongs to it. */
export function linkOfError(error: unknown): { link: string; notKnown: boolean } | null {
  const body = error instanceof ApiError ? (error.body as Record<string, unknown> | null) : null;
  const link = typeof body?.link === 'string' ? cleanReelLink(body.link) : null;
  return link ? { link, notKnown: body?.notKnown === true } : null;
}
