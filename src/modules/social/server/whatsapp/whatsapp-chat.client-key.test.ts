import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

type Row = Record<string, unknown>;
let chats: Row[] = [];
let messages: Row[] = [];
let connections: Row[] = [];
/** Runs once just before the next chat is created, like another webhook would. */
let meanwhile: (() => void) | null = null;

/** Evaluates the parts of a Prisma `where` that the repository uses. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return (condition as Row[]).every((part) => matches(row, part));
    if (key === 'OR') return (condition as Row[]).some((part) => matches(row, part));
    const value = row[key] ?? null;
    if (condition === null || typeof condition !== 'object') return value === condition;
    return Object.entries(condition).every(([operator, operand]) => {
      if (operator === 'in') return (operand as unknown[]).includes(value);
      // Like SQL: null is not "not in" a list, nor "not" a value.
      if (operator === 'notIn') return value !== null && !(operand as unknown[]).includes(value);
      if (operator === 'not') return operand === null ? value !== null : value !== null && value !== operand;
      if (operator === 'some')
        return messages.some((m) => m.conversationId === row.id && matches(m, operand as Row));
      throw new Error(`unsupported ${operator}`);
    });
  });
}

function distinctBy(rows: Row[], keys?: string[]) {
  if (!keys) return rows;
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = keys.map((name) => row[name]).join('|');
    return !seen.has(key) && seen.add(key);
  });
}

const keyOf = (row: Row) =>
  [row.organizationId, row.waId, row.crmNumberId ?? '', row.clientKey ?? ''].join('|');

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    whatsAppConversation: {
      findUnique: async ({ where }: { where: Record<string, Row> }) =>
        chats.find((row) => keyOf(row) === keyOf(Object.values(where)[0])) ?? null,
      findFirst: async ({ where }: { where: Row }) =>
        chats.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where, distinct }: { where: Row; distinct?: string[] }) =>
        distinctBy(chats.filter((row) => matches(row, where)), distinct).map((row) => ({ ...row })),
      create: async ({ data }: { data: Row }) => {
        meanwhile?.();
        meanwhile = null;
        if (chats.some((row) => keyOf(row) === keyOf(data))) {
          throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        }
        const row = { id: `chat-${chats.length + 1}`, ...data };
        chats.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) =>
        Object.assign(chats.find((row) => row.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const found = chats.filter((row) => matches(row, where));
        found.forEach((row) => Object.assign(row, data));
        const keys = chats.map(keyOf);
        if (new Set(keys).size < keys.length) throw new Error('two chats with one key');
        return { count: found.length };
      },
    },
    whatsAppMessage: {
      findMany: async ({ where, distinct }: { where: Row; distinct?: string[] }) =>
        distinctBy(messages.filter((row) => matches(row, where)), distinct),
    },
    socialWhatsAppConnection: {
      count: async ({ where }: { where: Row }) =>
        connections.filter((row) => matches(row, where)).length,
      findMany: async ({ where }: { where: Row }) =>
        connections.filter((row) => matches(row, where)),
    },
  },
}));

import { whatsappChatRepository as repo } from './whatsapp-chat.repository';

const ORG = 'org-1';
const PERSON = '919800000001';
const chat = (id: string, customerId: string | null, more: Row = {}): Row => ({
  id,
  organizationId: ORG,
  waId: PERSON,
  crmNumberId: '',
  customerId,
  clientKey: customerId ?? '',
  unreadCount: 0,
  lastMessageAt: new Date(0),
  ...more,
});
const message = (id: string, conversationId: string, phoneNumberId: string | null): Row => ({
  id,
  organizationId: ORG,
  conversationId,
  phoneNumberId,
});
const wrote = (customerId: string | null, preview = 'Hi') =>
  repo.upsertConversation({
    organizationId: ORG,
    customerId,
    waId: PERSON,
    preview,
    timestamp: new Date(),
    inbound: true,
  });

beforeEach(() => {
  chats = [];
  messages = [];
  meanwhile = null;
  connections = [
    { organizationId: ORG, phoneNumberId: 'number-a', customerId: 'client-a' },
    { organizationId: ORG, phoneNumberId: 'number-b', customerId: 'client-b' },
    { organizationId: ORG, phoneNumberId: 'agency', customerId: null },
  ];
});

describe('one person who writes to several numbers', () => {
  it('does not send in the chat that they have with the PodoCRM number', async () => {
    chats = [chat('crm', 'client-a', { crmNumberId: 'crm-number', lastInboundAt: new Date() })];
    await expect(repo.findSendChat(ORG, PERSON, 'client-a')).resolves.toBeNull();
    await expect(repo.findSendChat(ORG, PERSON, 'client-a', 'crm-number')).resolves.toMatchObject({
      id: 'crm',
    });
    await expect(repo.findClientChat(ORG, PERSON, 'client-a')).resolves.toMatchObject({
      id: 'crm',
    });
  });

  it('gets a chat with each client, and one with the workspace itself', async () => {
    const [a, b, own] = [await wrote('client-a'), await wrote('client-b'), await wrote(null)];
    messages = [message('m1', own.id, 'agency')];
    expect(new Set([a.id, b.id, own.id]).size).toBe(3);
    expect((await wrote('client-a', 'Again')).id).toBe(a.id);
    expect(chats.map((row) => row.lastPreview)).toEqual(['Again', 'Hi', 'Hi']);
    expect(chats.every((row) => row.clientKey === (row.customerId ?? ''))).toBe(true);
    await expect(repo.findClientChat(ORG, PERSON, 'client-b')).resolves.toMatchObject({ id: b.id });
    await expect(repo.findClientChat(ORG, PERSON, null)).resolves.toMatchObject({ id: own.id });
    await expect(repo.findClientChat(ORG, PERSON, 'client-c')).resolves.toBeNull();
  });

  it('gets one chat when two messages come at once', async () => {
    meanwhile = () => chats.push(chat('first', 'client-a', { unreadCount: 1 }));
    await expect(wrote('client-a')).resolves.toMatchObject({ id: 'first', unreadCount: 2 });
    expect(chats).toHaveLength(1);
  });
});

describe('a chat without a client', () => {
  it('goes to the client of its number, once', async () => {
    chats = [chat('old', null)];
    messages = [message('m1', 'old', 'number-a'), message('m2', 'old', null)];
    await expect(repo.findClientChat(ORG, PERSON, 'client-a')).resolves.toMatchObject({ id: 'old' });
    await wrote('client-a');
    expect(chats).toMatchObject([{ id: 'old', customerId: 'client-a', clientKey: 'client-a' }]);
    expect((await wrote('client-b')).id).not.toBe('old');
  });

  it("stays the workspace's when it used the workspace's own number", async () => {
    chats = [chat('agency-chat', null)];
    messages = [message('m1', 'agency-chat', 'agency')];
    await expect(repo.findClientChat(ORG, PERSON, 'client-a')).resolves.toBeNull();
    expect((await wrote('client-a')).id).not.toBe('agency-chat');
    expect(chats[0]).toMatchObject({ customerId: null, clientKey: '' });
  });
});

it('repairs a chat that was saved without its key', async () => {
  chats = [chat('during-update', 'client-a', { clientKey: '' })];
  await expect(wrote('client-a')).resolves.toMatchObject({ id: 'during-update' });
  expect(chats).toMatchObject([{ clientKey: 'client-a' }]);
});

describe('chats of a PodoCRM number', () => {
  it('keep key and client equal when they move, and never merge', async () => {
    chats = [
      chat('moves', 'client-a', { crmNumberId: 'paired' }),
      chat('blocked', 'client-a', { crmNumberId: 'paired', waId: '919800000002' }),
      chat('there', 'client-b', { crmNumberId: 'paired', waId: '919800000002' }),
    ];
    await repo.moveCrmChats(ORG, 'paired', 'client-b');
    expect(chats.map(({ id, customerId, clientKey }) => [id, customerId, clientKey])).toEqual([
      ['moves', 'client-b', 'client-b'],
      ['blocked', 'client-a', 'client-a'],
      ['there', 'client-b', 'client-b'],
    ]);
  });

  it('take over an older chat with its key', async () => {
    chats = [chat('older', null)];
    messages = [message('m1', 'older', 'paired')];
    await repo.adoptCrmChats(ORG, 'paired', 'client-a');
    expect(chats[0]).toMatchObject({ crmNumberId: 'paired', customerId: 'client-a', clientKey: 'client-a' });
  });
});

describe('an old chat that holds two clients', () => {
  const ids = async (options?: { forClient?: string | null }) =>
    (await repo.listMessages(ORG, 'mixed', options)).map(({ id }) => id).sort();

  it("shows a client no message of the other client's number", async () => {
    messages = [
      message('a', 'mixed', 'number-a'),
      message('b', 'mixed', 'number-b'),
      message('gone', 'mixed', 'disconnected'),
      message('old', 'mixed', null),
    ];
    await expect(ids({ forClient: 'client-a' })).resolves.toEqual(['a', 'gone', 'old']);
    await expect(ids()).resolves.toEqual(['a', 'b', 'gone', 'old']);
  });

  it('stays readable when its only number moved to another client', async () => {
    messages = [message('b', 'mixed', 'number-b'), message('old', 'mixed', null)];
    await expect(ids({ forClient: 'client-a' })).resolves.toEqual(['b', 'old']);
  });
});
