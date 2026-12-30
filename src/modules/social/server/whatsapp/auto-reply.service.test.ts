import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

const isConfiguredForScope = vi.fn();
const send = vi.fn();
const listSentBy = vi.fn();
const findConversation = vi.fn();
const listActiveForInbound = vi.fn();
const findClient = vi.fn();
const findRule = vi.fn();
const create = vi.fn();
const assignClient = vi.fn();

vi.mock('./whatsapp.service', () => ({
  whatsappService: {
    isConfiguredForScope: (...args: unknown[]) => isConfiguredForScope(...args),
    send: (...args: unknown[]) => send(...args),
  },
}));
vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findConversation: (...args: unknown[]) => findConversation(...args),
    hasOptedOut: async () => false,
    listSentBy: (...args: unknown[]) => listSentBy(...args),
  },
}));
vi.mock('./auto-reply.repository', () => ({
  autoReplyRepository: {
    listActiveForInbound: (...args: unknown[]) => listActiveForInbound(...args),
    findClient: (...args: unknown[]) => findClient(...args),
    findById: (...args: unknown[]) => findRule(...args),
    create: (...args: unknown[]) => create(...args),
    assignClient: (...args: unknown[]) => assignClient(...args),
  },
}));

import { saveWhatsAppAutoReplySchema } from './auto-reply.schema';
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

  it('answers for a client only while the switch of that client is on', async () => {
    const forClient = { ...inbound, customerId: 'client-1' };
    findClient.mockResolvedValue({ id: 'client-1', name: 'A', whatsappAutoReplyEnabled: false });
    expect(await autoReplyService.maybeReply(forClient)).toEqual({ matched: false });
    expect(send).not.toHaveBeenCalled();

    findClient.mockResolvedValue({ id: 'client-1', name: 'A', whatsappAutoReplyEnabled: true });
    expect(await autoReplyService.maybeReply(forClient)).toMatchObject({ matched: true });
    expect(findClient).toHaveBeenLastCalledWith('org-1', 'client-1');
    expect(listActiveForInbound).toHaveBeenLastCalledWith('org-1', 'client-1');
  });

  it('leaves a message that arrives more than a day late to the team', async () => {
    const sentAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    expect(await autoReplyService.maybeReply({ ...inbound, sentAt })).toEqual({ matched: false });
    expect(send).not.toHaveBeenCalled();
  });
});

const body = {
  name: 'Price',
  matchType: 'keyword',
  pattern: 'price',
  replyType: 'text',
  replyText: 'Price list',
};

describe('the client of a rule', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(['all', 'unassigned'] as const)('has to be picked first (%s)', async (customerIds) => {
    const rule = saveWhatsAppAutoReplySchema.parse(body);
    await expect(
      autoReplyService.create({ organizationId: 'org-1', customerIds }, rule)
    ).rejects.toMatchObject({ status: 400 });
    expect(create).not.toHaveBeenCalled();
  });

  it('is given once, and only within the workspace', async () => {
    const all = { organizationId: 'org-1', customerIds: 'all' } as const;
    findRule.mockResolvedValue({ id: 'rule-1', customerId: 'client-2' });
    await expect(autoReplyService.assign(all, 'rule-1', 'client-1')).rejects.toMatchObject({
      status: 400,
    });
    findRule.mockResolvedValue({ id: 'rule-1', customerId: null });
    findClient.mockResolvedValue(null);
    await expect(autoReplyService.assign(all, 'rule-1', 'client-9')).rejects.toMatchObject({
      status: 404,
    });
    expect(assignClient).not.toHaveBeenCalled();
  });
});

describe('business hours of a rule', () => {
  const hours = {
    ...body,
    businessHoursEnabled: true,
    businessHoursStart: '10:00',
    businessHoursEnd: '18:00',
    businessHoursTimezone: 'Asia/Kolkata',
    businessHoursDays: [1, 2],
  };

  it('need a real time zone and at least one day', () => {
    expect(saveWhatsAppAutoReplySchema.safeParse(hours).success).toBe(true);
    const message = (over: object) =>
      saveWhatsAppAutoReplySchema.safeParse({ ...hours, ...over }).error?.issues[0].message;
    expect(message({ businessHoursTimezone: 'India' })).toMatch(/Unknown time zone/);
    expect(message({ businessHoursDays: [] })).toBe('Pick at least one day');
    expect(message({ businessHoursEnabled: false, businessHoursDays: [] })).toBeUndefined();
  });
});
