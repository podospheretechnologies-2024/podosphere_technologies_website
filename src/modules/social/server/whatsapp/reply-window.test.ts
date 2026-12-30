import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../podocrm/crm-chat-link', () => ({ crmChatLink: async () => null }));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: () => 'token-1' }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialWhatsAppConnection: {
      findFirst: vi.fn().mockResolvedValue({
        phoneNumberId: 'phone-1',
        customerId: 'client-1',
        wabaId: 'waba-1',
        accessToken: 'encrypted',
      }),
    },
    user: { findFirst: (...args: unknown[]) => findUser(...args) },
  },
}));
const findUser = vi.fn();
vi.mock('../podocrm/podocrm-whatsapp-sync.service', () => ({
  podoCrmWhatsAppSyncService: { echoOutbound: vi.fn() },
}));
const findConversation = vi.fn();
const findById = vi.fn();
const setAssignee = vi.fn();
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findClientChat: (...args: unknown[]) => findConversation(...args),
    findConversationById: (...args: unknown[]) => findById(...args),
    lastInboundNumber: async () => 'phone-1',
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
    await whatsappService.send(organizationScope('org-1'), { type: 'text', to: '919800000001', text: 'Hi' });
    expect(findConversation).toHaveBeenCalledWith('org-1', '919800000001', 'client-1', undefined);
    expect(whatsappChatRepository.upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'client-1' })
    );
  });

  it("answers an open chat from its own client's number while all clients are shown", async () => {
    const all = organizationScope('org-1');
    findById.mockResolvedValueOnce({ id: 'chat-2', customerId: 'client-2' });
    await expect(whatsappService.replyFrom(all, 'chat-2')).resolves.toEqual({
      scope: organizationScope('org-1', 'client-2'),
    });
    findById.mockResolvedValueOnce({ id: 'chat-3', customerId: null });
    await expect(whatsappService.replyFrom(all, 'chat-3')).resolves.toEqual({
      scope: all,
      fromPhoneNumberId: 'phone-1',
    });
    findById.mockResolvedValueOnce(null);
    await expect(whatsappService.replyFrom(all, 'chat-4')).rejects.toMatchObject({ status: 404 });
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
    await expect(whatsappService.assign(scope, 'chat-1', null)).rejects.toMatchObject({ status: 404 });
  });
});
