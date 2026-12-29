import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const { env, session, store, prisma } = vi.hoisted(() => {
  const env = {
    SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
    APP_URL: 'http://localhost:4000',
    STORAGE_PROVIDER: 'local',
    UPLOAD_DIRECTORY: '',
  };
  const session = { portalToken: undefined as string | undefined };

  // A small in-memory database, so the tests see which rows really come back.
  const store: Record<string, Row[]> = {};
  const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (want === undefined) return true;
      if (key === 'document') {
        const document = store.socialClientDocument!.find((entry) => entry.id === row.documentId)!;
        return matches(document, want as Row);
      }
      if (want === null || typeof want !== 'object') return plain(row[key]) === want;
      return Object.entries(want).every(([op, operand]) => {
        if (op === 'not') return plain(row[key]) !== operand;
        if (op === 'in') return (operand as unknown[]).includes(row[key]);
        throw new Error(`unknown filter ${op}`);
      });
    });
  let nextId = 0;
  const addVersion = (documentId: unknown, data: Row) => {
    const twice = store.socialClientDocumentVersion!.some(
      (row) => row.documentId === documentId && row.number === data.number
    );
    if (twice) throw new Error('duplicate version number');
    store.socialClientDocumentVersion!.push({
      id: `version-${++nextId}`,
      documentId,
      createdAt: new Date(),
      sentAt: null,
      decision: null,
      decidedAt: null,
      decidedByName: null,
      note: null,
      ...data,
    });
  };
  const withVersions = (row: Row, select?: Row) => {
    const versions = select?.versions as { where?: Row } | undefined;
    if (!versions) return { ...row };
    return {
      ...row,
      versions: store
        .socialClientDocumentVersion!.filter(
          (entry) => entry.documentId === row.id && matches(entry, versions.where)
        )
        .sort((a, b) => Number(b.number) - Number(a.number))
        .map((entry) => ({ ...entry })),
    };
  };
  const model = (name: string) => {
    const find = (args: Row) =>
      (store[name] ?? []).filter((row) => matches(row, args.where as Row));
    return {
      findMany: async (args: Row) => find(args).map((row) => withVersions(row, args.select as Row)),
      findFirst: async (args: Row) => {
        const row = find(args)[0];
        return row ? withVersions(row, args.select as Row) : null;
      },
      findUnique: async (args: Row) => find(args)[0] ?? null,
      count: async (args: Row) => find(args).length,
      updateMany: async (args: Row) => {
        const rows = find(args);
        rows.forEach((row) => Object.assign(row, args.data));
        return { count: rows.length };
      },
      create: async (args: Row) => {
        const { versions, ...data } = args.data as Row & { versions?: { create: Row } };
        const row: Row = {
          id: `${name}-${++nextId}`,
          status: 'DRAFT',
          sentVersionId: null,
          deletedAt: null,
          updatedAt: new Date(),
          ...data,
        };
        (store[name] ??= []).push(row);
        if (versions) addVersion(row.id, versions.create);
        return withVersions(row, args.select as Row);
      },
      update: async (args: Row) => {
        const { versions } = args.data as { versions: { create: Row } };
        addVersion(find(args)[0]!.id, versions.create);
      },
    };
  };
  const prisma: Record<string, unknown> = Object.fromEntries(
    [
      'organization',
      'socialCustomer',
      'socialClientMember',
      'clientApprover',
      'socialClientDocument',
      'socialClientDocumentVersion',
      'socialIntegration',
      'adAccount',
      'socialGoogleAdsAccount',
      'socialShopifyStore',
      'socialWhatsAppConnection',
    ].map((name) => [name, model(name)])
  );
  prisma.$transaction = async (run: (tx: unknown) => Promise<unknown>) => run(prisma);
  return { env, session, store, prisma };
});

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => env }));
vi.mock('@/shared/lib/prisma', () => ({ prisma }));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'approver_session' && session.portalToken
        ? { value: session.portalToken }
        : undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/mailer', () => ({
  sendNotificationEmail: vi.fn().mockResolvedValue({ ok: true }),
}));
vi.mock('../whatsapp/agency-whatsapp.service', () => ({ agencyWhatsAppService: {} }));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: {} }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: { clientDecidedDocument: vi.fn().mockResolvedValue(null) },
}));

import {
  DELETE as remove,
  PATCH as edit,
} from '@/app/api/social/clients/[id]/documents/[documentId]/route';
import { POST as send } from '@/app/api/social/clients/[id]/documents/[documentId]/send/route';
import { GET as teamFile } from '@/app/api/social/clients/[id]/documents/[documentId]/versions/[versionId]/file/route';
import { POST as newVersion } from '@/app/api/social/clients/[id]/documents/[documentId]/versions/route';
import { GET as list, POST as create } from '@/app/api/social/clients/[id]/documents/route';
import { POST as decide } from '@/app/api/portal/documents/[documentId]/route';
import { GET as portalFile } from '@/app/api/portal/documents/[documentId]/versions/[versionId]/file/route';
import { GET as portalList } from '@/app/api/portal/documents/route';
import { GET as publicFile } from '@/app/api/social/media/files/[...key]/route';
import { getCurrentUser } from '@/modules/auth/server/session';
import { sendNotificationEmail } from '@/shared/server/mailer';
import type { DocumentItem, PortalDocument } from '../../types/client-document';
import { approvalService } from '../approvals/approval.service';
import { notificationService } from '../notifications/notification.service';

env.UPLOAD_DIRECTORY = mkdtempSync(path.join(tmpdir(), 'documents-test-'));
afterAll(() => rmSync(env.UPLOAD_DIRECTORY, { recursive: true, force: true }));

const PDF = '%PDF-1.7\nJanuary plan';

function client(id: string, extra: Row = {}): Row {
  return {
    id,
    organizationId: 'org-a',
    name: `Name of ${id}`,
    deletedAt: null,
    portalTabs: { tabs: { content: 'act' } },
    clientApprovalSince: new Date('2026-12-01T00:00:00Z'),
    ...extra,
  };
}
const approver = (id: string, customerId: string, organizationId = 'org-a'): Row => ({
  id,
  organizationId,
  customerId,
  email: `${id}@client.test`,
  name: null,
  passwordHash: 'hash',
  mustChangePassword: false,
  disabledAt: null,
  tokenVersion: 0,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(store)) delete store[key];
  store.socialCustomer = [
    client('client-a'),
    client('client-b'),
    client('client-x', { organizationId: 'org-x' }),
  ];
  store.clientApprover = [
    approver('apr-a', 'client-a'),
    approver('apr-b', 'client-b'),
    approver('apr-x', 'client-x', 'org-x'),
  ];
  store.socialClientDocument = [];
  store.socialClientDocumentVersion = [];
  store.organization = [{ id: 'org-a', timeZone: 'Asia/Kolkata' }];
});

/** Who is signed in to the team app. A member has these rights on one client. */
function signIn(role: 'OWNER' | 'MEMBER', rights: string[] = [], customerId = 'client-a') {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
  store.socialClientMember = [{ userId: 'user-1', customerId, permissions: rights }];
}

async function portalSignIn(
  approverId: string,
  customerId: string,
  { organizationId = 'org-a', agencyPreview = false } = {}
) {
  session.portalToken = await approvalService.createPortalSession(
    { approverId, organizationId, customerId },
    '12h',
    { agencyPreview }
  );
}

const url = 'https://social.example.com/api';
const pdfRequest = (body: string = PDF, title = 'January plan 🎉') =>
  new NextRequest(url, {
    method: 'POST',
    headers: {
      'x-file-name': encodeURIComponent('Plan (जनवरी).pdf'),
      'x-document-title': encodeURIComponent(title),
      'x-document-kind': 'CONTENT_PLAN',
    },
    body,
  });
const json = (body: unknown) =>
  new NextRequest(url, { method: 'POST', body: JSON.stringify(body) });
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });

async function addDocument(customerId = 'client-a'): Promise<DocumentItem> {
  const response = await create(pdfRequest(), params({ id: customerId }));
  expect(response.status).toBe(201);
  return ((await response.json()) as { document: DocumentItem }).document;
}
const sendIt = (document: DocumentItem, versionId = document.versions[0]!.id, id = 'client-a') =>
  send(json({ versionId }), params({ id, documentId: document.id }));
const addVersion = async (document: DocumentItem) =>
  (
    (await (
      await newVersion(
        pdfRequest('%PDF-1.7 second'),
        params({ id: 'client-a', documentId: document.id })
      )
    ).json()) as { document: DocumentItem }
  ).document;
const clientSees = async () =>
  ((await (await portalList()).json()) as { documents: PortalDocument[] }).documents;
const answer = (documentId: string, body: unknown) => decide(json(body), params({ documentId }));

/** Written by a member with every right, sent to client-a. */
async function sentDocument(): Promise<DocumentItem> {
  signIn('MEMBER', ['draft', 'approve']);
  const document = await addDocument();
  expect((await sendIt(document)).status).toBe(200);
  // The email is sent on the side: it must not land in the next test.
  await vi.waitFor(() => expect(sendNotificationEmail).toHaveBeenCalled());
  return document;
}

describe('what a team member may do', () => {
  it('lets the draft right upload and edit, but not send', async () => {
    signIn('MEMBER', ['draft']);
    const document = await addDocument();
    expect(document).toMatchObject({ title: 'January plan 🎉', status: 'DRAFT' });
    const ctx = params({ id: 'client-a', documentId: document.id });
    expect((await edit(json({ title: 'Plan' }), ctx)).status).toBe(200);
    expect((await addVersion(document)).versions.map((version) => version.number)).toEqual([2, 1]);

    expect((await sendIt(document)).status).toBe(404);
    expect(store.socialClientDocument![0]!.status).toBe('DRAFT');
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    await portalSignIn('apr-a', 'client-a');
    expect(await clientSees()).toEqual([]);
  });

  it('keeps the draft right away from what the client already has', async () => {
    const document = await sentDocument();
    signIn('MEMBER', ['draft']);
    const ctx = params({ id: 'client-a', documentId: document.id });
    expect((await edit(json({ title: 'Other' }), ctx)).status).toBe(403);
    expect((await remove(json({}), ctx)).status).toBe(403);
    // A new version is only a draft again.
    expect((await addVersion(document)).status).toBe('WITH_CLIENT');
  });

  it('sends once with the approve right, and only the version on screen', async () => {
    signIn('MEMBER', ['draft', 'approve']);
    const first = await addDocument();
    const second = await addVersion(first);
    expect((await sendIt(second, first.versions[0]!.id)).status).toBe(412);
    expect((await sendIt(second)).status).toBe(200);
    expect((await sendIt(second)).status).toBe(409);
    await vi.waitFor(() => expect(sendNotificationEmail).toHaveBeenCalled());
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(sendNotificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'apr-a@client.test',
        actionUrl: `http://localhost:4000/portal/content/documents/${first.id}`,
      })
    );
  });

  it('approve alone does not upload, view alone changes nothing', async () => {
    signIn('MEMBER', ['approve']);
    expect((await create(pdfRequest(), params({ id: 'client-a' }))).status).toBe(404);
    signIn('MEMBER', ['view']);
    expect((await create(pdfRequest(), params({ id: 'client-a' }))).status).toBe(404);
    expect(await (await list(json({}), params({ id: 'client-a' }))).json()).toEqual({
      documents: [],
      rights: { draft: false, approve: false },
      portalLevel: 'act',
    });
  });

  it('hides everything from a member of another client and from another agency', async () => {
    const document = await sentDocument();
    const versionId = document.versions[0]!.id;
    const calls = (id: string) => [
      list(json({}), params({ id })),
      create(pdfRequest(), params({ id })),
      edit(json({ title: 'Mine' }), params({ id, documentId: document.id })),
      remove(json({}), params({ id, documentId: document.id })),
      newVersion(pdfRequest(), params({ id, documentId: document.id })),
      sendIt(document, versionId, id),
      teamFile(json({}), params({ id, documentId: document.id, versionId })),
    ];
    const statuses = async (id: string) =>
      (await Promise.all(calls(id))).map((response) => response.status);

    signIn('MEMBER', ['draft', 'approve'], 'client-b');
    expect(new Set(await statuses('client-a'))).toEqual(new Set([404]));
    // Through their own client: the document is not there.
    expect(
      (await edit(json({ title: 'Mine' }), params({ id: 'client-b', documentId: document.id })))
        .status
    ).toBe(404);
    expect(
      (await teamFile(json({}), params({ id: 'client-b', documentId: document.id, versionId })))
        .status
    ).toBe(404);
    // An owner has every right, but only in their own agency.
    signIn('OWNER');
    expect(new Set(await statuses('client-x'))).toEqual(new Set([404]));
  });

  it('takes only a real PDF within the limit', async () => {
    signIn('MEMBER', ['draft']);
    const upload = (body: string) => create(pdfRequest(body), params({ id: 'client-a' }));
    expect((await upload('<html>%PDF-</html>')).status).toBe(415);
    expect((await upload('%PDF-' + 'x'.repeat(10 * 1024 * 1024))).status).toBe(413);
    expect((await create(pdfRequest(PDF, ' '), params({ id: 'client-a' }))).status).toBe(400);
    expect(store.socialClientDocument).toEqual([]);
  });

  it('does not send to a client who could never open it', async () => {
    signIn('OWNER');
    const document = await addDocument();
    store.socialCustomer![0]!.portalTabs = { tabs: { content: 'off' } };
    expect((await sendIt(document)).status).toBe(400);
    store.socialCustomer![0]!.portalTabs = { tabs: { content: 'act' } };
    store.clientApprover![0]!.disabledAt = new Date();
    expect((await sendIt(document)).status).toBe(400);
    expect(store.socialClientDocument![0]!.status).toBe('DRAFT');
  });
});

describe('the file itself', () => {
  it('opens only for the team and the client it belongs to, and is never cached', async () => {
    const document = await sentDocument();
    const versionId = document.versions[0]!.id;
    const ctx = params({ id: 'client-a', documentId: document.id, versionId });
    const team = await teamFile(json({}), ctx);
    expect(await team.text()).toBe(PDF);
    expect(Object.fromEntries(team.headers)).toMatchObject({
      'content-type': 'application/pdf',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
      'content-disposition': expect.stringMatching(
        /^inline; filename="document.pdf"; filename\*=UTF-8''Plan%20%28(%[0-9A-F]{2})+%29.pdf$/
      ),
    });

    const open = () => portalFile(json({}), params({ documentId: document.id, versionId }));
    session.portalToken = undefined;
    expect((await open()).status).toBe(401);
    await portalSignIn('apr-a', 'client-a');
    expect(await (await open()).text()).toBe(PDF);
    await portalSignIn('apr-b', 'client-b');
    expect((await open()).status).toBe(404);
    await portalSignIn('apr-x', 'client-x', { organizationId: 'org-x' });
    expect((await open()).status).toBe(404);

    vi.mocked(getCurrentUser).mockResolvedValue(null as never);
    expect((await teamFile(json({}), ctx)).status).toBe(401);
  });

  it('cannot be reached through the public files route', async () => {
    await sentDocument();
    const { fileKey } = store.socialClientDocumentVersion![0]! as { fileKey: string };
    expect(fileKey).toMatch(/^\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);
    for (const key of [
      fileKey,
      `.private/${fileKey}`,
      `./.private/${fileKey}`,
      `2026/../.private/${fileKey}`,
    ]) {
      const response = await publicFile(json({}), params({ key: key.split('/') }));
      expect(response.status).toBe(404);
      const once = await publicFile(json({}), params({ key: [key] }));
      expect(once.status).toBe(404);
    }
  });

  it('tells the client nothing about a version that was not sent', async () => {
    const document = await sentDocument();
    const second = await addVersion(document);
    await portalSignIn('apr-a', 'client-a');
    const seen = await clientSees();
    expect(seen).toMatchObject([{ state: 'needs_you', version: { id: document.versions[0]!.id } }]);
    expect(JSON.stringify(seen)).not.toContain(second.versions[0]!.id);
    const response = await portalFile(
      json({}),
      params({ documentId: document.id, versionId: second.versions[0]!.id })
    );
    expect(response.status).toBe(404);
  });
});

describe('the client answers', () => {
  it('approves the version on screen and tells the team once', async () => {
    const document = await sentDocument();
    const versionId = document.versions[0]!.id;
    await portalSignIn('apr-a', 'client-a');
    expect((await answer(document.id, { action: 'approve' })).status).toBe(400);
    const response = await answer(document.id, { action: 'approve', versionId });
    expect(await response.json()).toMatchObject({ document: { state: 'approved' } });
    expect((await answer(document.id, { action: 'approve', versionId })).status).toBe(409);
    expect(store.socialClientDocumentVersion![0]).toMatchObject({
      decision: 'APPROVED',
      decidedByApproverId: 'apr-a',
      decidedByName: 'apr-a@client.test',
    });
    await vi.waitFor(() =>
      expect(notificationService.clientDecidedDocument).toHaveBeenCalledWith('org-a', {
        customerId: 'client-a',
        customerName: 'Name of client-a',
        title: 'January plan 🎉',
        approved: true,
        note: null,
      })
    );
    expect(notificationService.clientDecidedDocument).toHaveBeenCalledTimes(1);
  });

  it('needs a note for a change, and shows it on the next version', async () => {
    const document = await sentDocument();
    const first = document.versions[0]!.id;
    await portalSignIn('apr-a', 'client-a');
    expect((await answer(document.id, { action: 'change', versionId: first })).status).toBe(400);
    const body = { action: 'change', versionId: first, note: ' New price on page 3 ' };
    expect((await answer(document.id, body)).status).toBe(200);
    expect(await clientSees()).toMatchObject([
      { state: 'changes_asked', note: 'New price on page 3' },
    ]);

    const second = await addVersion(document);
    // Still the version they answered: the new one is not sent.
    expect(await clientSees()).toMatchObject([{ state: 'changes_asked', version: { id: first } }]);
    await sendIt(second);
    const [seen] = await clientSees();
    expect(seen).toMatchObject({
      state: 'needs_you',
      version: { id: second.versions[0]!.id },
      asked: { text: 'New price on page 3' },
    });
    expect(seen).not.toHaveProperty('note');
    // A page that was open since before the new version cannot approve it.
    const old = await answer(document.id, { action: 'approve', versionId: first });
    expect(old.status).toBe(412);
    expect(store.socialClientDocument![0]!.status).toBe('WITH_CLIENT');
  });

  it('refuses another client, a view-only portal and a portal without the tab', async () => {
    const document = await sentDocument();
    const body = { action: 'approve', versionId: document.versions[0]!.id };
    await portalSignIn('apr-b', 'client-b');
    expect((await answer(document.id, body)).status).toBe(404);
    expect(await clientSees()).toEqual([]);

    await portalSignIn('apr-a', 'client-a');
    store.socialCustomer![0]!.portalTabs = { tabs: { content: 'view' } };
    expect(await clientSees()).toHaveLength(1);
    expect((await answer(document.id, body)).status).toBe(403);
    store.socialCustomer![0]!.portalTabs = { tabs: { content: 'off' } };
    expect((await portalList()).status).toBe(403);
    expect(store.socialClientDocument![0]!.status).toBe('WITH_CLIENT');
  });

  it('"Login as client" may look, but not answer while the client approves', async () => {
    const document = await sentDocument();
    const versionId = document.versions[0]!.id;
    await portalSignIn('apr-a', 'client-a', { agencyPreview: true });
    expect(await clientSees()).toHaveLength(1);
    for (const body of [
      { action: 'approve', versionId },
      { action: 'change', versionId, note: 'Other colour' },
    ]) {
      expect((await answer(document.id, body)).status).toBe(403);
    }
    expect(store.socialClientDocument![0]!.status).toBe('WITH_CLIENT');

    store.socialCustomer![0]!.clientApprovalSince = null;
    const change = { action: 'change', versionId, note: 'Other colour' };
    expect((await answer(document.id, change)).status).toBe(403);
    expect((await answer(document.id, { action: 'approve', versionId })).status).toBe(200);
    expect(store.socialClientDocumentVersion![0]!.decidedByName).toBe(
      'The agency, viewing as the client'
    );
  });

  it('loses a deleted document', async () => {
    const document = await sentDocument();
    const versionId = document.versions[0]!.id;
    await remove(json({}), params({ id: 'client-a', documentId: document.id }));
    await portalSignIn('apr-a', 'client-a');
    expect(await clientSees()).toEqual([]);
    expect((await answer(document.id, { action: 'approve', versionId })).status).toBe(404);
    const file = await portalFile(json({}), params({ documentId: document.id, versionId }));
    expect(file.status).toBe(404);
  });
});
