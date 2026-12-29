import type { ClientDocumentKind, ClientDocumentStatus } from '../types/client-document';
import { CHAT_FILE_MAX_SIZE } from './client-chat';

export const DOCUMENT_KINDS = [
  'CONTENT_PLAN',
  'BROCHURE',
  'CAROUSEL_DRAFT',
  'OTHER',
] as const satisfies readonly ClientDocumentKind[];

export const DOCUMENT_KIND_LABELS: Record<ClientDocumentKind, string> = {
  CONTENT_PLAN: 'Content plan',
  BROCHURE: 'Brochure',
  CAROUSEL_DRAFT: 'Carousel draft',
  OTHER: 'Other',
};

/** Same limit as a PDF in the client chat. */
export const DOCUMENT_MAX_SIZE = CHAT_FILE_MAX_SIZE;
export const DOCUMENT_TITLE_MAX_LENGTH = 150;
/** PDFs in one go. Each becomes a document of its own. */
export const DOCUMENTS_AT_ONCE = 10;
export const DOCUMENT_NOTE_MAX_LENGTH = 2000;

/** The words the team reads. */
export const DOCUMENT_STATUS_LABELS: Record<ClientDocumentStatus, string> = {
  DRAFT: 'Not sent',
  WITH_CLIENT: 'With the client',
  APPROVED: 'Approved',
  CHANGE_ASKED: 'Change asked',
};
