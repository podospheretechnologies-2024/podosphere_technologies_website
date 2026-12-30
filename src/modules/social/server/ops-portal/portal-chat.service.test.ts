import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../podocrm/crm-chat-link', () => ({ crmChatLink: async () => null }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));
vi.mock('./ops-portal.audit', () => ({ opsAudit: vi.fn() }));

const sendFromAgency = vi.fn();
vi.mock('../whatsapp/whatsapp.service', () => ({
  whatsappService: {
    agencyConfigured: vi.fn().mockResolvedValue(true),
    sendFromAgency: (...args: unknown[]) => sendFromAgency(...args),
  },
  WhatsAppWindowError: class extends Error {},
}));

interface Row {
  id: string;
  organizationId: string;
  conversationId: string;
  direction: 'inbound' | 'outbound';
  type: string;
  body: string;
  status: string | null;
  phoneNumberId: string | null;
  timestamp: Date;
}
let table: Row[] = [];

/** Evaluates the parts of a Prisma `where` the thread queries use. */
function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return (condition as Record<string, unknown>[]).every((w) => matches(row, w));
    if (key === 'OR') return (condition as Record<string, unknown>[]).some((w) => matches(row, w));
    const value = row[key as keyof Row];
    if (condition === null || typeof condition !== 'object') return value === condition;
    if (condition instanceof Date) return (value as Date).getTime() === condition.getTime();
    const { lt, not, in: list } = condition as { lt?: unknown; not?: unknown; in?: unknown[] };
    if (list) return list.includes(value);
    if (lt !== undefined) return (value as Date | string) < (lt as Date | string);
    if (not === null) return value !== null;
    throw new Error(`unsupported condition on ${key}`);
  });
}
const newestFirst = (where: Record<string, unknown>) =>
  table
    .filter((row) => matches(row, where))
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime() || b.id.localeCompare(a.id));

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findFirst: vi.fn() },
    socialWhatsAppConnection: { findFirst: vi.fn() },
    whatsAppConversation: { findMany: vi.fn() },
    whatsAppMessage: {
      findMany: vi.fn(async ({ where, take }) => newestFirst(where).slice(0, take)),
      findFirst: vi.fn(async ({ where }) => newestFirst(where)[0] ?? null),
    },
    user: { findFirst: vi.fn().mockResolvedValue(null) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { portalChatService } from './portal-chat.service';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const AGENCY = 'agency-number';
const CLIENT_LINE = 'client-line';
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);

function message(
  id: string,
  direction: Row['direction'],
  phoneNumberId: string | null,
  hours: number
): Row {
  return {
    id,
    organizationId: 'org-a',
    conversationId: 'conv-1',
    direction,
    type: 'text',
    body: id,
    status: null,
    phoneNumberId,
    timestamp: hoursAgo(hours),
  };
}

const conversation = (id: string, customerId: string | null) => ({ id, customerId, crmNumberId: '' });

const thread = () => portalChatService.thread('org-a', 'client-a', { limit: 50 });
const texts = async () => (await thread()).messages.map((m) => m.text);
const sendText = () =>
  portalChatService.send({ organizationId: 'org-a', apiClientId: 'k' }, 'client-a', { text: 'hi' });

describe('agency thread by business number', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    table = [];
    db.socialCustomer.findFirst.mockResolvedValue({
      id: 'client-a',
      whatsappPhone: '+919876543210',
    });
    db.socialWhatsAppConnection.findFirst.mockResolvedValue({ phoneNumberId: AGENCY });
    db.whatsAppConversation.findMany.mockResolvedValue([conversation('conv-1', null)]);
  });

  it('shows agency-number and legacy messages, not those on a client’s own number', async () => {
    table = [
      message('legacy', 'inbound', null, 100),
      message('to-client-line', 'inbound', CLIENT_LINE, 3),
      message('from-agency', 'outbound', AGENCY, 2),
      message('to-agency', 'inbound', AGENCY, 1),
    ];
    await expect(texts()).resolves.toEqual(['legacy', 'from-agency', 'to-agency']);
  });

  it('keeps the filter across pages', async () => {
    table = [
      message('a', 'inbound', AGENCY, 5),
      message('other', 'inbound', CLIENT_LINE, 4),
      message('b', 'inbound', null, 3),
      message('c', 'inbound', AGENCY, 2),
    ];
    const first = await portalChatService.thread('org-a', 'client-a', { limit: 2 });
    expect(first.messages.map((m) => m.text)).toEqual(['b', 'c']);
    expect(first.hasMore).toBe(true);
    const next = await portalChatService.thread('org-a', 'client-a', {
      limit: 2,
      before: first.messages[0].createdAt,
      beforeId: first.messages[0].id,
    });
    expect(next.messages.map((m) => m.text)).toEqual(['a']);
    expect(next.hasMore).toBe(false);
  });

  it('takes the window from the last inbound message on the agency number', async () => {
    const agency = message('to-agency', 'inbound', AGENCY, 5);
    table = [agency, message('later', 'inbound', CLIENT_LINE, 1)];
    await expect(thread()).resolves.toMatchObject({
      canSendFreeText: true,
      windowExpiresAt: new Date(agency.timestamp.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    });
  });

  it('is closed when the recent message went to another number', async () => {
    table = [
      message('old', 'inbound', AGENCY, 48),
      message('recent', 'inbound', CLIENT_LINE, 1),
    ];
    await expect(thread()).resolves.toMatchObject({ canSendFreeText: false });
    await expect(sendText()).rejects.toMatchObject({ status: 409 });
    expect(sendFromAgency).not.toHaveBeenCalled();
  });

  it('counts legacy messages only while no message in the chat records a number', async () => {
    table = [message('legacy', 'inbound', null, 1)];
    await expect(thread()).resolves.toMatchObject({ canSendFreeText: true });
    table.push(message('template', 'outbound', AGENCY, 0.5));
    await expect(thread()).resolves.toMatchObject({ canSendFreeText: false });
  });

  it('shows only agency-number messages from a chat filed under another client', async () => {
    db.whatsAppConversation.findMany.mockResolvedValue([conversation('conv-1', 'client-b')]);
    table = [
      message('legacy', 'inbound', null, 3),
      message('theirs', 'inbound', CLIENT_LINE, 2),
      message('to-agency', 'inbound', AGENCY, 1),
    ];
    await expect(texts()).resolves.toEqual(['to-agency']);
    // The answer goes into the workspace's own chat with them, not into that one.
    await expect(thread()).resolves.toMatchObject({ canSendFreeText: true });
  });

  it('reads as one thread over an old shared chat and the new one of the workspace', async () => {
    db.whatsAppConversation.findMany.mockResolvedValue([
      conversation('conv-1', 'client-a'),
      conversation('conv-2', null),
    ]);
    table = [
      message('before', 'inbound', AGENCY, 60),
      message('to-client-line', 'inbound', CLIENT_LINE, 50),
      { ...message('after', 'inbound', AGENCY, 1), conversationId: 'conv-2' },
    ];
    await expect(texts()).resolves.toEqual(['before', 'after']);
    await expect(thread()).resolves.toMatchObject({ canSendFreeText: true });
  });
});
