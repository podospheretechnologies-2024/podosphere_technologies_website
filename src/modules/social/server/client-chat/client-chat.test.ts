import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
    APP_URL: 'http://localhost:4000',
  }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('./client-chat-alert.service', () => ({
  clientChatAlertService: {
    alertAgency: vi.fn().mockResolvedValue(undefined),
    emailClient: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../storage/storage.factory', () => ({
  getStorage: () => ({
    // No `save`: a chat file must never go to the public folder.
    savePrivate: async (_body: unknown, options: { extension: string }) => ({
      key: `2026/12/file.${options.extension}`,
    }),
    readPrivate: async (key: string) => Buffer.from(`content of ${key}`),
  }),
}));

type Row = Record<string, unknown>;

// A small in-memory database, so the tests see which rows really come back.
const { store, prisma } = vi.hoisted(() => {
  const time = (value: unknown) => (value instanceof Date ? value.getTime() : value);
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (want === undefined) return true;
      if (key === 'OR') return (want as Row[]).some((entry) => matches(row, entry));
      if (want === null || typeof want !== 'object' || want instanceof Date) {
        return time(row[key] ?? null) === time(want);
      }
      return Object.entries(want as Row).every(([op, value]) => {
        const left = time(row[key]) as number | string;
        const right = time(value) as number | string;
        if (op === 'in') return (value as unknown[]).includes(row[key]);
        if (op === 'gt') return left > right;
        if (op === 'lt') return left < right;
        throw new Error(`unknown filter ${op}`);
      });
    });
  const compare = (a: unknown, b: unknown) => (a! < b! ? -1 : a! > b! ? 1 : 0);
  const sorted = (rows: Row[], orderBy: unknown) => {
    const keys = ([] as Row[]).concat((orderBy as Row | Row[]) ?? []);
    return [...rows].sort((a, b) => {
      for (const entry of keys) {
        const [key, direction] = Object.entries(entry)[0]!;
        const result = compare(time(a[key]), time(b[key]));
        if (result) return direction === 'desc' ? -result : result;
      }
      return 0;
    });
  };
  const store: Record<string, Row[]> = {};
  let nextId = 0;
  const model = (name: string) => {
    const find = ({ where = {}, orderBy, take }: Row = {}) =>
      sorted(
        (store[name] ?? []).filter((row) => matches(row, where as Row)),
        orderBy
      ).slice(0, (take as number) ?? undefined);
    return {
      findMany: async (args: Row) => find(args),
      findFirst: async (args: Row) => find(args)[0] ?? null,
      count: async (args: Row) => find(args).length,
      create: async ({ data }: { data: Row }) => {
        const row = {
          id: `new-${++nextId}`,
          createdAt: new Date(Date.UTC(2026, 11, 27) + nextId),
          ...data,
        };
        (store[name] ??= []).push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = find({ where });
        rows.forEach((row) => Object.assign(row, data));
        return { count: rows.length };
      },
      groupBy: async ({ where }: { where: Row }) => {
        const groups = new Map<unknown, Row[]>();
        for (const row of find({ where })) {
          groups.set(row.customerId, [...(groups.get(row.customerId) ?? []), row]);
        }
        return [...groups].map(([customerId, rows]) => ({
          customerId,
          _count: { _all: rows.length },
          _max: {
            createdAt: rows
              .map((row) => row.createdAt)
              .sort(compare)
              .at(-1),
          },
        }));
      },
    };
  };
  const names = [
    'socialClientMessage',
    'socialClientMessageRead',
    'socialCustomer',
    'socialClientMember',
    'clientApprover',
    'socialPost',
    'socialPortalRequest',
    'socialTeamChat',
    'user',
  ];
  return { store, prisma: Object.fromEntries(names.map((name) => [name, model(name)])) };
});
vi.mock('@/shared/lib/prisma', () => ({ prisma }));

import { getCurrentUser } from '@/modules/auth/server/session';
import { GET, POST } from '@/app/api/social/client-chat/[clientId]/route';
import { GET as PORTAL_FILE } from '@/app/api/portal/chat/files/[messageId]/[index]/route';
import { GET as AGENCY_FILE } from '@/app/api/social/client-chat/[clientId]/files/[messageId]/[index]/route';
import { POST as MARK_READ } from '@/app/api/social/client-chat/[clientId]/read/route';
import { GET as LIST } from '@/app/api/social/client-chat/route';
import type { NextRequest } from 'next/server';
import { chatFileService } from './chat-file.service';
import { clientChatAlertService } from './client-chat-alert.service';
import { sendChatSchema } from './client-chat.schema';
import { clientChatService } from './client-chat.service';

const ORG = 'org-a';
const on = { tabs: { chat: 'act' } };
const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 10, minute));

const portal = (letter: string, organizationId = ORG) => ({
  approverId: `apr-${letter}`,
  organizationId,
  customerId: `client-${letter}`,
  mustChangePassword: false,
});
const tenant = (letter: string, organizationId = ORG) => ({
  organizationId,
  customerId: `client-${letter}`,
});
const user = { id: 'user-1', name: 'Priya' };
const body = (input: object) => sendChatSchema.parse(input);

function message(id: string, letter: string, senderType: string, minute: number, extra: Row = {}) {
  return {
    id,
    organizationId: letter === 'x' ? 'org-x' : ORG,
    customerId: `client-${letter}`,
    senderType,
    senderName: senderType === 'CLIENT' ? `Client ${letter}` : 'Priya',
    body: `text ${id}`,
    media: [],
    postGroup: null,
    requestId: null,
    createdAt: at(minute),
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(store)) delete store[key];
  store.socialCustomer = [
    { id: 'client-a', organizationId: ORG, name: 'Aroma', portalTabs: on, deletedAt: null },
    { id: 'client-b', organizationId: ORG, name: 'Bloom', portalTabs: on, deletedAt: null },
    { id: 'client-c', organizationId: ORG, name: 'Cedar', portalTabs: null, deletedAt: null },
    { id: 'client-x', organizationId: 'org-x', name: 'Other', portalTabs: on, deletedAt: null },
  ];
  store.clientApprover = ['a', 'b', 'x'].map((letter) => ({
    id: `apr-${letter}`,
    organizationId: letter === 'x' ? 'org-x' : ORG,
    customerId: `client-${letter}`,
    name: `Owner ${letter}`,
    email: `${letter}@client.test`,
    disabledAt: null,
  }));
  store.socialClientMessage = [
    message('a1', 'a', 'AGENCY', 1),
    message('a2', 'a', 'CLIENT', 2),
    message('b1', 'b', 'AGENCY', 3),
    message('b2', 'b', 'CLIENT', 4),
    message('x1', 'x', 'CLIENT', 5),
  ];
  store.socialPost = [
    {
      id: 'p1',
      group: 'group-b',
      organizationId: ORG,
      customerId: 'client-b',
      content: 'Secret offer',
      parentPostId: null,
      deletedAt: null,
    },
  ];
  store.socialPortalRequest = [
    { id: 'req-b', organizationId: ORG, customerId: 'client-b', title: 'Secret request' },
  ];
});

describe('portal chat', () => {
  it('reads only the chat of its own client', async () => {
    const page = await clientChatService.listForPortal(portal('a'));
    expect(page.chatId).toBe('client-a');
    expect(page.messages.map((entry) => entry.id)).toEqual(['a1', 'a2']);
    expect(page.hasMore).toBe(false);
  });

  it('refuses the message id of another client for paging and reading', async () => {
    await expect(clientChatService.listForPortal(portal('a'), 'b1')).rejects.toMatchObject({
      status: 404,
    });
    await expect(clientChatService.markReadForPortal(portal('a'), 'b1')).rejects.toMatchObject({
      status: 404,
    });
    expect(store.socialClientMessageRead).toBeUndefined();
  });

  it('writes with the client, organization and name of the session only', async () => {
    await clientChatService.sendFromPortal(
      portal('a'),
      body({
        text: ' Hello ',
        customerId: 'client-b',
        organizationId: 'org-x',
        senderType: 'AGENCY',
      })
    );
    expect(store.socialClientMessage!.at(-1)).toMatchObject({
      organizationId: ORG,
      customerId: 'client-a',
      senderType: 'CLIENT',
      approverId: 'apr-a',
      senderName: 'Owner a',
      body: 'Hello',
    });
    expect(clientChatAlertService.alertAgency).toHaveBeenCalledWith(tenant('a'), 'Aroma');
    expect(clientChatAlertService.emailClient).not.toHaveBeenCalled();
  });

  it('refuses a post or request of another client', async () => {
    await expect(
      clientChatService.sendFromPortal(portal('a'), body({ text: 'Hi', postGroup: 'group-b' }))
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      clientChatService.sendFromPortal(portal('a'), body({ text: 'Hi', requestId: 'req-b' }))
    ).rejects.toMatchObject({ status: 404 });
    expect(store.socialClientMessage).toHaveLength(5);
  });

  it('never shows the text of another client behind a wrong reference', async () => {
    store.socialClientMessage!.push(message('a3', 'a', 'AGENCY', 6, { postGroup: 'group-b' }));
    const page = await clientChatService.listForPortal(portal('a'));
    expect(page.messages.at(-1)?.about).toEqual({ kind: 'post', label: 'Deleted post' });
  });

  it('hides a draft that was not sent to the client, and names it once it is', async () => {
    const draft: Row = {
      ...store.socialPost![0],
      id: 'p2',
      group: 'group-a',
      customerId: 'client-a',
      content: 'Half-written offer',
      state: 'DRAFT',
      approvalStep: 'INTERNAL',
      settings: {},
    };
    store.socialPost!.push(draft);
    store.socialClientMessage!.push(message('a3', 'a', 'AGENCY', 6, { postGroup: 'group-a' }));
    const about = async () =>
      (await clientChatService.listForPortal(portal('a'))).messages.at(-1)?.about;
    const ask = () =>
      clientChatService.sendFromPortal(portal('a'), body({ text: 'Hi', postGroup: 'group-a' }));

    expect(await about()).toEqual({ kind: 'post', label: 'A post we are still working on' });
    await expect(ask()).rejects.toMatchObject({ status: 404 });
    const agency = await clientChatService.getForAgency(tenant('a'));
    expect(agency.messages.at(-1)?.about?.label).toBe('Half-written offer');

    draft.approvalStep = 'CLIENT';
    expect(await about()).toEqual({ kind: 'post', label: 'Half-written offer' });
    await expect(ask()).resolves.toMatchObject({ about: { label: 'Half-written offer' } });

    // They sent it back and the agency is changing it: they can talk about it, not read it.
    draft.approvalStep = null;
    draft.settings = {
      clientNotes: [{ at: '2026-12-26T10:00:00.000Z', text: 'Shorter', kind: 'change' }],
    };
    expect(await about()).toEqual({ kind: 'post', label: 'A post we are still working on' });
    await expect(ask()).resolves.toMatchObject({
      about: { label: 'A post we are still working on' },
    });
  });

  it('counts unread agency messages per login and never moves the marker back', async () => {
    store.socialClientMessage!.push(message('a3', 'a', 'AGENCY', 6));
    expect(await clientChatService.unreadForPortal(portal('a'))).toBe(2);
    await clientChatService.markReadForPortal(portal('a'), 'a3');
    expect(await clientChatService.unreadForPortal(portal('a'))).toBe(0);
    expect(await clientChatService.unreadForPortal(portal('b'))).toBe(1);
    expect(store.socialClientMessageRead).toMatchObject([
      { customerId: 'client-a', readerType: 'CLIENT', readerId: 'apr-a', lastReadAt: at(6) },
    ]);
  });

  it('does not let the agency write or read as the client in the preview', async () => {
    const preview = { ...portal('a'), agencyPreview: true };
    await expect(
      clientChatService.sendFromPortal(preview, body({ text: 'Hi' }))
    ).rejects.toMatchObject({
      status: 403,
      message: 'You are viewing the portal as the client. Write from Chat.',
    });
    await clientChatService.markReadForPortal(preview, 'a1');
    expect(store.socialClientMessageRead).toBeUndefined();
  });

  it('pages back through older messages, also when two have the same time', async () => {
    store.socialClientMessage = Array.from({ length: 53 }, (_, index) =>
      message(`m${String(index).padStart(2, '0')}`, 'a', 'CLIENT', Math.floor(index / 2))
    );
    const newest = await clientChatService.listForPortal(portal('a'));
    expect(newest.messages).toHaveLength(50);
    expect(newest.messages[0]!.id).toBe('m03');
    expect(newest.hasMore).toBe(true);
    const older = await clientChatService.listForPortal(portal('a'), 'm03');
    expect(older.messages.map((entry) => entry.id)).toEqual(['m00', 'm01', 'm02']);
    expect(older.hasMore).toBe(false);
  });
});

describe('agency chat', () => {
  const context = (clientId: string) => ({ params: Promise.resolve({ clientId }) });
  const get = () => ({ nextUrl: new URL('http://test/api') }) as unknown as NextRequest;
  const post = (data: object) => ({ json: async () => data }) as unknown as NextRequest;

  function signIn(role: 'OWNER' | 'MEMBER', permissions: string[] = ['inbox']) {
    vi.mocked(getCurrentUser).mockResolvedValue({
      ...user,
      role,
      organizationId: ORG,
      organization: { id: ORG },
    } as never);
    store.socialClientMember = [{ userId: user.id, customerId: 'client-a', permissions }];
  }

  it('lets a member read and write only clients they are assigned to', async () => {
    signIn('MEMBER');
    expect((await GET(get(), context('client-a'))).status).toBe(200);
    for (const id of ['client-b', 'client-x', 'nope']) {
      expect((await GET(get(), context(id))).status).toBe(404);
      expect((await POST(post({ text: 'Hi' }), context(id))).status).toBe(404);
      expect((await MARK_READ(post({ messageId: 'b1' }), context(id))).status).toBe(404);
    }
    expect(store.socialClientMessage).toHaveLength(5);
  });

  it('needs the inbox permission', async () => {
    signIn('MEMBER', ['view', 'draft']);
    expect((await GET(get(), context('client-a'))).status).toBe(404);
    expect(await (await LIST()).json()).toEqual([]);
  });

  it('keeps an owner out of the clients of another organization', async () => {
    signIn('OWNER');
    expect((await GET(get(), context('client-b'))).status).toBe(200);
    expect((await GET(get(), context('client-x'))).status).toBe(404);
    expect((await POST(post({ text: 'Hi' }), context('client-x'))).status).toBe(404);
    expect((await MARK_READ(post({ messageId: 'x1' }), context('client-x'))).status).toBe(404);
  });

  it('lists the clients in scope with last message and unread count', async () => {
    signIn('MEMBER');
    const member = (await (await LIST()).json()) as { clientId: string }[];
    expect(member.map((row) => row.clientId)).toEqual(['client-a']);

    signIn('OWNER');
    await clientChatService.markReadForAgency(tenant('a'), user.id, 'a2');
    expect(await (await LIST()).json()).toMatchObject([
      { clientId: 'client-b', unread: 1, tab: 'act', last: { from: 'CLIENT', text: 'text b2' } },
      { clientId: 'client-a', unread: 0, last: { text: 'text a2' } },
      { clientId: 'client-c', unread: 0, tab: 'off', last: null },
    ]);
  });

  it('writes as the signed-in user and emails the client, not the agency', async () => {
    await clientChatService.sendFromAgency(
      tenant('b'),
      user,
      body({ text: 'Ready', postGroup: 'group-b' })
    );
    expect(store.socialClientMessage!.at(-1)).toMatchObject({
      customerId: 'client-b',
      senderType: 'AGENCY',
      senderUserId: 'user-1',
      senderName: 'Priya',
      postGroup: 'group-b',
    });
    expect(clientChatAlertService.emailClient).toHaveBeenCalledWith(tenant('b'), 'Bloom');
    expect(clientChatAlertService.alertAgency).not.toHaveBeenCalled();
  });

  it('an automatic line is unread for the client only, and nobody is emailed', async () => {
    signIn('OWNER');
    const unread = async () =>
      ((await (await LIST()).json()) as { unread: number }[]).map((row) => row.unread).sort();
    const before = await unread();
    await clientChatService.postAutomatic(tenant('a'), 'Automatic reminder', '1 post is waiting');
    expect(await unread()).toEqual(before);
    expect(await clientChatService.unreadForPortal(portal('a'))).toBe(2);
    expect(await clientChatService.unreadForPortal(portal('b'))).toBe(1);
    expect((await clientChatService.listForPortal(portal('a'))).messages.at(-1)).toMatchObject({
      from: 'AGENCY',
      senderName: 'Automatic reminder',
      text: '1 post is waiting',
    });
    expect(clientChatAlertService.emailClient).not.toHaveBeenCalled();
    expect(clientChatAlertService.alertAgency).not.toHaveBeenCalled();
  });

  it('does not send while the client cannot see the chat', async () => {
    await expect(
      clientChatService.sendFromAgency(tenant('c'), user, body({ text: 'Hi' }))
    ).rejects.toMatchObject({ status: 409 });
    expect(clientChatAlertService.emailClient).not.toHaveBeenCalled();
  });
});

describe('chat files', () => {
  const stream = (text: string) => new Blob([text]).stream() as ReadableStream<Uint8Array>;
  const pdf = () => ({ fileName: 'plan.pdf', body: stream('%PDF-1.7 a small test file') });

  it('sends an uploaded PDF in the chat of the same client', async () => {
    const { token } = await clientChatService.uploadForPortal(portal('a'), pdf());
    const sent = await clientChatService.sendFromPortal(portal('a'), body({ files: [token] }));
    const file = { name: 'plan.pdf', mimeType: 'application/pdf', size: 26 };
    expect(sent.files).toEqual([{ ...file, url: `/api/portal/chat/files/${sent.id}/0` }]);
    // The team gets its own address for the same file, and nobody gets the place it is stored.
    const page = await clientChatService.getForAgency(tenant('a'));
    expect(page.messages.at(-1)!.files).toEqual([
      { ...file, url: `/api/social/client-chat/client-a/files/${sent.id}/0` },
    ]);
  });

  it('opens a file only from the chat it was sent in', async () => {
    const { token } = await clientChatService.uploadForPortal(portal('a'), pdf());
    const { id } = await clientChatService.sendFromPortal(portal('a'), body({ files: [token] }));

    for (const response of [
      await clientChatService.fileForPortal(portal('a'), id, '0'),
      await clientChatService.fileForAgency(tenant('a'), id, '0'),
    ]) {
      expect(await response.text()).toBe('content of 2026/12/file.pdf');
      expect(response.headers.get('content-type')).toBe('application/pdf');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('content-disposition')).toContain("UTF-8''plan.pdf");
    }

    const refused = [
      clientChatService.fileForPortal(portal('b'), id, '0'),
      clientChatService.fileForAgency(tenant('b'), id, '0'),
      clientChatService.fileForAgency(tenant('a', 'org-x'), id, '0'),
      ...['1', '-1', '00', 'length', ''].map((index) =>
        clientChatService.fileForPortal(portal('a'), id, index)
      ),
    ];
    for (const answer of refused) await expect(answer).rejects.toMatchObject({ status: 404 });
  });

  it('asks for the client on the team route and for the Chat tab on the portal route', async () => {
    const at = (clientId: string) =>
      ({ params: Promise.resolve({ clientId, messageId: 'any', index: '0' }) }) as never;
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await AGENCY_FILE({} as never, at('client-a'))).status).toBe(401);
    expect((await PORTAL_FILE({} as never, at('client-a'))).status).toBe(401);
  });

  it('still shows files sent before they were private, and drops unsafe addresses', async () => {
    const file = { name: 'old.pdf', mimeType: 'application/pdf', size: 1 };
    const old = { ...file, url: '/api/social/media/files/2026/12/old.pdf' };

    store.socialClientMessage![1]!.media = [{ ...file, url: 'javascript:alert(1)' }, old];
    const { messages } = await clientChatService.listForPortal(portal('a'));
    expect(messages.flatMap((message) => message.files)).toEqual([old]);
  });

  it('refuses the file of another client and a made-up token', async () => {
    const { token } = await chatFileService.upload(tenant('b'), pdf());
    for (const bad of [token, 'https://evil.test/file.pdf']) {
      await expect(
        clientChatService.sendFromPortal(portal('a'), body({ files: [bad] }))
      ).rejects.toMatchObject({ status: 400 });
    }
    await expect(chatFileService.resolve(tenant('b', 'org-x'), [token])).rejects.toMatchObject({
      status: 400,
    });
    expect(store.socialClientMessage).toHaveLength(5);
  });

  it('checks the content, not the name', async () => {
    for (const text of ['<html><script>alert(1)</script>', '<svg onload="alert(1)">', '']) {
      await expect(
        chatFileService.upload(tenant('a'), { fileName: 'photo.png', body: stream(text) })
      ).rejects.toMatchObject({ status: 415 });
    }
  });

  it('refuses a file over 10 MB, also when the browser gives no size', async () => {
    const large = `%PDF-${'x'.repeat(10 * 1024 * 1024)}`;
    await expect(
      chatFileService.upload(tenant('a'), { fileName: 'a.pdf', body: stream(large) })
    ).rejects.toMatchObject({ status: 413 });
  });
});

describe('sendChatSchema', () => {
  it('needs text or a file and has limits', () => {
    expect(sendChatSchema.safeParse({ text: '  ' }).success).toBe(false);
    expect(sendChatSchema.safeParse({ text: 'x'.repeat(4001) }).success).toBe(false);
    expect(sendChatSchema.safeParse({ files: Array(10).fill('t') }).success).toBe(true);
    expect(sendChatSchema.safeParse({ files: Array(11).fill('t') }).success).toBe(false);
    expect(sendChatSchema.safeParse({ files: ['t'] }).success).toBe(true);
  });
});
