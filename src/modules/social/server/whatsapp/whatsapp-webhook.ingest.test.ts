import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../podocrm/crm-chat-link', () => ({
  crmChatLink: (...args: unknown[]) => crmChatLink(...args),
}));
const crmChatLink = vi.fn();
const findMessageByWamid = vi.fn();

const env: Record<string, string | undefined> = {
  WHATSAPP_PHONE_NUMBER_ID: 'env-phone-number-id',
  META_APP_SECRET: 'test-secret',
  META_WEBHOOK_VERIFY_TOKEN: 'verify',
};

vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => env,
}));

const findUniqueConnection = vi.fn();
const findFirstConversation = vi.fn();
const findFirstOrganization = vi.fn();
const findFirstUser = vi.fn();
const updateConversation = vi.fn();

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialWhatsAppConnection: {
      findUnique: (...args: unknown[]) => findUniqueConnection(...args),
    },
    whatsAppConversation: {
      findFirst: (...args: unknown[]) => findFirstConversation(...args),
      update: (...args: unknown[]) => updateConversation(...args),
    },
    user: { findFirst: (...args: unknown[]) => findFirstUser(...args) },
    organization: {
      findFirst: (...args: unknown[]) => findFirstOrganization(...args),
    },
  },
}));

const upsertConversation = vi.fn();
const createMessage = vi.fn();
const claimMessage = vi.fn();
const maybeReply = vi.fn();
const updateMessageStatus = vi.fn();

vi.mock('./whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    upsertConversation: (...args: unknown[]) => upsertConversation(...args),
    createMessage: (...args: unknown[]) => createMessage(...args),
    claimMessage: (...args: unknown[]) => claimMessage(...args),
    findMessageByWamid: (...args: unknown[]) => findMessageByWamid(...args),
    setOptedOut: vi.fn(),
    addUnread: vi.fn(),
    updateMessageStatus: (...args: unknown[]) => updateMessageStatus(...args),
  },
}));

vi.mock('./auto-reply.service', () => ({
  autoReplyService: { maybeReply: (...args: unknown[]) => maybeReply(...args) },
}));

vi.mock('./lead-whatsapp.service', () => ({
  leadWhatsAppService: {
    onInbound: vi.fn().mockResolvedValue(undefined),
    onAdChat: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('./order-flow.repository', () => ({
  orderFlowRepository: {
    updateMessageStatusByWamid: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../ops-portal/portal-events.service', () => ({
  portalEvents: { whatsappReceived: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('../podocrm/podocrm-whatsapp-sync.service', () => ({
  podoCrmWhatsAppSyncService: {
    relayStatus: vi.fn().mockResolvedValue(undefined),
  },
}));

const assignNew = vi.fn();
vi.mock('../assign/assign-engine', () => ({
  assignNew: (...args: unknown[]) => assignNew(...args),
}));

vi.mock('./meta-webhook-signature', () => ({
  verifyMetaHubSignature: vi.fn(),
}));

import { codReplyService } from './cod-reply.service';
import { leadWhatsAppService } from './lead-whatsapp.service';
import { webhookPartFor, whatsappWebhookService } from './whatsapp-webhook.service';

function inboundPayload(body: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'phone-of-client' },
              messages: [
                {
                  from: '919999000011',
                  id: 'wamid.in-1',
                  timestamp: '1700000000',
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe('whatsappWebhookService.ingest phone_number_id gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.WHATSAPP_PHONE_NUMBER_ID = 'env-phone-number-id';
    findFirstConversation.mockResolvedValue(null);
    findFirstOrganization.mockResolvedValue({ id: 'org-fallback' });
    upsertConversation.mockResolvedValue({ id: 'conv-1', adSourceId: null });
    createMessage.mockResolvedValue({ id: 'msg-1' });
    claimMessage.mockResolvedValue({ message: { id: 'msg-1' }, isNew: true });
    updateMessageStatus.mockResolvedValue({ count: 1 });
  });

  it('stores an inbound message when phone_number_id is not the env id but has a connection row', async () => {
    const embeddedPhoneNumberId = '1198471690026354';
    findUniqueConnection.mockResolvedValue({
      organizationId: 'org-embedded',
      customerId: 'client-1',
    });

    const result = await whatsappWebhookService.ingest({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  phone_number_id: embeddedPhoneNumberId,
                  display_phone_number: '9119127859',
                },
                contacts: [{ wa_id: '919999000011', profile: { name: 'Customer' } }],
                messages: [
                  {
                    from: '919999000011',
                    id: 'wamid.embedded-inbound-1',
                    timestamp: '1700000000',
                    type: 'text',
                    text: { body: 'Heyyy' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(result).toEqual({ stored: 1 });
    expect(findUniqueConnection).toHaveBeenCalledWith({
      where: { phoneNumberId: embeddedPhoneNumberId },
      select: { organizationId: true, customerId: true },
    });
    expect(upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-embedded',
        customerId: 'client-1',
        waId: '919999000011',
        preview: 'Heyyy',
        inbound: true,
      })
    );
    expect(claimMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-embedded',
        conversationId: 'conv-1',
        wamid: 'wamid.embedded-inbound-1',
        direction: 'inbound',
        body: 'Heyyy',
        status: 'received',
      })
    );
  });

  it('skips webhooks for an unknown phone_number_id and does not store', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    findUniqueConnection.mockResolvedValue(null);

    const result = await whatsappWebhookService.ingest({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'unknown-phone-id' },
                messages: [
                  {
                    from: '919999000011',
                    id: 'wamid.skip-1',
                    timestamp: '1700000000',
                    type: 'text',
                    text: { body: 'Nope' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(result).toEqual({ stored: 0 });
    expect(claimMessage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      '[whatsapp] ignoring webhook for unknown phone_number_id=unknown-phone-id'
    );
    warn.mockRestore();
  });

  it('updates outbound message status to failed when Meta reports a status webhook', async () => {
    findUniqueConnection.mockResolvedValue({
      organizationId: 'org-embedded',
      customerId: null,
    });

    const result = await whatsappWebhookService.ingest({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1198471690026354' },
                statuses: [
                  {
                    id: 'wamid.outbound-1',
                    status: 'failed',
                    timestamp: '1700000100',
                    recipient_id: '919999000011',
                    errors: [{ code: 131047, title: 'Re-engagement message' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(result).toEqual({ stored: 0 });
    expect(updateMessageStatus).toHaveBeenCalledWith('wamid.outbound-1', 'failed');
  });
});

describe('whatsappWebhookService.ingest redelivery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findUniqueConnection.mockResolvedValue({ organizationId: 'org-1', customerId: 'client-1' });
    upsertConversation.mockResolvedValue({ id: 'conv-1', adSourceId: null });
    maybeReply.mockResolvedValue({ matched: false });
  });

  it('answers a new message only after it was stored, from the number that got it', async () => {
    claimMessage.mockResolvedValue({ message: { id: 'msg-1' }, isNew: true });

    await whatsappWebhookService.ingest(inboundPayload('price'));

    expect(maybeReply).toHaveBeenCalledTimes(1);
    expect(maybeReply).toHaveBeenCalledWith(
      expect.objectContaining({ waId: '919999000011', phoneNumberId: 'phone-of-client' })
    );
    expect(claimMessage.mock.invocationCallOrder[0]).toBeLessThan(
      maybeReply.mock.invocationCallOrder[0]
    );
  });

  it("stops the follow-ups of that number's client only", async () => {
    claimMessage.mockResolvedValue({ message: { id: 'msg-1' }, isNew: true });
    await whatsappWebhookService.ingest(inboundPayload('price'));
    expect(leadWhatsAppService.onInbound).toHaveBeenCalledWith('org-1', '919999000011', 'client-1');
  });

  it("files a message to the server's own number with no client, whoever they also write to", async () => {
    findUniqueConnection.mockResolvedValue(null);
    env.WHATSAPP_PHONE_NUMBER_ID = 'phone-of-client';
    findFirstConversation.mockResolvedValue({ organizationId: 'org-9', customerId: 'client-9' });
    claimMessage.mockResolvedValue({ message: { id: 'msg-1' }, isNew: false });
    for (const [operator, organizationId] of [
      [{ organizationId: 'org-1' }, 'org-1'],
      [null, 'org-9'],
    ] as const) {
      findFirstUser.mockResolvedValue(operator);
      await whatsappWebhookService.ingest(inboundPayload('price'));
      expect(upsertConversation).toHaveBeenLastCalledWith(
        expect.objectContaining({ organizationId, customerId: null })
      );
    }
    env.WHATSAPP_PHONE_NUMBER_ID = 'env-phone-number-id';
    findFirstConversation.mockResolvedValue(null);
  });

  it('does not answer or notify again when Meta delivers the same message twice', async () => {
    claimMessage.mockResolvedValue({ message: { id: 'msg-1' }, isNew: false });

    await whatsappWebhookService.ingest(inboundPayload('price'));

    expect(maybeReply).not.toHaveBeenCalled();
    expect(leadWhatsAppService.onInbound).not.toHaveBeenCalled();
  });
});

describe('whatsappWebhookService.ingest without a phone number', () => {
  const USER_ID = 'US.13491208655302741918';

  /** Meta's payload for a person with a username: no wa_id, no from. */
  function usernamePayload(message: Record<string, unknown> = {}, field = 'messages') {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field,
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '15550783881',
                  phone_number_id: 'phone-of-client',
                },
                contacts: [
                  { profile: { name: 'Sheena Nelson', username: 'sheena' }, user_id: USER_ID },
                ],
                [field]: [
                  {
                    from_user_id: USER_ID,
                    id: 'wamid.no-phone-1',
                    timestamp: '1700000000',
                    type: 'text',
                    text: { body: 'price' },
                    ...message,
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    findUniqueConnection.mockResolvedValue({ organizationId: 'org-1', customerId: 'client-1' });
    upsertConversation.mockResolvedValue({ id: 'conv-1', adSourceId: null });
    claimMessage.mockResolvedValue({ message: { id: 'msg-1' }, isNew: true });
    maybeReply.mockResolvedValue({ matched: false });
  });

  it('saves the message under the user id and sends no automatic answer', async () => {
    expect(await whatsappWebhookService.ingest(usernamePayload())).toEqual({ stored: 1 });

    expect(upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ waId: USER_ID, contactName: 'Sheena Nelson', preview: 'price' })
    );
    expect(claimMessage).toHaveBeenCalledWith(
      expect.objectContaining({ wamid: 'wamid.no-phone-1', body: 'price' })
    );
    expect(maybeReply).toHaveBeenCalledWith(expect.objectContaining({ skip: true }));
  });

  it('still uses the phone number when Meta sends both', async () => {
    await whatsappWebhookService.ingest(usernamePayload({ from: '919999000011' }));

    expect(upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ waId: '919999000011' })
    );
    expect(maybeReply).toHaveBeenCalledWith(expect.objectContaining({ skip: false }));
  });

  it('saves the copy of a message another app sent to a person without a number', async () => {
    const payload = usernamePayload({ to_user_id: USER_ID }, 'message_echoes');

    expect(await whatsappWebhookService.ingest(payload)).toEqual({ stored: 1 });
    expect(upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ waId: USER_ID, inbound: false })
    );
  });

  it('logs a message with no id at all and goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const payload = usernamePayload({ from_user_id: undefined });
    payload.entry.push(...(inboundPayload('hello').entry as never[]));

    expect(await whatsappWebhookService.ingest(payload)).toEqual({ stored: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('wamid.no-phone-1'));
    warn.mockRestore();
  });

  it('takes a status without recipient_id', async () => {
    const payload = usernamePayload();
    Object.assign(payload.entry[0].changes[0].value, {
      messages: undefined,
      statuses: [{ id: 'wamid.out-1', status: 'delivered', recipient_user_id: USER_ID }],
    });

    expect(await whatsappWebhookService.ingest(payload)).toEqual({ stored: 0 });
    expect(updateMessageStatus).toHaveBeenCalledWith('wamid.out-1', 'delivered');
  });
});

describe('whatsappWebhookService.assertSignature without META_APP_SECRET', () => {
  afterEach(() => {
    env.META_APP_SECRET = 'test-secret';
    env.NODE_ENV = undefined;
  });

  it('rejects in production and accepts in development', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    env.META_APP_SECRET = undefined;
    env.NODE_ENV = 'production';
    expect(() => whatsappWebhookService.assertSignature('{}', null)).toThrow(
      'META_APP_SECRET is not set'
    );
    env.NODE_ENV = 'development';
    expect(() => whatsappWebhookService.assertSignature('{}', null)).not.toThrow();
    error.mockRestore();
  });
});

describe('a number whose chats PodoCRM brings', () => {
  it('stores the message for the chosen client, and leaves answers and leads to PodoCRM', async () => {
    vi.clearAllMocks();
    findUniqueConnection.mockResolvedValue({ organizationId: 'org-1', customerId: 'other-client' });
    crmChatLink.mockResolvedValue({
      organizationId: 'org-1',
      customerId: 'client-a',
      crmNumberId: 'env-phone-number-id',
    });
    findMessageByWamid.mockResolvedValue(null);
    upsertConversation.mockResolvedValue({ id: 'chat-1', adSourceId: null });
    claimMessage.mockResolvedValue({ message: { id: 'm-1' }, isNew: true });
    const payload = inboundPayload('Price?');
    Object.assign(payload.entry[0].changes[0].value.messages[0], {
      referral: { source_id: 'ad-1' },
    });
    await whatsappWebhookService.ingest(payload as never);
    expect(upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'client-a', crmNumberId: 'env-phone-number-id' })
    );
    expect(maybeReply).toHaveBeenCalledWith(expect.objectContaining({ skip: true }));
    expect(leadWhatsAppService.onAdChat).not.toHaveBeenCalled();

    // PodoCRM was faster: the chat does not count it as unread a second time.
    findMessageByWamid.mockResolvedValue({ conversationId: 'chat-1' });
    claimMessage.mockResolvedValue({ message: { id: 'm-1' }, isNew: false });
    await whatsappWebhookService.ingest(payload as never);
    expect(upsertConversation).toHaveBeenCalledOnce();
    crmChatLink.mockReset();
  });
});

describe('an answer to "may we call you"', () => {
  const record = vi.spyOn(codReplyService, 'record');
  const arrives = (reply: Record<string, string>) => {
    const payload = inboundPayload('');
    Object.assign(payload.entry[0].changes[0].value.messages[0], {
      type: 'interactive',
      text: undefined,
      interactive: { type: 'call_permission_reply', call_permission_reply: reply },
    });
    return whatsappWebhookService.ingest(payload as never);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    findUniqueConnection.mockResolvedValue({ organizationId: 'org-1', customerId: 'client-1' });
    upsertConversation.mockResolvedValue({ id: 'chat-1', adSourceId: null });
    claimMessage.mockResolvedValue({ message: { id: 'm-1' }, isNew: true });
    record.mockResolvedValue(undefined);
  });

  it.each([
    ['accept', 'Allowed calls'],
    ['reject', 'Did not allow calls'],
  ])('%s is in the chat, and nothing answers it by itself', async (response, preview) => {
    await arrives({ response, response_source: 'user_action' });
    expect(upsertConversation).toHaveBeenCalledWith(expect.objectContaining({ preview }));
    expect(maybeReply).toHaveBeenCalledWith(expect.objectContaining({ skip: true }));
    expect(record).not.toHaveBeenCalled();
    expect(assignNew).not.toHaveBeenCalled();
  });

  it('that Meta gives by itself, because they called, is no message', async () => {
    await arrives({ response: 'accept', response_source: 'automatic' });
    expect(claimMessage).not.toHaveBeenCalled();
    expect(upsertConversation).not.toHaveBeenCalled();
  });
});

describe('the part of a webhook that PodoCRM gets', () => {
  const change = (number: string | null, field = 'messages') => ({
    field,
    value: number ? { metadata: { phone_number_id: number } } : {},
  });
  const payload = (...entry: { id: string; changes: ReturnType<typeof change>[] }[]) => ({
    object: 'whatsapp_business_account',
    entry,
  });
  const part = (body: ReturnType<typeof payload>) =>
    webhookPartFor(body, 'paired', new Set(['waba-1']));

  it('is only what belongs to the paired number', () => {
    expect(part(payload({ id: 'waba-1', changes: [change('paired')] }))?.whole).toBe(true);
    expect(part(payload({ id: 'waba-1', changes: [change('other')] }))).toBeNull();
    expect(part(payload({ id: 'waba-2', changes: [change(null, 'account_update')] }))).toBeNull();
    const mixed = part(
      payload(
        {
          id: 'waba-1',
          changes: [change('other'), change('paired'), change(null, 'account_update')],
        },
        { id: 'waba-2', changes: [change('other')] }
      )
    );
    expect(mixed?.whole).toBe(false);
    expect(mixed?.payload.entry).toEqual([
      { id: 'waba-1', changes: [change('paired'), change(null, 'account_update')] },
    ]);
  });
});
