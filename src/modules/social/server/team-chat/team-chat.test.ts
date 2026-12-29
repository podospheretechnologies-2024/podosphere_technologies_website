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
  clientChatAlertService: { alertAgency: vi.fn(), emailClient: vi.fn() },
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

import { getCurrentUser } from '@/modules/auth/server/session';
import * as CHAT from '@/app/api/social/team-chat/[chatId]/route';
import { GET as FILE } from '@/app/api/social/team-chat/[chatId]/files/[messageId]/[index]/route';
import { POST as UPLOAD } from '@/app/api/social/team-chat/[chatId]/files/route';
import { DELETE as REMOVE } from '@/app/api/social/team-chat/[chatId]/messages/[messageId]/route';
import { POST as READ } from '@/app/api/social/team-chat/[chatId]/read/route';
import * as CHATS from '@/app/api/social/team-chat/route';
import { GET as UNREAD } from '@/app/api/social/team-chat/unread/route';
import { logAudit } from '@/shared/server/audit.service';
import type { TeamChatOverview, TeamChatPage, TeamMessage } from '../../types/team-chat';
import { resetStore, store, type Row } from './team-chat.fake-db';

const person = (id: string, role: string, extra: Row = {}): Row => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  role,
  organizationId: 'org-a',
  organization: { id: 'org-a' },
  deletedAt: null,
  isPlatformAdmin: false,
  ...extra,
});

function signIn(id: string) {
  const user = store.user!.find((row) => row.id === id);
  vi.mocked(getCurrentUser).mockResolvedValue(user as never);
}

const json = (data: unknown) => ({ json: async () => data }) as unknown as NextRequest;
const page = (before = '') =>
  ({ nextUrl: new URL(`http://test/${before && `?before=${before}`}`) }) as unknown as NextRequest;
const pdf = () =>
  new Request('http://test', {
    method: 'POST',
    headers: { 'x-file-name': 'plan.pdf' },
    body: '%PDF-1.7 a small test file',
  }) as unknown as NextRequest;
const at = (chatId: string) => ({ params: Promise.resolve({ chatId }) });

async function open(input: object): Promise<string> {
  const response = await CHATS.POST(json(input));
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}
async function say(chatId: string, text: string, mentions: string[] = []): Promise<TeamMessage> {
  const response = await CHAT.POST(json({ text, mentions }), at(chatId));
  expect(response.status).toBe(201);
  return ((await response.json()) as { message: TeamMessage }).message;
}
const read = async (chatId: string, before?: string) =>
  (await (await CHAT.GET(page(before), at(chatId))).json()) as TeamChatPage;
const overview = async () => (await (await CHATS.GET()).json()) as TeamChatOverview;
const unread = async () => ((await (await UNREAD()).json()) as { total: number }).total;
const patch = (chatId: string, data: object) => CHAT.PATCH(json(data), at(chatId));

/** Every route of one chat, as the signed-in person. */
async function statuses(chatId: string, messageId: string): Promise<number[]> {
  const responses = [
    await CHAT.GET(page(), at(chatId)),
    await CHAT.POST(json({ text: 'Hi' }), at(chatId)),
    await patch(chatId, { name: 'Mine now' }),
    await CHAT.DELETE(page(), at(chatId)),
    await READ(json({ messageId }), at(chatId)),
    await UPLOAD(pdf(), at(chatId)),
    await REMOVE(page(), { params: Promise.resolve({ chatId, messageId }) }),
  ];
  return responses.map((response) => response.status);
}
const all = (status: number) => Array<number>(7).fill(status);

beforeEach(() => {
  vi.clearAllMocks();
  cookieJar.clear();
  resetStore();
  store.user = [
    person('asha', 'OWNER'),
    person('bela', 'ADMIN'),
    person('chirag', 'MEMBER'),
    person('divya', 'MEMBER'),
    person('gone', 'MEMBER', { deletedAt: new Date() }),
    person('platform', 'OWNER', {
      isPlatformAdmin: true,
      organizationId: 'org-p',
      organization: { id: 'org-p' },
    }),
    person('xavier', 'OWNER', { organizationId: 'org-x', organization: { id: 'org-x' } }),
  ];
});

describe('direct chats', () => {
  it('opens one chat per pair, from both sides and at the same time', async () => {
    signIn('chirag');
    const ids = await Promise.all([
      open({ kind: 'DIRECT', userId: 'divya' }),
      open({ kind: 'DIRECT', userId: 'divya' }),
    ]);
    signIn('divya');
    ids.push(await open({ kind: 'DIRECT', userId: 'chirag' }));
    expect(new Set(ids).size).toBe(1);
    expect(store.socialTeamChat).toHaveLength(1);
    expect(store.socialTeamChatMember).toHaveLength(2);
  });

  it('refuses yourself, a person of another workspace and a removed person', async () => {
    signIn('asha');
    const start = async (userId: string) =>
      (await CHATS.POST(json({ kind: 'DIRECT', userId }))).status;
    expect(await start('asha')).toBe(400);
    for (const id of ['xavier', 'platform', 'gone', 'nobody']) expect(await start(id)).toBe(404);
    expect(store.socialTeamChat).toBeUndefined();
  });

  it('shows the other name, and only once there is a message', async () => {
    signIn('chirag');
    const id = await open({ kind: 'DIRECT', userId: 'divya' });
    expect((await overview()).chats).toEqual([]);
    await say(id, 'Hello');
    signIn('divya');
    expect((await overview()).chats).toMatchObject([
      { id, kind: 'DIRECT', title: 'Chirag', memberCount: 2, unread: 1, mentioned: false },
    ]);
    expect((await read(id)).chat).toMatchObject({ title: 'Chirag', canManage: false });
  });

  it('keeps the messages of a person who left, but nobody can write to them', async () => {
    signIn('divya');
    const id = await open({ kind: 'DIRECT', userId: 'chirag' });
    await say(id, 'See you');
    store.user!.find((row) => row.id === 'divya')!.deletedAt = new Date();
    signIn('chirag');
    const chat = await read(id);
    expect(chat.messages.map((message) => message.text)).toEqual(['See you']);
    expect(chat.chat.members).toContainEqual(
      expect.objectContaining({ id: 'divya', name: 'Divya', gone: true })
    );
    expect((await CHAT.POST(json({ text: 'Hi' }), at(id))).status).toBe(409);
  });

  it('cannot be renamed, extended or left', async () => {
    signIn('chirag');
    const id = await open({ kind: 'DIRECT', userId: 'divya' });
    expect((await patch(id, { add: ['asha'] })).status).toBe(409);
    expect((await CHAT.DELETE(page(), at(id))).status).toBe(409);
  });
});

describe('who can open a chat', () => {
  let group: string;
  let message: TeamMessage;
  beforeEach(async () => {
    signIn('chirag');
    group = await open({ kind: 'GROUP', name: 'Design', userIds: ['divya'] });
    message = await say(group, 'Secret plan');
  });

  it('nobody but the members, not even the owner or an admin', async () => {
    for (const id of ['asha', 'bela', 'xavier', 'platform']) {
      signIn(id);
      expect(await statuses(group, message.id)).toEqual(all(404));
      expect((await overview()).chats).toEqual([]);
      expect(await unread()).toBe(0);
    }
    expect(store.socialTeamMessage).toHaveLength(1);
  });

  it('refuses a platform admin who uses the app as a member', async () => {
    signIn('platform');
    cookieJar.set('podo_impersonate', 'divya');
    expect(await statuses(group, message.id)).toEqual(all(403));
    expect((await CHATS.POST(json({ kind: 'DIRECT', userId: 'asha' }))).status).toBe(403);
    expect(await overview()).toMatchObject({ me: { id: 'divya' }, people: [], chats: [] });
    expect(await unread()).toBe(0);
  });

  it('nobody who left or was removed, until they are added again', async () => {
    expect((await patch(group, { remove: ['divya'] })).status).toBe(200);
    await say(group, 'Without Divya');
    signIn('divya');
    expect(await statuses(group, message.id)).toEqual(all(404));
    expect((await overview()).chats).toEqual([]);

    signIn('chirag');
    expect((await patch(group, { add: ['divya'] })).status).toBe(200);
    signIn('divya');
    expect((await read(group)).messages).toHaveLength(2);
    expect((await overview()).chats).toMatchObject([{ id: group, unread: 0 }]);
    expect(store.socialTeamChatMember).toHaveLength(2);
  });

  it('never opens team notes of a client as a chat', async () => {
    store.socialTeamChat!.push({
      id: 'notes-a',
      organizationId: 'org-a',
      kind: 'CLIENT',
      refKey: 'client-a',
      deletedAt: null,
    });
    // The read marker of a note looks like a member row.
    store.socialTeamChatMember!.push({
      chatId: 'notes-a',
      userId: 'chirag',
      joinedAt: new Date(0),
      leftAt: null,
      lastReadAt: null,
    });
    expect(await statuses('notes-a', message.id)).toEqual(all(404));
    expect((await overview()).chats.map((chat) => chat.id)).toEqual([group]);
  });

  it('does not take the message id of another chat', async () => {
    const other = await open({ kind: 'DIRECT', userId: 'asha' });
    expect((await CHAT.GET(page(message.id), at(other))).status).toBe(404);
    expect((await READ(json({ messageId: message.id }), at(other))).status).toBe(404);
    const response = await REMOVE(page(), {
      params: Promise.resolve({ chatId: other, messageId: message.id }),
    });
    expect(response.status).toBe(404);
  });
});

describe('groups', () => {
  it('lists only active people of the workspace', async () => {
    signIn('chirag');
    const { me, people } = await overview();
    expect(me).toEqual({ id: 'chirag', name: 'Chirag', role: 'MEMBER' });
    expect(people.map((entry) => entry.id)).toEqual(['asha', 'bela', 'divya']);
  });

  it('tells when a group without a message was made, for its place in the list', async () => {
    signIn('chirag');
    await open({ kind: 'GROUP', name: 'Launch', userIds: ['divya'] });
    const createdAt = (store.socialTeamChat![0]!.createdAt as Date).toISOString();
    expect((await overview()).chats).toMatchObject([{ title: 'Launch', last: null, createdAt }]);
  });

  it('takes only people of the workspace', async () => {
    signIn('chirag');
    for (const id of ['xavier', 'platform', 'gone']) {
      const input = { kind: 'GROUP', name: 'Team', userIds: ['divya', id] };
      expect((await CHATS.POST(json(input))).status).toBe(404);
    }
    const alone = { kind: 'GROUP', name: 'Team', userIds: ['chirag'] };
    expect((await CHATS.POST(json(alone))).status).toBe(400);
    const group = await open({ kind: 'GROUP', name: 'Team', userIds: ['divya'] });
    expect((await patch(group, { add: ['xavier'] })).status).toBe(404);
    expect(store.socialTeamChatMember).toHaveLength(2);
  });

  it('is changed by its admin only', async () => {
    signIn('chirag');
    const group = await open({ kind: 'GROUP', name: 'Team', userIds: ['divya', 'asha'] });
    const changed = (await (
      await patch(group, { name: 'Launch', add: ['bela'], remove: ['asha'] })
    ).json()) as { chat: TeamChatPage['chat'] };
    expect(changed.chat).toMatchObject({ title: 'Launch', canManage: true });
    expect(changed.chat.members.map((member) => member.id)).toEqual(['chirag', 'divya', 'bela']);
    expect((await patch(group, { remove: ['chirag'] })).status).toBe(400);
    expect((await patch(group, {})).status).toBe(400);

    signIn('bela');
    expect((await patch(group, { name: 'Mine' })).status).toBe(403);
    expect((await read(group)).chat).toMatchObject({ title: 'Launch', canManage: false });
  });

  it('gets the longest-standing member as admin when the last admin leaves', async () => {
    signIn('chirag');
    const group = await open({ kind: 'GROUP', name: 'Team', userIds: ['divya', 'bela'] });
    expect((await CHAT.DELETE(page(), at(group))).status).toBe(204);
    signIn('bela');
    expect((await read(group)).chat.canManage).toBe(false);
    signIn('divya');
    expect((await patch(group, { add: ['chirag'] })).status).toBe(200);
    signIn('chirag');
    expect((await read(group)).chat.canManage).toBe(false);
  });

  it('has a limit of 50 people', async () => {
    const extra = Array.from({ length: 50 }, (_, index) => person(`p${index}`, 'MEMBER'));
    store.user!.push(...extra);
    signIn('chirag');
    const userIds = extra.map((row) => row.id as string);
    expect((await CHATS.POST(json({ kind: 'GROUP', name: 'All', userIds }))).status).toBe(400);
    const group = await open({ kind: 'GROUP', name: 'All', userIds: userIds.slice(1) });
    expect((await patch(group, { add: ['p0'] })).status).toBe(400);
    expect((await patch(group, { add: ['p0'], remove: ['p1'] })).status).toBe(200);
  });
});

describe('messages', () => {
  let group: string;
  beforeEach(async () => {
    signIn('chirag');
    group = await open({ kind: 'GROUP', name: 'Design', userIds: ['divya', 'bela'] });
  });

  it('counts unread messages of others only, and moves the marker forward only', async () => {
    const first = await say(group, 'One');
    const second = await say(group, 'Two');
    expect(await unread()).toBe(0);
    signIn('divya');
    expect(await unread()).toBe(2);
    await READ(json({ messageId: second.id }), at(group));
    expect(await unread()).toBe(0);
    await READ(json({ messageId: first.id }), at(group));
    expect(await unread()).toBe(0);
    signIn('bela');
    expect((await overview()).chats).toMatchObject([
      { unread: 2, last: { senderName: 'Chirag', text: 'Two' } },
    ]);
  });

  it('does not count messages from before a person joined', async () => {
    await say(group, 'Old');
    await patch(group, { add: ['asha'] });
    await say(group, 'New');
    signIn('asha');
    expect(await unread()).toBe(1);
    expect((await read(group)).messages.map((message) => message.text)).toEqual(['Old', 'New']);
  });

  it('stores mentions of members only and shows them in the list', async () => {
    const message = await say(group, '@Divya look', ['divya', 'asha', 'xavier', 'x', 'divya']);
    expect(message.mentions).toEqual([{ id: 'divya', name: 'Divya' }]);
    expect(store.socialTeamMessage![0]!.mentions).toEqual(['divya']);
    signIn('divya');
    expect((await overview()).chats).toMatchObject([{ mentioned: true }]);
    await READ(json({ messageId: message.id }), at(group));
    expect((await overview()).chats).toMatchObject([{ mentioned: false }]);
    signIn('bela');
    expect((await overview()).chats).toMatchObject([{ mentioned: false, unread: 1 }]);
  });

  it('can be taken back by the writer for an hour', async () => {
    const soon = await say(group, 'Wrong chat', ['divya']);
    const late = await say(group, 'Too late');
    const remove = async (messageId: string) =>
      (await REMOVE(page(), { params: Promise.resolve({ chatId: group, messageId }) })).status;
    const rows = store.socialTeamMessage!;
    rows[0]!.createdAt = new Date(Date.now() - 59 * 60_000);
    rows[1]!.createdAt = new Date(Date.now() - 61 * 60_000);

    signIn('divya');
    expect(await remove(soon.id)).toBe(403);
    signIn('chirag');
    const before = (await read(group)).messages;
    expect(before.map((entry) => [entry.id, entry.canRemove])).toEqual([
      [late.id, false],
      [soon.id, true],
    ]);
    expect(await remove(late.id)).toBe(409);
    expect(await remove(soon.id)).toBe(204);
    expect(rows[0]).toMatchObject({ body: '', media: [], mentions: [] });

    signIn('divya');
    expect((await read(group)).messages.at(-1)).toMatchObject({
      id: soon.id,
      text: '',
      removed: true,
      canRemove: false,
      mentions: [],
    });
    expect((await overview()).chats).toMatchObject([
      { mentioned: false, last: { text: 'Message removed' } },
    ]);
  });

  it('pages back, also when messages have the same time', async () => {
    store.socialTeamMessage = Array.from({ length: 53 }, (_, index) => ({
      id: `m${String(index).padStart(2, '0')}`,
      organizationId: 'org-a',
      chatId: group,
      senderUserId: 'divya',
      senderName: 'Divya',
      body: 'x',
      media: [],
      mentions: [],
      createdAt: new Date(Date.UTC(2026, 11, 26, 11, Math.floor(index / 2))),
      deletedAt: null,
    }));
    const newest = await read(group);
    expect(newest).toMatchObject({ hasMore: true });
    expect(newest.messages.map((message) => message.id)).toHaveLength(50);
    expect(newest.messages[0]!.id).toBe('m03');
    const older = await read(group, 'm03');
    expect(older.messages.map((message) => message.id)).toEqual(['m00', 'm01', 'm02']);
    expect(older.hasMore).toBe(false);
  });

  it('sends a file only in the chat it was uploaded for', async () => {
    const other = await open({ kind: 'DIRECT', userId: 'divya' });
    const { token } = (await (await UPLOAD(pdf(), at(group))).json()) as { token: string };
    expect((await CHAT.POST(json({ files: [token] }), at(other))).status).toBe(400);
    expect((await CHAT.POST(json({ files: [token] }), at(group))).status).toBe(201);
    expect((await read(group)).messages.at(-1)!.files).toMatchObject([{ name: 'plan.pdf' }]);
    const many = (count: number) => json({ files: Array<string>(count).fill(token) });
    expect((await CHAT.POST(many(10), at(group))).status).toBe(201);
    expect((await CHAT.POST(many(11), at(group))).status).toBe(400);
  });

  it('opens a file only for members, and only from its own chat', async () => {
    const other = await open({ kind: 'DIRECT', userId: 'divya' });
    const { token } = (await (await UPLOAD(pdf(), at(group))).json()) as { token: string };
    await CHAT.POST(json({ files: [token] }), at(group));
    const { id, files } = (await read(group)).messages.at(-1)!;
    expect(files[0]!.url).toBe(`/api/social/team-chat/${group}/files/${id}/0`);

    const get = (chatId: string) =>
      FILE({} as never, { params: Promise.resolve({ chatId, messageId: id, index: '0' }) });
    expect(await (await get(group)).text()).toBe('file content');
    expect((await get(other)).status).toBe(404);
    signIn('asha');
    expect((await get(group)).status).toBe(404);
  });

  it('keeps the text out of the audit log', async () => {
    await say(group, 'Private words');
    expect(logAudit).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logAudit).mock.calls)).not.toContain('Private words');
  });
});
