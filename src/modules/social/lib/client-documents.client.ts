import { apiFetch } from '@/shared/lib/fetcher';
import { uploadFile, type UploadOptions } from '@/shared/lib/upload';
import { DOCUMENT_MAX_SIZE, DOCUMENT_TITLE_MAX_LENGTH } from '../config/client-documents';
import type { ClientDocumentKind, DocumentItem, PortalDocument } from '../types/client-document';

export const PORTAL_DOCUMENTS_PATH = '/portal/content/documents';
const PORTAL_DOCUMENTS_ROUTE = '/api/portal/documents';

export function documentsRoute(clientId: string): string {
  return `/api/social/clients/${encodeURIComponent(clientId)}/documents`;
}

/** The PDF of one version. The server checks who asks, every time. */
export function documentFileUrl(clientId: string, documentId: string, versionId: string): string {
  return `${documentsRoute(clientId)}/${documentId}/versions/${versionId}/file`;
}

export function portalDocumentFileUrl({ id, version }: PortalDocument): string {
  return `${PORTAL_DOCUMENTS_ROUTE}/${id}/versions/${version.id}/file`;
}

/** "January plan.pdf" becomes "January plan". */
export function titleFromFile(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '').slice(0, DOCUMENT_TITLE_MAX_LENGTH);
}

export function documentsAddedText(count: number): string {
  return count > 1
    ? `${count} documents added. The client does not see them until they are sent.`
    : 'Added. The client does not see it until it is sent.';
}

/** Quick feedback in the browser; the server checks the real file content. */
export function documentFileProblem(file: File): string | null {
  if (file.type !== 'application/pdf') return `${file.name}: only PDF files can be added here.`;
  if (file.size > DOCUMENT_MAX_SIZE) return `${file.name}: the file is larger than 10 MB.`;
  return null;
}

function upload(
  url: string,
  file: File,
  headers: Record<string, string> = {},
  options?: UploadOptions
) {
  return uploadFile<{ document: DocumentItem }>(
    url,
    file,
    { 'X-File-Name': encodeURIComponent(file.name.toWellFormed()), ...headers },
    options
  );
}

function send<T>(url: string, method: 'POST' | 'PATCH', body: object): Promise<T> {
  return apiFetch<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function createDocument(
  clientId: string,
  input: { file: File; title: string; kind: ClientDocumentKind },
  options?: UploadOptions
) {
  return upload(
    documentsRoute(clientId),
    input.file,
    {
      'X-Document-Title': encodeURIComponent(input.title.toWellFormed()),
      'X-Document-Kind': input.kind,
    },
    options
  );
}

export function addDocumentVersion(clientId: string, documentId: string, file: File) {
  return upload(`${documentsRoute(clientId)}/${documentId}/versions`, file);
}

export function updateDocument(
  clientId: string,
  documentId: string,
  body: { title: string; kind: ClientDocumentKind }
) {
  return send(`${documentsRoute(clientId)}/${documentId}`, 'PATCH', body);
}

export function sendDocument(clientId: string, documentId: string, versionId: string) {
  return send(`${documentsRoute(clientId)}/${documentId}/send`, 'POST', { versionId });
}

export function deleteDocument(clientId: string, documentId: string): Promise<void> {
  return apiFetch<void>(`${documentsRoute(clientId)}/${documentId}`, { method: 'DELETE' });
}

/** The client's answer to the version on screen. Without a note it is a yes. */
export async function answerDocument(
  { id, version }: PortalDocument,
  note?: string
): Promise<PortalDocument> {
  const { document } = await send<{ document: PortalDocument }>(
    `${PORTAL_DOCUMENTS_ROUTE}/${id}`,
    'POST',
    note === undefined
      ? { action: 'approve', versionId: version.id }
      : { action: 'change', versionId: version.id, note }
  );
  return document;
}
