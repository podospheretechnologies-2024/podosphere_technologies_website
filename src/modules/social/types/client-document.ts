import type { PortalAccessLevel } from '../config/portal-tabs';

export type ClientDocumentKind = 'CONTENT_PLAN' | 'BROCHURE' | 'CAROUSEL_DRAFT' | 'OTHER';

/** Where the newest version that was sent stands. */
export type ClientDocumentStatus = 'DRAFT' | 'WITH_CLIENT' | 'APPROVED' | 'CHANGE_ASKED';

export type ClientDocumentDecision = 'APPROVED' | 'CHANGE_ASKED';

/** One uploaded PDF, for the team. */
export interface DocumentVersionItem {
  id: string;
  number: number;
  fileName: string;
  size: number;
  createdAt: string;
  sentAt: string | null;
  decision: ClientDocumentDecision | null;
  decidedAt: string | null;
  decidedBy: string | null;
  note: string | null;
}

/** A document as the team sees it. */
export interface DocumentItem {
  id: string;
  title: string;
  kind: ClientDocumentKind;
  status: ClientDocumentStatus;
  /** Newest first, never empty. */
  versions: DocumentVersionItem[];
}

export interface DocumentList {
  documents: DocumentItem[];
  /** What the signed-in user may do with them. The API checks it again. */
  rights: { draft: boolean; approve: boolean };
  /** The client's Calendar tab: `off` hides the documents, `view` shows them without buttons. */
  portalLevel: PortalAccessLevel;
}

export type PortalDocumentState = 'needs_you' | 'approved' | 'changes_asked';

/** A document as the client sees it: only the newest version that was sent to them. */
export interface PortalDocument {
  id: string;
  title: string;
  kind: ClientDocumentKind;
  state: PortalDocumentState;
  version: { id: string; fileName: string; size: number; sentAt: string };
  /** What the client wrote with their answer to this version. */
  note?: string;
  decidedAt?: string;
  /** On a new version: what the client asked for on the one before. */
  asked?: { text: string; at: string };
}
