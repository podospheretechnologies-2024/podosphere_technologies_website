import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type Args = {
  where: Row;
  data: Row;
  create: Row;
  update: Row;
  take?: number;
  orderBy?: { createdAt: 'asc' | 'desc' };
};

/** Just enough of the database for these calls. */
const { tables, counters, prisma } = vi.hoisted(() => {
  const tables = {
    channels: [] as Row[],
    visitors: [] as Row[],
    threads: [] as Row[],
    messages: [] as Row[],
    notes: [] as Row[],
    notifications: [] as Row[],
  };
  let nextId = 0;
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, wanted]) => {
      if (key === 'organizationId_platform_externalId') return matches(row, wanted as Row);
      const value = row[key];
      if (wanted === null || typeof wanted !== 'object') return (value ?? null) === wanted;
      if ('gte' in wanted) return (value as Date) >= (wanted.gte as Date);
      return matches(value as Row, wanted as Row);
    });
  const table = (name: keyof typeof tables) => ({
    findUnique: vi.fn(
      async ({ where }: Args) => tables[name].find((row) => matches(row, where)) ?? null
    ),
    findFirst: vi.fn(
      async ({ where }: Args) => tables[name].find((row) => matches(row, where)) ?? null
    ),
    findMany: vi.fn(async ({ where, take, orderBy }: Args) => {
      const rows = tables[name].filter((row) => matches(row, where));
      rows.sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
      if (orderBy?.createdAt === 'desc') rows.reverse();
      return rows.slice(0, take);
    }),
    create: vi.fn(async ({ data }: Args) => {
      const row = { id: `${name}-${++nextId}`, createdAt: new Date(), ...data };
      tables[name].push(row);
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }: Args) => {
      const rows = tables[name].filter((row) => matches(row, where));
      rows.forEach((row) => Object.assign(row, data));
      return { count: rows.length };
    }),
    upsert: vi.fn(async ({ where, create, update }: Args) => {
      const found = tables[name].find((row) => matches(row, where));
      if (found) return Object.assign(found, update);
      const row = { id: `${name}-${++nextId}`, status: 'open', ...create };
      tables[name].push(row);
      return row;
    }),
    deleteMany: vi.fn(async ({ where }: Args) => {
      const gone = tables[name].filter((row) => matches(row, where)).map((row) => row.id);
      tables[name] = tables[name].filter((row) => !gone.includes(row.id));
      for (const child of ['visitors', 'messages', 'notes'] as const) {
        tables[child] = tables[child].filter((row) => !gone.includes(row.threadId));
      }
      return { count: gone.length };
    }),
  });
  return {
    tables,
    counters: new Map<string, number>(),
    prisma: {
      socialWebsiteChannel: table('channels'),
      socialWebsiteVisitor: table('visitors'),
      socialInboxThread: table('threads'),
      socialInboxMessage: table('messages'),
      socialInboxNote: table('notes'),
      socialNotification: table('notifications'),
      socialChatAssignSettings: { findUnique: async () => null },
      socialInboxAutoSettings: { findFirst: vi.fn(async () => null) },
    },
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma }));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    eval: vi.fn(async (_script: string, _keys: number, key: string) => {
      counters.set(key, (counters.get(key) ?? 0) + 1);
      return counters.get(key);
    }),
  },
}));
vi.mock('@/shared/server/mailer', () => ({ sendNotificationEmail: vi.fn() }));
vi.mock('../inbox/inbox-auto.trigger', () => ({ queueAutoReply: vi.fn() }));

import { DELETE } from '@/app/api/public/website-chat/conversations/[id]/route';
import { POST as END } from '@/app/api/public/website-chat/conversations/[id]/end/route';
import {
  GET as POLL,
  POST as SEND,
} from '@/app/api/public/website-chat/conversations/[id]/messages/route';
import { POST as START } from '@/app/api/public/website-chat/conversations/route';
import { GET as STATUS } from '@/app/api/public/website-chat/status/route';
import { sendNotificationEmail } from '@/shared/server/mailer';
import { hashApiToken } from '../api-clients/api-key';
import { queueAutoReply } from '../inbox/inbox-auto.trigger';
import { newVisitorToken, newWebsiteKey } from './website-key';

const siteA = newWebsiteKey();
const siteB = newWebsiteKey();
const BASE = 'https://social.example.com/api/public/website-chat';
const TEXT = 'Do you build online shops?';

type Call = { key?: string; token?: string; headers?: Record<string, string>; body?: unknown };
function request(method: string, path: string, call: Call = {}) {
  const { key = siteA.key, token, headers, body } = call;
  return new Request(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(token ? { 'X-Visitor-Token': token } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const start = (body: object = {}, call: Call = {}) =>
  START(
    request('POST', '/conversations', {
      body: { consent: true, message: { id: 'message-0001', text: TEXT }, ...body },
      ...call,
    })
  );
async function startChat(body: object = {}) {
  const answer = (await (await start(body)).json()) as Record<string, string>;
  return { id: answer.conversationId, token: answer.visitorToken };
}
type Chat = Awaited<ReturnType<typeof startChat>>;
const send = ({ id, token }: Chat, body: object, call: Call = {}) =>
  SEND(request('POST', `/conversations/${id}/messages`, { token, body, ...call }), ctx(id));
const poll = ({ id, token }: Chat, query = '', call: Call = {}) =>
  POLL(request('GET', `/conversations/${id}/messages${query}`, { token, ...call }), ctx(id));
const end = ({ id, token }: Chat) =>
  END(request('POST', `/conversations/${id}/end`, { token }), ctx(id));
const remove = ({ id, token }: Chat, call: Call = {}) =>
  DELETE(request('DELETE', `/conversations/${id}`, { token, ...call }), ctx(id));

const answered = (threadId: unknown, over: Row = {}) =>
  tables.messages.push({
    id: 'answer-1',
    threadId,
    direction: 'outbound',
    body: 'Yes, we do.',
    externalId: null,
    sentBy: 'team',
    senderName: 'Riya Mehta',
    createdAt: new Date(),
    ...over,
  });

const channel = (id: string, keyHash: string) => ({
  id,
  organizationId: 'org-1',
  customerId: `client-${id}`,
  keyHash,
  active: true,
  deletedAt: null,
  customer: { deletedAt: null } as Row,
});

beforeEach(() => {
  vi.clearAllMocks();
  counters.clear();
  for (const name of Object.keys(tables) as (keyof typeof tables)[]) tables[name] = [];
  tables.channels = [channel('a', siteA.keyHash), channel('b', siteB.keyHash)];
});

describe('who may call', () => {
  const calls: [string, (call: Call) => Promise<Response>][] = [
    ['status', (call) => STATUS(request('GET', '/status', call))],
    ['start', (call) => start({}, call)],
    ['send', (call) => send({ id: 'x', token: 'y' }, {}, call)],
    ['poll', (call) => poll({ id: 'x', token: 'y' }, '', call)],
    ['delete', (call) => remove({ id: 'x', token: 'y' }, call)],
  ];

  it.each(calls)('%s: refuses a browser, even with a good key', async (_name, call) => {
    expect((await call({ headers: { Origin: 'https://www.example.com' } })).status).toBe(403);
  });

  it.each(calls)('%s: the same 404 for no, a wrong, or a stopped key', async (_name, call) => {
    const answers = [
      await call({ key: '' }),
      await call({ key: 'wsk_guess' }),
      await call({ key: newWebsiteKey().key }),
    ];
    tables.channels[0].active = false;
    answers.push(await call({}));
    tables.channels[0] = { ...channel('a', siteA.keyHash), deletedAt: new Date() };
    answers.push(await call({}));
    tables.channels[0] = {
      ...channel('a', siteA.keyHash),
      customer: { deletedAt: new Date() },
    };
    answers.push(await call({}));
    for (const answer of answers) {
      expect(answer.status).toBe(404);
      expect(answer.headers.get('Cache-Control')).toBe('no-store');
      expect(await answer.json()).toEqual({ error: 'Not found' });
    }
    expect(tables.threads).toEqual([]);
  });

  it('switched off: nobody can write, but a visitor still reads and deletes their own chat', async () => {
    const mine = await startChat();
    tables.channels[0].active = false;
    expect((await start()).status).toBe(404);
    expect((await send(mine, { id: 'message-0002', text: 'Hello?' })).status).toBe(503);
    expect((await poll(mine, '')).status).toBe(200);
    expect(tables.messages).toHaveLength(1);
    expect((await remove(mine)).status).toBe(204);
    expect(tables.threads).toEqual([]);
  });

  it('never opens a chat with a wrong token, a wrong id or the key of another website', async () => {
    const mine = await startChat();
    const other = await startChat();
    const wrong: [Chat, Call][] = [
      [{ id: mine.id, token: '' }, {}],
      [{ id: mine.id, token: 'short' }, {}],
      [{ id: mine.id, token: newVisitorToken().token }, {}],
      [{ id: mine.id, token: other.token }, {}],
      [{ id: mine.id, token: hashApiToken(mine.token) }, {}],
      [mine, { key: siteB.key }],
    ];
    for (const [chat, call] of wrong) {
      for (const answer of [
        await poll(chat, '', call),
        // The token is checked before the body, so a bad body says nothing either.
        await send(chat, {}, call),
        await remove(chat, call),
        ...(call.key ? [] : [await end(chat)]),
      ]) {
        expect(answer.status).toBe(404);
        expect(await answer.json()).toEqual({ error: 'Not found' });
      }
    }
    expect(tables.threads).toHaveLength(2);
    expect(tables.messages).toHaveLength(2);
  });
});

describe('start', () => {
  it('stores the chat for the client of the key and gives the token out once', async () => {
    const response = await start({
      transcript: [
        { from: 'visitor', text: 'price?' },
        { from: 'bot', text: 'Our plans\nstart small.' },
      ],
      page: '/services/shops',
      lang: 'en',
      name: ' Asha  Verma ',
      phone: '+91 98765 00000',
    });
    expect(response.status).toBe(201);
    const answer = await response.json();
    expect(answer).toMatchObject({
      message: { id: 'message-0001' },
      hoursText: 'Mon to Sat, 10:00 to 19:00 (India time)',
    });
    expect(tables.threads).toHaveLength(1);
    expect(tables.threads[0]).toMatchObject({
      organizationId: 'org-1',
      customerId: 'client-a',
      platform: 'website',
      kind: 'dm',
      channelInternalId: 'a',
      externalId: answer.conversationId,
      contactName: 'Asha Verma',
      unread: true,
    });
    expect(tables.messages[0]).toMatchObject({ direction: 'inbound', body: TEXT });
    expect(tables.visitors[0]).toMatchObject({
      id: answer.conversationId,
      channelId: 'a',
      tokenHash: hashApiToken(answer.visitorToken),
      phone: '+91 98765 00000',
      pagePath: '/services/shops',
      consentVersion: '2026-12',
    });
    expect(JSON.stringify(tables)).not.toContain(answer.visitorToken);
    expect(tables.notes).toEqual([
      expect.objectContaining({
        authorName: 'Website bot',
        body: 'Before asking for the team, on /services/shops:\nVisitor: price?\nBot: Our plans start small.',
      }),
    ]);
  });

  it('rings the bell without any word of the visitor, and sends no email', async () => {
    await start({ name: 'Asha' });
    expect(tables.notifications).toEqual([
      expect.objectContaining({
        type: 'website_chat',
        content: 'A website visitor is waiting for an answer.',
        link: `/dashboard/social/inbox?thread=${tables.threads[0].id}&client=client-a`,
      }),
    ]);
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    expect(queueAutoReply).not.toHaveBeenCalled();
  });

  it('refuses a start without consent, or with a bad message', async () => {
    const bad = [
      { consent: undefined },
      { consent: false },
      { consent: 'true' },
      { message: { id: 'message-0001', text: 'x'.repeat(1001) } },
      { message: { id: 'message-0001', text: ' \u0000\n ' } },
      { message: { id: 'short', text: TEXT } },
      { message: undefined },
      { phone: 'call me' },
    ];
    for (const body of bad) expect((await start(body)).status).toBe(400);
    expect((await start({}, { body: 'not json' })).status).toBe(400);
    expect(tables.threads).toEqual([]);
  });

  it('refuses a body over the limit, with or without a length header', async () => {
    expect((await start({ page: 'x'.repeat(33_000) })).status).toBe(413);
    expect((await start({}, { headers: { 'content-length': '99999' } })).status).toBe(413);
    expect(tables.threads).toEqual([]);
  });

  it('keeps the end of a long transcript, and takes it in Hindi too', async () => {
    const transcript = Array.from({ length: 25 }, (_, index) => ({
      from: 'bot',
      text: `${index}: ${'क'.repeat(290)}${'x'.repeat(50)}`,
    }));
    expect((await start({ transcript: transcript.slice(-20) })).status).toBe(201);
    expect((await start({ transcript })).status).toBe(201);
    const lines = String(tables.notes[1].body).split('\n').slice(1);
    expect(lines).toHaveLength(20);
    expect(lines[0]).toMatch(/^Bot: 5: /);
    expect(lines[0]).toHaveLength('Bot: '.length + 300);
  });

  it('drops a page, language or empty field it cannot use', async () => {
    for (const page of ['https://evil.example', '/a?b=c', '/<b>', `/${'x'.repeat(190)}`, 7]) {
      expect((await start({ page, lang: '<x>', name: ' ', phone: '' })).status).toBe(201);
    }
    for (const visitor of tables.visitors) {
      expect(visitor).toMatchObject({ pagePath: undefined, language: undefined, name: undefined });
    }
    expect(tables.threads[0].contactName).toMatch(/^Website visitor [0-9A-F]{4}$/);
  });

  it('takes a name of invisible characters as no name', async () => {
    await start({ name: '\u202e\u0000' });
    expect(tables.visitors[0].name).toBeUndefined();
    expect(tables.threads[0].contactName).toMatch(/^Website visitor [0-9A-F]{4}$/);
  });

  it.each([
    ['visitor', prisma.socialWebsiteVisitor],
    ['message', prisma.socialInboxMessage],
  ])('leaves nothing behind and logs no words when the %s cannot be stored', async (_name, of) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    of.create.mockRejectedValueOnce(new Error(`failed on ${TEXT}`));
    const response = await start();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Something went wrong' });
    expect(tables.threads).toEqual([]);
    expect(tables.messages).toEqual([]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TEXT);
    log.mockRestore();
  });

  it('stops after 60 new chats in an hour, for this website only', async () => {
    counters.set('website-chat:start:a:hour', 60);
    expect((await start()).status).toBe(429);
    expect(tables.threads).toEqual([]);
    expect((await start({}, { key: siteB.key })).status).toBe(201);
  });
});

describe('send', () => {
  it('adds a message, once for each id', async () => {
    const chat = await startChat();
    const first = await send(chat, { id: 'message-0002', text: 'a\r\n\n \n\nb\u202e' });
    expect(first.status).toBe(201);
    const again = await send(chat, { id: 'message-0002', text: 'a\r\n\n \n\nb\u202e' });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(await first.json());
    expect(tables.messages.map((row) => row.body)).toEqual([TEXT, 'a\n\nb']);
    expect(queueAutoReply).not.toHaveBeenCalled();
  });

  it('keeps one of two deliveries that arrive together', async () => {
    const chat = await startChat();
    const body = { id: 'message-0002', text: 'Hi' };
    const answers = await Promise.all([send(chat, body), send(chat, body)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 201]);
    expect(tables.messages.filter((row) => row.externalId === body.id)).toHaveLength(1);
  });

  it('takes the name and phone given later', async () => {
    const chat = await startChat();
    await send(chat, { id: 'message-0002', text: 'Call me', name: 'Asha', phone: '98765 00000' });
    expect(tables.threads[0].contactName).toBe('Asha');
    expect(tables.visitors[0]).toMatchObject({ name: 'Asha', phone: '98765 00000' });
    await send(chat, { id: 'message-0003', text: 'Thanks' });
    expect(tables.threads[0].contactName).toBe('Asha');
  });

  it('refuses an ended chat and too many messages', async () => {
    const chat = await startChat();
    counters.set(`website-chat:send:${chat.id}:minutes`, 20);
    expect((await send(chat, { id: 'message-0002', text: 'Hi' })).status).toBe(429);
    await end(chat);
    const response = await send(chat, { id: 'message-0002', text: 'Hi' });
    expect(response.status).toBe(409);
    expect(tables.messages).toHaveLength(1);
  });

  it('does not bring back a chat that is deleted at the same moment', async () => {
    const chat = await startChat();
    prisma.socialInboxThread.findUnique.mockImplementationOnce(async () => {
      await prisma.socialInboxThread.deleteMany({ where: {} } as Args);
      return null;
    });
    expect((await send(chat, { id: 'message-0002', text: 'Hi' })).status).toBe(404);
    expect(tables.threads).toEqual([]);
    expect(tables.messages).toEqual([]);
  });
});

describe('poll', () => {
  it('returns both sides of this chat only, with first names and nothing internal', async () => {
    const chat = await startChat({ transcript: [{ from: 'bot', text: 'secret note' }] });
    await startChat();
    answered(tables.threads[0].id, { createdAt: new Date(Date.now() + 1000) });
    answered(tables.threads[0].id, {
      id: 'answer-2',
      sentBy: 'auto',
      senderName: 'Auto reply',
      createdAt: new Date(Date.now() + 2000),
    });
    const response = await poll(chat);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const answer = await response.json();
    const createdAt = expect.any(String);
    expect(answer).toEqual({
      messages: [
        { id: 'message-0001', from: 'visitor', name: null, text: TEXT, createdAt },
        { id: 'answer-1', from: 'team', name: 'Riya', text: 'Yes, we do.', createdAt },
        { id: 'answer-2', from: 'team', name: null, text: 'Yes, we do.', createdAt },
      ],
      ended: false,
      open: expect.any(Boolean),
    });
  });

  it('gives what came since a time or just before it, and the newest 50 without one', async () => {
    const chat = await startChat();
    const threadId = tables.threads[0].id;
    tables.messages = [];
    const at = (second: number) => new Date(Date.UTC(2026, 11, 26, 10, 0, second));
    for (let second = 0; second < 60; second++) {
      answered(threadId, { id: `answer-${second}`, createdAt: at(second) });
    }
    const ids = async (query = '') =>
      ((await (await poll(chat, query)).json()) as { messages: { id: string }[] }).messages.map(
        (message) => message.id
      );
    const latest = await ids();
    expect([latest.length, latest[0], latest.at(-1)]).toEqual([50, 'answer-10', 'answer-59']);
    // An answer can be stored a moment after a newer message was already fetched.
    const since = ['answer-56', 'answer-57', 'answer-58', 'answer-59'];
    expect(await ids(`?after=${at(58).toISOString()}`)).toEqual(since);
    expect((await poll(chat, '?after=yesterday')).status).toBe(400);
  });

  it('notes when the visitor was last there, at most every 30 seconds', async () => {
    const chat = await startChat();
    await poll(chat);
    expect(prisma.socialWebsiteVisitor.updateMany).not.toHaveBeenCalled();
    tables.visitors[0].lastSeenAt = new Date(Date.now() - 31_000);
    await poll(chat);
    await poll(chat);
    expect(prisma.socialWebsiteVisitor.updateMany).toHaveBeenCalledTimes(1);
  });

  it('has a limit', async () => {
    const chat = await startChat();
    counters.set(`website-chat:poll:${chat.id}`, 60);
    expect((await poll(chat)).status).toBe(429);
  });
});

describe('end and delete', () => {
  it('ends the chat once; reading stays possible', async () => {
    const chat = await startChat();
    for (let turn = 0; turn < 2; turn++) {
      expect(await (await end(chat)).json()).toEqual({ ended: true });
    }
    expect(tables.threads[0]).toMatchObject({ status: 'closed', unread: false });
    expect(tables.notes.map((note) => note.body)).toEqual(['The visitor ended the chat.']);
    expect(await (await poll(chat)).json()).toMatchObject({ ended: true });
  });

  it('deletes everything, and the token is worth nothing afterwards', async () => {
    const chat = await startChat({ transcript: [{ from: 'visitor', text: 'price?' }] });
    expect((await remove(chat)).status).toBe(204);
    for (const name of ['threads', 'messages', 'notes', 'visitors'] as const) {
      expect(tables[name]).toEqual([]);
    }
    expect((await remove(chat)).status).toBe(404);
    expect((await poll(chat)).status).toBe(404);
  });
});
