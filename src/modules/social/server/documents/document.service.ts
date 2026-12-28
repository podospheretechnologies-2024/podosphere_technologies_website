import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/shared/lib/prisma';
import type { AccessContext } from '@/shared/server/access';
import { logAudit } from '@/shared/server/audit.service';
import { HttpError } from '@/shared/server/http-error';
import { portalTabLevel } from '../../config/portal-tabs';
import type { DocumentItem, DocumentList } from '../../types/client-document';
import { alertClientDocument, hasActiveLogin } from '../approvals/client-approval';
import type { ChatUpload } from '../client-chat/chat-file.service';
import { portalTabsService } from '../portal/portal-tabs.service';
import { DRAFT_WORK } from '../posts/post-access';
import { getStorage } from '../storage/storage.factory';
import { storeDocumentFile, type StoredDocumentFile } from './document-file';
import type { NewDocument, UpdateDocumentBody } from './document.schema';

const MAX_DOCUMENTS = 200;

const documentSelect = {
  id: true,
  title: true,
  kind: true,
  status: true,
  sentVersionId: true,
  versions: {
    orderBy: { number: 'desc' },
    select: {
      id: true,
      number: true,
      fileName: true,
      size: true,
      createdAt: true,
      sentAt: true,
      decision: true,
      decidedAt: true,
      decidedByName: true,
      note: true,
    },
  },
} satisfies Prisma.SocialClientDocumentSelect;

type DocumentRow = Prisma.SocialClientDocumentGetPayload<{ select: typeof documentSelect }>;

/** One client of the signed-in user's own organization. Every query filters on both. */
function tenantOf(access: AccessContext, customerId: string) {
  return { organizationId: access.organization.id, customerId };
}

function canDraft(access: AccessContext, customerId: string): boolean {
  return [DRAFT_WORK].flat().some((right) => access.can(right, customerId));
}

/** An owner passes every client id through `requireClient`, so the organization is checked here. */
async function findClient(access: AccessContext, customerId: string) {
  const customer = await prisma.socialCustomer.findFirst({
    where: { id: customerId, organizationId: access.organization.id, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!customer) throw new HttpError(404, 'Client not found');
  return customer;
}

async function findDocument(
  access: AccessContext,
  customerId: string,
  id: string
): Promise<DocumentRow> {
  const document = await prisma.socialClientDocument.findFirst({
    where: { id, ...tenantOf(access, customerId), deletedAt: null },
    select: documentSelect,
  });
  if (!document) throw new HttpError(404, 'Document not found');
  return document;
}

function toItem({ id, title, kind, status, versions }: DocumentRow): DocumentItem {
  return {
    id,
    title,
    kind,
    status,
    versions: versions.map(({ decidedByName, ...version }) => ({
      ...version,
      createdAt: version.createdAt.toISOString(),
      sentAt: version.sentAt?.toISOString() ?? null,
      decidedAt: version.decidedAt?.toISOString() ?? null,
      decidedBy: decidedByName,
    })),
  };
}

/** What the client already has in front of them may only be changed by who may send to the client. */
function assertMayChangeSent(access: AccessContext, customerId: string, document: DocumentRow) {
  if (!document.sentVersionId || access.can('approve', customerId)) return;
  throw new HttpError(
    403,
    'This document was already sent to the client. Ask someone with the “Approve” right to change it.'
  );
}

/** Stores the file, then the row; without the row nobody could ever open the file. */
async function withStoredFile<T>(
  upload: ChatUpload,
  save: (file: StoredDocumentFile) => Promise<T>
): Promise<T> {
  const file = await storeDocumentFile(upload);
  try {
    return await save(file);
  } catch (error) {
    await getStorage()
      .removePrivate(file.fileKey)
      .catch((failure) => console.error('[documents] could not clean up a file', failure));
    throw error;
  }
}

function audit(
  action: string,
  customerId: string,
  documentId: string,
  metadata: Record<string, unknown> = {}
) {
  return logAudit({
    action: `document.${action}`,
    targetType: 'client_document',
    targetId: documentId,
    metadata: { customerId, ...metadata },
  });
}

/**
 * The team's side of documents for approval. Routes check the right on the client first
 * (`requireClient`): `draft` uploads and edits, `approve` sends to the client.
 */
export const documentService = {
  async list(access: AccessContext, customerId: string): Promise<DocumentList> {
    const [, documents, flags] = await Promise.all([
      findClient(access, customerId),
      prisma.socialClientDocument.findMany({
        where: { ...tenantOf(access, customerId), deletedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: MAX_DOCUMENTS,
        select: documentSelect,
      }),
      portalTabsService.getClientFlags(access.organization.id, customerId),
    ]);
    return {
      documents: documents.map(toItem),
      rights: {
        draft: canDraft(access, customerId),
        approve: access.can('approve', customerId),
      },
      portalLevel: portalTabLevel('content', flags),
    };
  },

  /** A new document with its first version. Nothing goes to the client. */
  async create(
    access: AccessContext,
    customerId: string,
    { title, kind }: NewDocument,
    upload: ChatUpload
  ): Promise<DocumentItem> {
    await findClient(access, customerId);
    const document = await withStoredFile(upload, (file) =>
      prisma.socialClientDocument.create({
        data: {
          ...tenantOf(access, customerId),
          title,
          kind,
          createdByUserId: access.user.id,
          versions: { create: { number: 1, ...file, uploadedByUserId: access.user.id } },
        },
        select: documentSelect,
      })
    );
    await audit('create', customerId, document.id, { title, kind });
    return toItem(document);
  },

  /** A new version stays inside the agency until somebody sends it. */
  async addVersion(
    access: AccessContext,
    customerId: string,
    id: string,
    upload: ChatUpload
  ): Promise<DocumentItem> {
    const { versions } = await findDocument(access, customerId, id);
    const number = (versions[0]?.number ?? 0) + 1;
    await withStoredFile(upload, async (file) => {
      try {
        await prisma.socialClientDocument.update({
          where: { id, ...tenantOf(access, customerId), deletedAt: null },
          data: {
            versions: { create: { number, ...file, uploadedByUserId: access.user.id } },
          },
        });
      } catch (error) {
        const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
        if (code === 'P2002') {
          throw new HttpError(409, 'Someone else just added a version. Look at it first.');
        }
        if (code === 'P2025') throw new HttpError(404, 'Document not found');
        throw error;
      }
    });
    await audit('new_version', customerId, id, { number });
    return toItem(await findDocument(access, customerId, id));
  },

  async update(
    access: AccessContext,
    customerId: string,
    id: string,
    body: UpdateDocumentBody
  ): Promise<DocumentItem> {
    const before = await findDocument(access, customerId, id);
    assertMayChangeSent(access, customerId, before);
    await prisma.socialClientDocument.updateMany({
      where: { id, ...tenantOf(access, customerId), deletedAt: null },
      data: { title: body.title, kind: body.kind },
    });
    await audit('update', customerId, id, { ...body, titleBefore: before.title });
    return toItem(await findDocument(access, customerId, id));
  },

  /** Hides it from the team and the client. The rows and files stay. */
  async remove(access: AccessContext, customerId: string, id: string): Promise<void> {
    const document = await findDocument(access, customerId, id);
    assertMayChangeSent(access, customerId, document);
    await prisma.socialClientDocument.updateMany({
      where: { id, ...tenantOf(access, customerId), deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await audit('remove', customerId, id, { title: document.title, status: document.status });
  },

  /** Puts the newest version in front of the client and tells them. The only step that does. */
  async sendToClient(
    access: AccessContext,
    customerId: string,
    id: string,
    versionId: string
  ): Promise<DocumentItem> {
    const customer = await findClient(access, customerId);
    const document = await findDocument(access, customerId, id);
    const newest = document.versions[0]!;
    if (newest.id !== versionId) {
      throw new HttpError(412, 'There is a newer version of this document. Look at it first.');
    }
    if (newest.sentAt) throw new HttpError(409, 'The client already has this version.');
    if (!(await hasActiveLogin(access.organization.id, customerId))) {
      throw new HttpError(
        400,
        `${customer.name} has no active portal login, so nobody could open this document. Add one in Clients → Portal access first.`
      );
    }
    const flags = await portalTabsService.getClientFlags(access.organization.id, customerId);
    if (portalTabLevel('content', flags) === 'off') {
      throw new HttpError(
        400,
        `The Calendar is switched off in the portal of ${customer.name}, so they could not see this document. Switch it on in their portal settings first.`
      );
    }

    const now = new Date();
    await prisma.$transaction(async (tx) => {
      // One of two clicks at the same time wins, so the client gets one email.
      const sent = await tx.socialClientDocumentVersion.updateMany({
        where: {
          id: versionId,
          sentAt: null,
          document: { id, ...tenantOf(access, customerId), deletedAt: null },
        },
        data: { sentAt: now, sentByUserId: access.user.id },
      });
      if (sent.count === 0) throw new HttpError(409, 'The client already has this version.');
      await tx.socialClientDocument.updateMany({
        where: { id, ...tenantOf(access, customerId) },
        data: { status: 'WITH_CLIENT', sentVersionId: versionId },
      });
    });
    await audit('send', customerId, id, { number: newest.number, title: document.title });
    alertClientDocument(access.organization.id, customerId, {
      id,
      title: document.title,
      newVersion: document.sentVersionId !== null,
    });
    return toItem(await findDocument(access, customerId, id));
  },

  /** Any version, also one the client never got. */
  async file(access: AccessContext, customerId: string, id: string, versionId: string) {
    const version = await prisma.socialClientDocumentVersion.findFirst({
      where: {
        id: versionId,
        document: { id, ...tenantOf(access, customerId), deletedAt: null },
      },
      select: { fileKey: true, fileName: true },
    });
    if (!version) throw new HttpError(404, 'Document not found');
    return version;
  },
};
