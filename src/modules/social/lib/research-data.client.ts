import { apiFetch } from '@/shared/lib/fetcher';
import { uploadFile, type UploadOptions } from '@/shared/lib/upload';
import { RESEARCH_API_ROUTE } from '../config/research';

/** The client is named in the address, so it is the one on screen in every open tab. */
function url(clientId: string, path: string, params: Record<string, string> = {}): string {
  return `${RESEARCH_API_ROUTE}${path}?${new URLSearchParams({ client: clientId, ...params })}`;
}

function send<T>(address: string, method: 'POST' | 'PATCH', body: unknown): Promise<T> {
  return apiFetch<T>(address, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const sourcePath = (id: string) => `/data/${encodeURIComponent(id)}`;

export const researchDataUrl = (clientId: string) => url(clientId, '/data');
export const sourceUrl = (clientId: string, id: string) => url(clientId, sourcePath(id));
export const competitorsUrl = (clientId: string) => url(clientId, '/competitors');

export function addNote(clientId: string, note: { title: string; text: string }): Promise<void> {
  return send(researchDataUrl(clientId), 'POST', { kind: 'note', ...note });
}

export function addLink(clientId: string, link: string): Promise<void> {
  return send(researchDataUrl(clientId), 'POST', { kind: 'link', url: link });
}

export function addFile(clientId: string, file: File, options?: UploadOptions): Promise<void> {
  const headers = { 'x-file-name': encodeURIComponent(file.name) };
  return uploadFile(url(clientId, '/data/file'), file, headers, options);
}

/** `was` is what the change was made to; the server refuses it when that is no longer there. */
export function editSource(
  clientId: string,
  id: string,
  change: { title?: string; text?: string; was: { title: string; text: string } }
): Promise<void> {
  return send(sourceUrl(clientId, id), 'PATCH', change);
}

export function readSourceAgain(clientId: string, id: string): Promise<void> {
  return send(url(clientId, `${sourcePath(id)}/read`), 'POST', {});
}

export function removeSource(clientId: string, id: string): Promise<void> {
  return apiFetch(sourceUrl(clientId, id), { method: 'DELETE' });
}

export function addCompetitorTo(clientId: string, value: string): Promise<{ note: string | null }> {
  return send(competitorsUrl(clientId), 'POST', { value });
}

export function removeCompetitorFrom(
  clientId: string,
  kind: 'account' | 'site',
  id: string
): Promise<void> {
  return apiFetch(url(clientId, `/competitors/${encodeURIComponent(id)}`, { kind }), {
    method: 'DELETE',
  });
}
