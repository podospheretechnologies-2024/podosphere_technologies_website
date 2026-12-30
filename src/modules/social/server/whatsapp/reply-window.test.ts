import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const agency = vi.fn();
vi.mock('./agency-number', () => ({
  resolveAgencyNumber: (...args: unknown[]) => agency(...args),
}));
vi.mock('./whatsapp-call.number', () => ({ numberToCallFrom: async () => null }));
vi.mock('../podocrm/crm-chat-link', () => ({ crmChatLink: async () => null }));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token-1' }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialWhatsAppConnection: {
      findFirst: async ({
        where,
      }: {
        where: { phoneNumberId?: string; customerId?: object | null };
      }) =>
        connections.find(
          ({ phoneNumberId, customerId }) =>
            (!where.phoneNumberId || where.phoneNumberId === phoneNumberId) &&
            (where.customerId === undefined ||
              (where.customerId as { in: string[] } | null)?.in.includes(customerId))
        ) ?? null,
    },
    user: { findFirst: (...args: unknown[]) => findUser(...args) },
  },
}));
const connect = (phoneNumberId: string, customerId: string, displayPhone: string) => ({
  phoneNumberId,
  customerId,
  displayPhone,
  wabaId: 'waba-1',
  accessToken: 'encrypted',
});
const connections = [
  connect('phone-1', 'client-1', '+91 1'),
  connect('phone-1b', 'client-1', '+91 1b'),
  connect('phone-2', 'client-2', '+91 2'),
];
const findUser = vi.fn();
const lastNumber = vi.fn();
const lastAt = vi.fn();
vi.mock('../podocrm/podocrm-whatsapp-sync.service', () => ({
  podoCrmWhatsAppSyncService: { echoOutbound: vi.fn() },
}));
const findConversation = vi.fn();
const findById = vi.fn();
const setAssignee = vi.fn();
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findSendChat: (...args: unknown[]) => findConversation(...args),
    findConversationById: (...args: unknown[]) => findById(...args),
    lastInboundNumber: (...args: unknown[]) => lastNumber(...args),
    lastInboundAt: (...args: unknown[]) => lastAt(...args),
    listCalls: vi.fn().mockResolvedValue([]),
    listMessages: async () => [],
    markRead: async () => undefined,
    setAssignee: (...args: unknown[]) => setAssignee(...args),
    upsertConversation: vi.fn().mockResolvedValue({ id: 'chat-1' }),
    createMessage: vi.fn().mockResolvedValue({ id: 'message-1' }),
  },
}));

import { organizationScope } from '@/shared/server/client-scope';
import { podoCrmWhatsAppSyncService } from '../podocrm/podocrm-whatsapp-sync.service';
import { whatsappChatRepository } from './whatsapp-chat.repository';
import { whatsappService } from './whatsapp.service';

const HOUR = 60 * 60 * 1000;
const sendText = () =>
  whatsappService.send(organizationScope('org-1', 'client-1'), {
    type: 'text',
    to: '919800000001',
    text: 'Hi',
  });

describe('free text on WhatsApp', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    lastAt.mockResolvedValue(new Date());
    fetchMock.mockImplementation(async () => Response.json({ messages: [{ id: 'wamid-1' }] }));
    vi.stubGlobal('fetch', fetchMock);
  });

  it('goes out within 24 hours of the last message of the person', async () => {
    findConversation.mockResolvedValue({ lastInboundAt: new Date(Date.now() - 23 * HOUR) });
    await expect(sendText()).resolves.toMatchObject({ messageId: 'wamid-1' });
    // PodoCRM has to know which number sent it, to leave out other clients' numbers.
    expect(podoCrmWhatsAppSyncService.echoOutbound).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ phoneNumberId: 'phone-1', wamid: 'wamid-1' })
    );
  });

  it("looks at the chat of the number's client only, and files the answer there", async () => {
    findConversation.mockResolvedValue({ lastInboundAt: new Date() });
    await whatsappService.send(organizationScope('org-1'), {
      type: 'text',
      to: '919800000001',
      text: 'Hi',
    });
    expect(findConversation).toHaveBeenCalledWith('org-1', '919800000001', 'client-1', undefined);
    expect(whatsappChatRepository.upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'client-1' })
    );
  });

  it('is refused from a number that this person did not write to in 24 hours', async () => {
    findConversation.mockResolvedValue({ id: 'chat-1', lastInboundAt: new Date() });
    lastAt.mockResolvedValue(null);
    await expect(sendText()).rejects.toMatchObject({ status: 422 });
    expect(lastAt).toHaveBeenCalledWith('chat-1', 'phone-1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('as an answer in an open chat, with all clients shown', () => {
    const all = organizationScope('org-1');
    const answer = () =>
      whatsappService.reply(all, 'chat', { type: 'text', to: '910000000000', text: 'Hi' });
    const open = (customerId: string | null) => {
      const chat = {
        id: 'chat',
        customerId,
        waId: '919800000001',
        crmNumberId: '',
        lastMessageAt: new Date(),
        lastInboundAt: new Date(),
      };
      findById.mockResolvedValue(chat);
      findConversation.mockResolvedValue(chat);
    };
    const sentFrom = () => String(fetchMock.mock.calls[0]?.[0]).match(/v26.0\/([^/]+)\//)?.[1];

    it.each([
      ['the number they wrote to', 'client-1', 'phone-1b', 'phone-1b', '+91 1b'],
      ["the client's number when theirs is gone", 'client-2', 'old-number', 'phone-2', '+91 2'],
    ])('goes out from %s, and the page says so', async (_name, client, last, from, shown) => {
      open(client);
      lastNumber.mockResolvedValue(last);
      await answer();
      expect(sentFrom()).toBe(from);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).to).toBe('919800000001');
      await expect(whatsappService.getConversation(all, 'chat')).resolves.toMatchObject({
        replyNumber: shown,
      });
    });

    it("never goes out from a client's number in a chat without a client", async () => {
      open(null);
      lastNumber.mockResolvedValue('agency-number');
      agency.mockResolvedValue(null);
      await expect(answer()).rejects.toMatchObject({ status: 422 });
      expect(fetchMock).not.toHaveBeenCalled();

      agency.mockResolvedValue({
        phoneNumberId: 'agency-number',
        connection: { ...connect('agency-number', '', '+91 0'), customerId: null },
      });
      await answer();
      expect(sentFrom()).toBe('agency-number');
      expect(whatsappChatRepository.upsertConversation).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: null })
      );
    });

    it('is refused for a chat outside the scope', async () => {
      findById.mockResolvedValue(null);
      await expect(answer()).rejects.toMatchObject({ status: 404 });
    });
  });

  it.each([
    ['after 24 hours', { lastInboundAt: new Date(Date.now() - 25 * HOUR) }],
    ['to someone who never wrote', null],
  ])('is refused %s, before Meta is asked', async (_name, chat) => {
    findConversation.mockResolvedValue(chat);
    await expect(sendText()).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('who handles a WhatsApp chat', () => {
  const scope = organizationScope('org-1', 'client-1');
  const chat = {
    id: 'chat-1',
    customerId: 'client-1',
    crmNumberId: '',
    lastMessageAt: new Date(),
    lastInboundAt: null,
    assigneeId: 'user-1',
    assignee: { name: 'Asha' },
  };
  const member = (customerId: string, permissions: string[]) => ({
    name: 'Asha',
    role: 'MEMBER',
    clientMemberships: [{ customerId, permissions }],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    findById.mockResolvedValue(chat);
  });

  it('is someone with the inbox right on that client, or nobody', async () => {
    findUser.mockResolvedValue(member('client-1', ['inbox']));
    await expect(whatsappService.assign(scope, 'chat-1', 'user-1')).resolves.toMatchObject({
      assigneeId: 'user-1',
      assigneeName: 'Asha',
      clientId: 'client-1',
    });
    expect(setAssignee).toHaveBeenCalledWith(scope, 'chat-1', 'user-1');
    await whatsappService.assign(scope, 'chat-1', null);
    expect(setAssignee).toHaveBeenLastCalledWith(scope, 'chat-1', null);
  });

  it.each([
    ['without the right', member('client-1', ['view'])],
    ['of another client', member('client-2', ['inbox'])],
    ['from outside the workspace', null],
  ])('is nobody %s', async (_name, user) => {
    findUser.mockResolvedValue(user);
    await expect(whatsappService.assign(scope, 'chat-1', 'user-1')).rejects.toMatchObject({
      status: 400,
    });
    expect(setAssignee).not.toHaveBeenCalled();
  });

  it('cannot be set on a chat outside the scope', async () => {
    findById.mockResolvedValue(null);
    await expect(whatsappService.assign(scope, 'chat-1', null)).rejects.toMatchObject({
      status: 404,
    });
  });
});
