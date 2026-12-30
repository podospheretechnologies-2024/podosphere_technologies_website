import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
const repository = vi.hoisted(() => ({
  listConversations: vi.fn(),
  lastMessage: vi.fn(),
}));
vi.mock('./whatsapp-chat.repository', () => ({ whatsappChatRepository: repository }));

import { CALL_PREVIEW } from '../../config/whatsapp-calls';
import { whatsappService } from './whatsapp.service';

const scope = { organizationId: 'org-1', customerIds: ['client-a'] };
const at = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour));
const chat = (id: string, lastPreview: string, hour: number, unread = 0, calls = 0) => ({
  id,
  waId: '10000000001',
  crmNumberId: '',
  lastPreview,
  lastMessageAt: at(hour),
  lastInboundAt: null,
  lastCallAt: null,
  unreadCount: unread,
  unreadCalls: calls,
});

beforeEach(() => {
  vi.clearAllMocks();
  repository.listConversations.mockResolvedValue([
    chat('missed', CALL_PREVIEW.missed, 9, 3, 2),
    chat('only-calls', CALL_PREVIEW.incoming, 8, 1, 1),
    chat('talks', 'Hello', 7, 1),
  ]);
  repository.lastMessage.mockImplementation(async (id: string) =>
    id === 'missed' ? { body: 'What does it cost?', timestamp: at(5) } : null
  );
});

it('the client portal shows no trace of calls', async () => {
  const rows = await whatsappService.listConversations(scope, { ownOnly: true });
  expect(rows).toMatchObject([
    { id: 'talks', lastPreview: 'Hello', unreadCount: 1 },
    {
      id: 'missed',
      lastPreview: 'What does it cost?',
      lastMessageAt: at(5).toISOString(),
      unreadCount: 1,
    },
  ]);
  // Only chats that end with a call are looked up.
  expect(repository.lastMessage.mock.calls).toEqual([['missed'], ['only-calls']]);
});

it('the team sees them', async () => {
  const rows = await whatsappService.listConversations(scope);
  expect(rows.map(({ lastPreview }) => lastPreview)).toEqual([
    CALL_PREVIEW.missed,
    CALL_PREVIEW.incoming,
    'Hello',
  ]);
  expect(rows[0].unreadCount).toBe(3);
  expect(repository.lastMessage).not.toHaveBeenCalled();
});
