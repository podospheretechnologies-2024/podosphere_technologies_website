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
        wabaId: 'waba-1',
        accessToken: 'encrypted',
      }),
    },
  },
}));
vi.mock('../podocrm/podocrm-whatsapp-sync.service', () => ({
  podoCrmWhatsAppSyncService: { echoOutbound: vi.fn() },
}));
const findConversation = vi.fn();
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findConversation: (...args: unknown[]) => findConversation(...args),
    upsertConversation: vi.fn().mockResolvedValue({ id: 'chat-1' }),
    createMessage: vi.fn().mockResolvedValue({ id: 'message-1' }),
  },
}));

import { organizationScope } from '@/shared/server/client-scope';
import { podoCrmWhatsAppSyncService } from '../podocrm/podocrm-whatsapp-sync.service';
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

  it.each([
    ['after 24 hours', { lastInboundAt: new Date(Date.now() - 25 * HOUR) }],
    ['to someone who never wrote', null],
  ])('is refused %s, before Meta is asked', async (_name, chat) => {
    findConversation.mockResolvedValue(chat);
    await expect(sendText()).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
