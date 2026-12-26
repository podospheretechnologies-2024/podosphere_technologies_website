import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

const isConfiguredForScope = vi.fn();
const send = vi.fn();
const listSentBy = vi.fn();
const findConversation = vi.fn();
const listActiveForInbound = vi.fn();

vi.mock('./whatsapp.service', () => ({
  whatsappService: {
    isConfiguredForScope: (...args: unknown[]) => isConfiguredForScope(...args),
    send: (...args: unknown[]) => send(...args),
  },
}));
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findConversation: (...args: unknown[]) => findConversation(...args),
    listSentBy: (...args: unknown[]) => listSentBy(...args),
  },
}));
vi.mock('./auto-reply.repository', () => ({
  autoReplyRepository: {
    listActiveForInbound: (...args: unknown[]) => listActiveForInbound(...args),
  },
}));

import { autoReplyService } from './auto-reply.service';

const inbound = {
  organizationId: 'org-1',
  customerId: null,
  waId: '919999000011',
  body: 'price',
  phoneNumberId: 'number-a',
};
const scope = { organizationId: 'org-1', customerIds: 'all' };

describe('autoReplyService.maybeReply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isConfiguredForScope.mockResolvedValue(true);
    findConversation.mockResolvedValue({ id: 'conv-1', optedOutAt: null });
    listSentBy.mockResolvedValue([]);
    listActiveForInbound.mockResolvedValue([
      {
        id: 'rule-1',
        matchType: 'keyword',
        pattern: 'price',
        caseSensitive: false,
        replyType: 'text',
        replyText: 'Price list',
        businessHoursEnabled: false,
      },
    ]);
  });

  it('answers from the number that received the message', async () => {
    expect(await autoReplyService.maybeReply(inbound)).toEqual({ matched: true, ruleId: 'rule-1' });
    expect(isConfiguredForScope).toHaveBeenCalledWith(scope, 'number-a');
    expect(send).toHaveBeenCalledWith(
      scope,
      { type: 'text', to: '919999000011', text: 'Price list' },
      expect.objectContaining({ fromPhoneNumberId: 'number-a' })
    );
  });

  it('stays quiet when that number is not connected', async () => {
    isConfiguredForScope.mockResolvedValue(false);
    expect(await autoReplyService.maybeReply(inbound)).toEqual({ matched: false });
    expect(send).not.toHaveBeenCalled();
  });

  it('stays quiet when the same reply just went out', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    listSentBy.mockResolvedValue([{ body: 'Price list', timestamp: new Date() }]);
    expect(await autoReplyService.maybeReply(inbound)).toEqual({ matched: false });
    expect(send).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
