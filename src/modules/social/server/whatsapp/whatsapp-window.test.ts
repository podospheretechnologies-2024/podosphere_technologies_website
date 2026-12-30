import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const findMessage = vi.fn();
const findCall = vi.fn();
const changeChats = vi.fn();
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    whatsAppMessage: { findFirst: (...args: unknown[]) => findMessage(...args) },
    whatsAppCall: {
      findFirst: ({ where }: { where: { direction: string } }) => findCall(where),
    },
    whatsAppConversation: { updateMany: (...args: unknown[]) => changeChats(...args) },
  },
}));

import { whatsappChatRepository as chats } from './whatsapp-chat.repository';
import { windowStart } from './whatsapp-window';

const at = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour));

describe('the 24-hour window', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    findMessage.mockResolvedValue(null);
    findCall.mockResolvedValue(null);
  });

  it('counts from the last message or the last call', () => {
    expect(windowStart({ lastInboundAt: null, lastCallAt: null })).toBeNull();
    expect(windowStart({ lastInboundAt: at(1), lastCallAt: null })).toEqual(at(1));
    expect(windowStart({ lastInboundAt: null, lastCallAt: at(2) })).toEqual(at(2));
    expect(windowStart({ lastInboundAt: at(3), lastCallAt: at(2) })).toEqual(at(3));
  });

  it('of one number: their messages, their calls, and our calls that they took', async () => {
    expect(await chats.lastInboundAt('chat-1', 'number-1')).toBeNull();
    findMessage.mockResolvedValue({ timestamp: at(1) });
    findCall.mockImplementation(async ({ direction }) =>
      direction === 'inbound' ? { startedAt: at(3) } : { answeredAt: at(2) }
    );
    expect(await chats.lastInboundAt('chat-1', 'number-1')).toEqual(at(3));
    expect(findCall.mock.calls.map(([where]) => where)).toContainEqual({
      conversationId: 'chat-1',
      phoneNumberId: 'number-1',
      direction: 'outbound',
      answeredAt: { not: null },
    });
    findCall.mockImplementation(async ({ direction }) =>
      direction === 'inbound' ? null : { answeredAt: at(4) }
    );
    expect(await chats.lastInboundAt('chat-1', 'number-1')).toEqual(at(4));
  });

  it('an answer goes out from the number that they called last', async () => {
    findMessage.mockResolvedValue({ phoneNumberId: 'written-to', timestamp: at(2) });
    expect(await chats.lastInboundNumber('chat-1')).toBe('written-to');
    findCall.mockResolvedValue({ phoneNumberId: 'called', startedAt: at(1) });
    expect(await chats.lastInboundNumber('chat-1')).toBe('written-to');
    findCall.mockResolvedValue({ phoneNumberId: 'called', startedAt: at(3) });
    expect(await chats.lastInboundNumber('chat-1')).toBe('called');
  });

  it('an older event that comes late does not move it back', async () => {
    await chats.opensWindow('chat-1', at(5));
    expect(changeChats).toHaveBeenCalledWith({
      where: { id: 'chat-1', OR: [{ lastCallAt: null }, { lastCallAt: { lt: at(5) } }] },
      data: { lastCallAt: at(5) },
    });
  });
});
