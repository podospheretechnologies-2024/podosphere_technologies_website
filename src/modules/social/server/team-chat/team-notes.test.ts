import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { cookieJar } = vi.hoisted(() => ({ cookieJar: new Map<string, string>() }));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ SESSION_SECRET: 'test-session-secret-at-least-32-chars!!' }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (cookieJar.has(name) ? { value: cookieJar.get(name) } : undefined),
  })),
  headers: vi.fn(async () => new Headers()),
}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../client-chat/client-chat-alert.service', () => ({
  clientChatAlertService: {
    alertAgency: vi.fn().mockResolvedValue(undefined),
    emailClient: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../portal/portal-guard', () => ({
  requirePortalTab: vi.fn(async () => ({
    approverId: 'apr-a',
    organizationId: 'org-a',
    customerId: 'client-a',
    mustChangePassword: false,
  })),
}));
vi.mock('../storage/storage.factory', () => ({
  // No `save`: a chat file must never go to the public folder.
  getStorage: () => ({
    savePrivate: async () => ({ key: 'k.pdf' }),
    readPrivate: async () => Buffer.from('file content'),
  }),
}));
vi.mock('@/shared/lib/prisma', async () => ({
  prisma: (await import('./team-chat.fake-db')).prisma,
}));

import { GET as PORTAL_GET, POST as PORTAL_POST } from '@/app/api/portal/chat/route';
import { GET as PORTAL_UNREAD } from '@/app/api/portal/chat/unread/route';
import { POST as CLIENT_UPLOAD } from '@/app/api/social/client-chat/[clientId]/files/route';
import { GET as PORTAL_FILE } from '@/app/api/portal/chat/files/[messageId]/[index]/route';
import { GET as CLIENT_FILE } from '@/app/api/social/client-chat/[clientId]/files/[messageId]/[index]/route';
import { GET as NOTE_FILE } from '@/app/api/social/client-chat/[clientId]/notes/files/[messageId]/[index]/route';
import { POST as UPLOAD } from '@/app/api/social/client-chat/[clientId]/notes/files/route';
import { DELETE as REMOVE } from '@/app/api/social/client-chat/[clientId]/notes/messages/[messageId]/route';
import { POST as READ } from '@/app/api/social/client-chat/[clientId]/notes/read/route';
import { POST as NOTE } from '@/app/api/social/client-chat/[clientId]/notes/route';
import { GET, POST as SEND } from '@/app/api/social/client-chat/[clientId]/route';
import { GET as CLIENTS } from '@/app/api/social/client-chat/route';
import { GET as OVERVIEW } from '@/app/api/social/team-chat/route';
import { GET as UNREAD } from '@/app/api/social/team-chat/unread/route';
import { getCurrentUser } from '@/modules/auth/server/session';
import type { ChatMessage } from '../../types/client-chat';
import type { AgencyChatPageWithNotes, TeamChatOverview, TeamMessage } from '../../types/team-chat';
import { clientChatAlertService } from '../client-chat/client-chat-alert.service';
import { resetStore, store, type Row } from './team-chat.fake-db';

const START = Date.UTC(2026, 11, 26, 9);
const minute = (value: number) => new Date(START + value * 60_000);

const person = (id: string, role: string, organizationId = 'org-a', extra: Row = {}): Row => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  role,
  organizationId,
  organization: { id: organizationId },
  deletedAt: null,
  isPlatformAdmin: false,
  ...extra,
});

function signIn(id: string) {
  const user = store.user!.find((row) => row.id === id);
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
}

const json = (data: unknown) => ({ json: async () => data }) as unknown as NextRequest;
const query = (before?: string | null) =>
  ({ nextUrl: new URL(`http://test/${before ? `?before=${before}` : ''}`) }) as never;
const pdf = () =>
  new Request('http://test', {
    method: 'POST',
    headers: { 'x-file-name': 'plan.pdf' },
    body: '%PDF-1.7 a small test file',
  }) as unknown as NextRequest;
const at = (clientId: string) => ({ params: Promise.resolve({ clientId }) });

async function note(clientId: string, text: string, mentions: string[] = []): Promise<TeamMessage> {
  const response = await NOTE(json({ text, mentions }), at(clientId));
  expect(response.status).toBe(201);
  return ((await response.json()) as { message: TeamMessage }).message;
}
async function open(clientId: string, before?: string | null): Promise<AgencyChatPageWithNotes> {
  const response = await GET(query(before), at(clientId));
  expect(response.status).toBe(200);
  return (await response.json()) as AgencyChatPageWithNotes;
}
const overview = async () => (await (await OVERVIEW()).json()) as TeamChatOverview;
const unread = async () => ((await (await UNREAD()).json()) as { total: number }).total;

async function statuses(clientId: string, messageId: string): Promise<number[]> {
  const responses = [
    await GET(query(), at(clientId)),
    await NOTE(json({ text: 'Hi' }), at(clientId)),
    await UPLOAD(pdf(), at(clientId)),
    await READ(json({ messageId }), at(clientId)),
    await REMOVE(query(), { params: Promise.resolve({ clientId, messageId }) }),
  ];
  return responses.map((response) => response.status);
}

const clientMessage = (id: string, createdAt: Date, extra: Row = {}): Row => ({
  id,
  organizationId: 'org-a',
  customerId: 'client-a',
  senderType: 'CLIENT',
  senderName: 'Client',
  body: `text ${id}`,
  media: [],
  postGroup: null,
  requestId: null,
  createdAt,
  ...extra,
});
const noteRow = (id: string, createdAt: Date): Row => ({
  id,
  organizationId: 'org-a',
  chatId: 'notes-a',
  senderUserId: 'bela',
  senderName: 'Bela',
  body: `note ${id}`,
  media: [],
  mentions: [],
  createdAt,
  deletedAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  cookieJar.clear();
  resetStore();
  const on = { tabs: { chat: 'act' } };
  const client = (id: string, organizationId: string, extra: Row = {}): Row => ({
    id,
    name: id,
    organizationId,
    portalTabs: on,
    deletedAt: null,
    ...extra,
  });
  store.socialCustomer = [
    client('client-a', 'org-a'),
    client('client-b', 'org-a'),
    client('client-off', 'org-a', { portalTabs: null }),
    client('client-old', 'org-a', { deletedAt: new Date() }),
    client('client-x', 'org-x'),
  ];
  store.user = [
    person('asha', 'OWNER'),
    person('bela', 'ADMIN'),
    person('chirag', 'MEMBER'),
    person('divya', 'MEMBER'),
    person('esha', 'MEMBER'),
    person('gone', 'ADMIN', 'org-a', { deletedAt: new Date() }),
    person('platform', 'OWNER', 'org-p', { isPlatformAdmin: true }),
    person('xavier', 'OWNER', 'org-x'),
  ];
  const access = (userId: string, customerId: string, permissions: string[]) => ({
    organizationId: 'org-a',
    userId,
    customerId,
    permissions,
  });
  store.socialClientMember = [
    access('chirag', 'client-a', ['view', 'inbox']),
    access('divya', 'client-a', ['view', 'draft']),
    access('divya', 'client-b', ['inbox']),
  ];
  store.clientApprover = [
    {
      id: 'apr-a',
      organizationId: 'org-a',
      customerId: 'client-a',
      name: 'Client',
      email: 'a@client.test',
      disabledAt: null,
    },
  ];
});

describe('who can use team notes', () => {
  it('people with the inbox permission for this client, also while its Chat tab is off', async () => {
    for (const id of ['asha', 'bela', 'chirag']) {
      signIn(id);
      await note('client-a', `From ${id}`);
    }
    signIn('chirag');
    const chat = await open('client-a');
    expect(chat.notes.map((entry) => entry.text)).toEqual([
      'From asha',
      'From bela',
      'From chirag',
    ]);
    expect(chat.notePeople.map((entry) => entry.id)).toEqual(['asha', 'bela']);
    expect(store.socialTeamChat).toHaveLength(1);

    signIn('asha');
    await note('client-off', 'Not live yet');
    expect((await open('client-off')).notes).toHaveLength(1);
  });

  it('nobody else', async () => {
    signIn('asha');
    const { id } = await note('client-a', 'Secret');
    for (const user of ['divya', 'esha', 'xavier', 'platform']) {
      signIn(user);
      expect(await statuses('client-a', id)).toEqual([404, 404, 404, 404, 404]);
    }
    signIn('asha');
    for (const clientId of ['client-x', 'client-old', 'nope']) {
      expect(await statuses(clientId, id)).toEqual([404, 404, 404, 404, 404]);
    }
    // The note of another client.
    expect(
      (await REMOVE(query(), { params: Promise.resolve({ clientId: 'client-b', messageId: id }) }))
        .status
    ).toBe(404);
    expect((await GET(query(id), at('client-b'))).status).toBe(404);
    expect(store.socialTeamMessage).toHaveLength(1);
  });

  it('a platform admin who uses the app as someone else can only look', async () => {
    signIn('asha');
    const { id } = await note('client-a', 'Hello', ['bela']);
    signIn('platform');
    cookieJar.set('podo_impersonate', 'asha');
    expect(await statuses('client-a', id)).toEqual([200, 403, 403, 204, 403]);
    expect((await open('client-a')).notes).toMatchObject([{ canRemove: false }]);
    expect(store.socialTeamChatMember).toBeUndefined();
    expect(store.socialTeamMessage).toHaveLength(1);
  });

  it('makes one chat for two first notes at once', async () => {
    signIn('asha');
    await Promise.all([note('client-a', 'One'), note('client-a', 'Two')]);
    expect(store.socialTeamChat).toHaveLength(1);
    expect((await open('client-a')).notes).toHaveLength(2);
  });
});

describe('mentions in notes', () => {
  it('only of people who may read them', async () => {
    signIn('asha');
    const everyone = ['bela', 'chirag', 'divya', 'esha', 'gone', 'xavier', 'platform', 'nobody'];
    expect((await note('client-a', 'Look', everyone)).mentions).toEqual([
      { id: 'bela', name: 'Bela' },
      { id: 'chirag', name: 'Chirag' },
    ]);
    expect((await note('client-b', 'Look', everyone)).mentions.map((entry) => entry.id)).toEqual([
      'bela',
      'divya',
    ]);
  });

  it('count until read, for clients in scope only', async () => {
    signIn('asha');
    await note('client-a', 'First', ['chirag']);
    const second = await note('client-a', 'Second', ['chirag', 'bela']);
    await note('client-a', 'Nobody named');
    signIn('chirag');
    expect((await overview()).noteMentions).toEqual([{ clientId: 'client-a', count: 2 }]);
    expect(await unread()).toBe(2);

    // Another member lost access in the meantime.
    const access = store.socialClientMember!;
    store.socialClientMember = [];
    expect((await overview()).noteMentions).toEqual([]);
    store.socialClientMember = access;

    expect((await READ(json({ messageId: second.id }), at('client-a'))).status).toBe(204);
    expect(await unread()).toBe(0);
    signIn('bela');
    expect((await overview()).noteMentions).toEqual([{ clientId: 'client-a', count: 1 }]);
    cookieJar.set('podo_client', 'client-b');
    expect((await overview()).noteMentions).toEqual([]);
    expect(await unread()).toBe(0);
  });

  it('leaves the team chat open for a member without the picked client', async () => {
    signIn('esha');
    cookieJar.set('podo_client', 'client-a');
    expect(await overview()).toMatchObject({ me: { id: 'esha' }, chats: [], noteMentions: [] });
    expect(await unread()).toBe(0);
    expect(await (await CLIENTS()).json()).toEqual([]);
  });
});

describe('unread number', () => {
  it('adds unread client messages of the clients in scope', async () => {
    store.socialClientMessage = [
      clientMessage('a1', minute(1)),
      clientMessage('a2', minute(2), { senderType: 'AGENCY' }),
      clientMessage('b1', minute(3), { customerId: 'client-b' }),
      clientMessage('old', minute(3), { customerId: 'client-old' }),
      clientMessage('x1', minute(4), { customerId: 'client-x', organizationId: 'org-x' }),
    ];
    signIn('asha');
    expect(await unread()).toBe(2);
    signIn('chirag');
    expect(await unread()).toBe(1);
    signIn('esha');
    expect(await unread()).toBe(0);
  });
});

describe('notes beside a page of messages', () => {
  function fill(messages: Row[], notes: Row[]) {
    store.socialClientMessage = messages;
    store.socialTeamChat = [
      { id: 'notes-a', organizationId: 'org-a', kind: 'CLIENT', refKey: 'client-a' },
    ];
    store.socialTeamMessage = notes;
    signIn('asha');
  }

  /** Follows `olderFrom` to the end and returns every id once per time it was sent. */
  async function readAll(expectedPages: number) {
    const messages: string[] = [];
    const notes: string[] = [];
    let before: string | null | undefined = null;
    for (let count = 1; ; count++) {
      const chat: AgencyChatPageWithNotes = await open('client-a', before);
      expect(chat.notes.length).toBeLessThanOrEqual(200);
      messages.unshift(...chat.messages.map((entry: ChatMessage) => entry.id));
      notes.unshift(...chat.notes.map((entry) => entry.id));
      if (!chat.hasMore) {
        expect(chat.olderFrom).toBeNull();
        expect(count).toBe(expectedPages);
        return { messages, notes };
      }
      before = chat.olderFrom;
      expect(before).toBeTruthy();
      expect(count).toBeLessThan(20);
    }
  }
  const ids = (rows: Row[]) => rows.map((row) => row.id);
  const pad = (index: number) => String(index).padStart(3, '0');

  it('sends each message and note once, on the page of its time', async () => {
    const messages = Array.from({ length: 70 }, (_, index) =>
      clientMessage(`m${pad(index)}`, minute(10 + index))
    );
    const notes = [
      noteRow('n0-before-all', minute(1)),
      noteRow('n1-same-time', minute(15)),
      noteRow('n2-same-time-as-first', minute(30)),
      noteRow('n3-after-all', minute(200)),
    ];
    fill(messages, notes);
    const newest = await open('client-a');
    expect(newest.messages[0]!.id).toBe('m020');
    expect(newest.notes.map((entry) => entry.id)).toEqual([
      'n2-same-time-as-first',
      'n3-after-all',
    ]);
    expect(newest.olderFrom).toBe('m020');
    expect(await readAll(2)).toEqual({ messages: ids(messages), notes: ids(notes) });
  });

  it('reaches every note when there are more than one page takes', async () => {
    const messages = Array.from({ length: 60 }, (_, index) =>
      clientMessage(`m${pad(index)}`, minute(index * 10))
    );
    const notes = Array.from({ length: 450 }, (_, index) =>
      noteRow(`n${pad(index)}`, minute(Math.floor(index / 3) * 4))
    );
    fill(messages, notes);
    const newest = await open('client-a');
    expect(newest.notes).toHaveLength(200);
    expect(newest.messages.every((entry) => entry.createdAt >= newest.notes[0]!.createdAt)).toBe(
      true
    );
    expect(await readAll(3)).toEqual({ messages: ids(messages), notes: ids(notes) });
  });

  it('reaches every note when the client never wrote, or long ago', async () => {
    const notes = Array.from({ length: 401 }, (_, index) =>
      noteRow(`n${pad(index)}`, minute(100 + index))
    );
    fill([], notes);
    expect(await readAll(3)).toEqual({ messages: [], notes: ids(notes) });
    fill([clientMessage('m1', minute(1))], notes);
    expect(await readAll(3)).toEqual({ messages: ['m1'], notes: ids(notes) });
  });
});

describe('the client', () => {
  it('never gets a note, a note count or a note alert', async () => {
    store.socialClientMessage = [clientMessage('a1', minute(1), { senderType: 'AGENCY' })];
    signIn('asha');
    const { id } = await note('client-a', 'They pay late', ['bela']);
    const response = await PORTAL_GET(query());
    const chat = (await response.json()) as object;
    expect(Object.keys(chat).sort()).toEqual(['chatId', 'hasMore', 'messages']);
    expect(chat).toMatchObject({ messages: [{ id: 'a1' }], hasMore: false });
    expect(JSON.stringify(chat)).not.toContain('They pay late');
    expect((await PORTAL_GET(query(id))).status).toBe(404);
    expect(await (await PORTAL_UNREAD()).json()).toEqual({ unread: 1 });
    expect(clientChatAlertService.emailClient).not.toHaveBeenCalled();
    expect(clientChatAlertService.alertAgency).not.toHaveBeenCalled();
  });

  it('cannot be sent the file of a note, and the other way around', async () => {
    signIn('asha');
    const token = async (response: Response) =>
      ((await response.json()) as { token: string }).token;
    const noteFile = await token(await UPLOAD(pdf(), at('client-a')));
    const clientFile = await token(await CLIENT_UPLOAD(pdf(), at('client-a')));

    const message = (file: string) => json({ files: [file] });
    expect((await SEND(message(noteFile), at('client-a'))).status).toBe(400);
    expect((await PORTAL_POST(message(noteFile))).status).toBe(400);
    expect((await NOTE(message(noteFile), at('client-b'))).status).toBe(400);
    expect((await NOTE(message(clientFile), at('client-a'))).status).toBe(400);
    expect(store.socialClientMessage).toBeUndefined();
    expect(store.socialTeamMessage).toBeUndefined();

    expect((await NOTE(message(noteFile), at('client-a'))).status).toBe(201);
    expect((await SEND(message(clientFile), at('client-a'))).status).toBe(201);
  });

  it('cannot open the file of a note, not even with its message id', async () => {
    signIn('asha');
    const { token } = (await (await UPLOAD(pdf(), at('client-a'))).json()) as { token: string };
    const sent = await NOTE(json({ files: [token] }), at('client-a'));
    const { message } = (await sent.json()) as { message: TeamMessage };
    const url = `/api/social/client-chat/client-a/notes/files/${message.id}/0`;
    expect(message.files).toMatchObject([{ url, name: 'plan.pdf' }]);

    const file = (clientId: string) =>
      ({ params: Promise.resolve({ clientId, messageId: message.id, index: '0' }) }) as never;
    const none = {} as NextRequest;
    expect(await (await NOTE_FILE(none, file('client-a'))).text()).toBe('file content');
    expect((await PORTAL_FILE(none, file('client-a'))).status).toBe(404);
    expect((await CLIENT_FILE(none, file('client-a'))).status).toBe(404);
    expect((await NOTE_FILE(none, file('client-b'))).status).toBe(404);

    // Taken back: the file goes with the message.
    store.socialTeamMessage!.at(-1)!.createdAt = new Date();
    const row = { params: Promise.resolve({ clientId: 'client-a', messageId: message.id }) };
    expect((await REMOVE(query(), row)).status).toBeLessThan(300);
    expect((await NOTE_FILE(none, file('client-a'))).status).toBe(404);
  });
});
