import 'server-only';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import type { PortalDocument, PortalDocumentState } from '../../types/client-document';
import { assertOwnYes, type PortalSession } from '../approvals/approval.service';
import { assertClientSession } from '../approvals/client-session';
import { notificationService } from '../notifications/notification.service';
import type { DecideDocumentBody } from './document.schema';

type Tenant = Pick<PortalSession, 'organizationId' | 'customerId'>;

const MAX_DOCUMENTS = 100;

const STATES = {
  WITH_CLIENT: 'needs_you',
  APPROVED: 'approved',
  CHANGE_ASKED: 'changes_asked',
} as const satisfies Record<string, PortalDocumentState>;

/** Only what was sent: a document, or a version, that waits inside the agency does not exist here. */
const sentSelect = {
  id: true,
  title: true,
  kind: true,
  status: true,
  sentVersionId: true,
  versions: {
    where: { sentAt: { not: null } },
    orderBy: { number: 'desc' },
    select: {
      id: true,
      fileName: true,
      size: true,
      sentAt: true,
      decision: true,
      decidedAt: true,
      note: true,
    },
  },
} satisfies Prisma.SocialClientDocumentSelect;

type SentRow = Prisma.SocialClientDocumentGetPayload<{ select: typeof sentSelect }>;

function sentWhere({ organizationId, customerId }: Tenant) {
  return {
    organizationId,
    customerId,
    deletedAt: null,
    sentVersionId: { not: null },
  } satisfies Prisma.SocialClientDocumentWhereInput;
}

function toPortalDocument(row: SentRow): PortalDocument[] {
  const at = row.versions.findIndex((version) => version.id === row.sentVersionId);
  const version = row.versions[at];
  if (!version?.sentAt || row.status === 'DRAFT') return [];
  const earlier = row.versions[at + 1];
  return [
    {
      id: row.id,
      title: row.title,
      kind: row.kind,
      state: STATES[row.status],
      version: {
        id: version.id,
        fileName: version.fileName,
        size: version.size,
        sentAt: version.sentAt.toISOString(),
      },
      ...(version.note ? { note: version.note } : {}),
      ...(version.decidedAt ? { decidedAt: version.decidedAt.toISOString() } : {}),
      ...(earlier?.decision === 'CHANGE_ASKED' && earlier.note && earlier.decidedAt
        ? { asked: { text: earlier.note, at: earlier.decidedAt.toISOString() } }
        : {}),
    },
  ];
}

/** Whose answer it was, in words for the team. */
async function answeredBy(session: PortalSession): Promise<string> {
  if (session.agencyPreview) return 'The agency, viewing as the client';
  const approver = await prisma.clientApprover.findFirst({
    where: {
      id: session.approverId,
      organizationId: session.organizationId,
      customerId: session.customerId,
    },
    select: { name: true, email: true },
  });
  return (approver?.name?.trim() || approver?.email || 'The client').slice(0, 191);
}

/** The client's side of documents. Client and organization always come from the portal session. */
export const portalDocumentService = {
  /** What needs the client first, then the newest. */
  async list(tenant: Tenant): Promise<PortalDocument[]> {
    const rows = await prisma.socialClientDocument.findMany({
      where: sentWhere(tenant),
      orderBy: { updatedAt: 'desc' },
      take: MAX_DOCUMENTS,
      select: sentSelect,
    });
    const documents = rows
      .flatMap(toPortalDocument)
      .sort((a, b) => b.version.sentAt.localeCompare(a.version.sentAt));
    const waits = (document: PortalDocument) => document.state === 'needs_you';
    return [...documents.filter(waits), ...documents.filter((document) => !waits(document))];
  },

  async get(tenant: Tenant, id: string): Promise<PortalDocument> {
    const row = await prisma.socialClientDocument.findFirst({
      where: { ...sentWhere(tenant), id },
      select: sentSelect,
    });
    const document = row ? toPortalDocument(row)[0] : undefined;
    if (!document) throw new HttpError(404, 'Document not found');
    return document;
  },

  /** The client's yes or their change, on the version they had in front of them. */
  async decide(
    session: PortalSession,
    id: string,
    body: DecideDocumentBody
  ): Promise<PortalDocument> {
    // "Login as client" is for looking: while the client approves, the answer has to be their own.
    await assertOwnYes(session);
    if (body.action === 'change') assertClientSession(session, 'Only they can ask for a change.');
    const { title, version } = await this.get(session, id);
    if (version.id !== body.versionId) {
      throw new HttpError(412, 'There is a new version of this document, please look again');
    }
    const decision = body.action === 'approve' ? 'APPROVED' : 'CHANGE_ASKED';
    const note = body.action === 'change' ? body.note : null;
    const decidedByName = await answeredBy(session);

    await prisma.$transaction(async (tx) => {
      // Only this version, and only while it waits: a second click, or a version that was sent a
      // moment ago, changes nothing.
      const decided = await tx.socialClientDocument.updateMany({
        where: {
          id,
          organizationId: session.organizationId,
          customerId: session.customerId,
          deletedAt: null,
          status: 'WITH_CLIENT',
          sentVersionId: body.versionId,
        },
        data: { status: decision },
      });
      if (decided.count === 0) throw new HttpError(409, 'This document was already answered');
      await tx.socialClientDocumentVersion.updateMany({
        where: { id: body.versionId, documentId: id },
        data: {
          decision,
          note,
          decidedAt: new Date(),
          decidedByApproverId: session.approverId,
          decidedByName,
        },
      });
    });

    await logAudit({
      action: decision === 'APPROVED' ? 'document.client_approve' : 'document.client_change',
      organizationId: session.organizationId,
      targetType: 'client_document',
      targetId: id,
      metadata: {
        customerId: session.customerId,
        approverId: session.approverId,
        versionId: body.versionId,
        title,
        ...(session.agencyPreview ? { agencyPreview: true } : {}),
        ...(note ? { note } : {}),
      },
    });
    void tellTeam(session, { title, approved: decision === 'APPROVED', note }).catch((error) =>
      console.error('[documents] client_decided notify failed', error)
    );
    return this.get(session, id);
  },

  /** Only versions that were sent, so an id from anywhere else opens nothing. */
  async file(tenant: Tenant, id: string, versionId: string) {
    const version = await prisma.socialClientDocumentVersion.findFirst({
      where: { id: versionId, sentAt: { not: null }, document: { ...sentWhere(tenant), id } },
      select: { fileKey: true, fileName: true },
    });
    if (!version) throw new HttpError(404, 'Document not found');
    return version;
  },
};

async function tellTeam(
  session: PortalSession,
  answer: { title: string; approved: boolean; note: string | null }
): Promise<void> {
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: session.customerId, organizationId: session.organizationId },
    select: { name: true },
  });
  await notificationService.clientDecidedDocument(session.organizationId, {
    customerId: session.customerId,
    customerName: customer?.name ?? 'A client',
    ...answer,
  });
}
