import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/crypto', () => ({ decrypt: (v: string) => v, encrypt: (v: string) => v }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'http://localhost' }) }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: { findFirst: vi.fn(async () => ({ id: 'client-a' })) },
    socialWhatsAppConnection: { findUnique: (...args: unknown[]) => connection(...args) },
  },
}));
const connection = vi.fn();
vi.mock('./podocrm-whatsapp-sync.repository', () => ({
  podoCrmWhatsAppSyncRepository: {
    findByOrganization: vi.fn(),
    findByPhoneNumberId: vi.fn(),
    setChatClient: vi.fn(async (_org: string, data: object) => ({ ...link, ...data })),
  },
}));
vi.mock('../whatsapp/whatsapp-chat.repository', () => ({
  whatsappChatRepository: {
    findMessageByWamid: vi.fn(),
    findConversationById: vi.fn(),
    upsertConversation: vi.fn(async () => ({ id: 'chat-1' })),
    claimMessage: vi.fn(async () => ({ message: { id: 'message-1' }, isNew: true })),
    createMessage: vi.fn(),
    raiseMessageStatus: vi.fn(),
    setOptedOut: vi.fn(),
    moveCrmChats: vi.fn(),
    adoptCrmChats: vi.fn(),
    addUnread: vi.fn(),
  },
}));
const freeLostAfterMove = vi.hoisted(() => vi.fn());
vi.mock('../assign/assign-release', () => ({ freeLostAfterMove }));
vi.mock('../assign/assign-engine', () => ({ assignNew: vi.fn() }));
vi.mock('../whatsapp/cod-reply.service', () => ({
  codReplyService: { record: vi.fn(async () => undefined) },
}));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({
  leadWhatsAppService: { onInbound: vi.fn() },
}));
vi.mock('../whatsapp/order-flow.repository', () => ({
  orderFlowRepository: { updateMessageStatusByWamid: vi.fn() },
}));
vi.mock('../ops-portal/portal-events.service', () => ({
  portalEvents: { whatsappReceived: vi.fn() },
}));

import { buildSignature } from '@/shared/lib/podo-signature';
import { organizationScope } from '@/shared/server/client-scope';
import { assignNew } from '../assign/assign-engine';
import { codReplyService } from '../whatsapp/cod-reply.service';
import { leadWhatsAppService } from '../whatsapp/lead-whatsapp.service';
import { whatsappChatRepository } from '../whatsapp/whatsapp-chat.repository';
import { podoCrmChatsService } from './podocrm-chats.service';
import { podoCrmWhatsAppSyncRepository } from './podocrm-whatsapp-sync.repository';
import { podoCrmWhatsAppSyncService } from './podocrm-whatsapp-sync.service';

const link = {
  organizationId: 'org-1',
  phoneNumberId: 'paired',
  podocrmBaseUrl: 'https://crm.test/api',
  podocrmCompanyId: '7',
  syncSecret: 'secret-1',
  linkedAt: new Date(),
  chatCustomerId: 'client-a' as string | null,
};
const chat = {
  id: 'chat-1',
  waId: '919800000001',
  customerId: 'client-a',
  crmNumberId: 'paired',
  lastInboundAt: new Date() as Date | null,
};
const syncRepo = vi.mocked(podoCrmWhatsAppSyncRepository);
const chatRepo = vi.mocked(whatsappChatRepository);
const fetchMock = vi.fn();
const scope = organizationScope('org-1', 'client-a');

function use(row: Partial<typeof link>) {
  syncRepo.findByOrganization.mockResolvedValue({ ...link, ...row } as never);
  syncRepo.findByPhoneNumberId.mockResolvedValue([{ ...link, ...row }] as never);
}

function signed(
  handler: (rawBody: string, signature: string) => Promise<unknown>,
  body: object,
  secret = 'secret-1'
) {
  const rawBody = JSON.stringify({ phone_number_id: 'paired', ...body });
  return handler(rawBody, buildSignature(secret, rawBody));
}

const inbound = (body: object = {}, secret?: string) =>
  signed(
    (raw, signature) => podoCrmChatsService.receiveInbound(raw, signature),
    { wamid: 'w-in', from: '+91 98000 00001', contact_name: 'Asha', text: 'Price?', ...body },
    secret
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  use({});
  connection.mockResolvedValue(null);
  chatRepo.findMessageByWamid.mockResolvedValue(null);
  chatRepo.findConversationById.mockResolvedValue(chat as never);
  fetchMock.mockImplementation(async () =>
    Response.json({ success: true, data: { wamid: 'w-out', sent_at: '2026-12-30T05:00:00.000Z' } })
  );
});

describe('a customer message from PodoCRM', () => {
  it("goes to the chosen client's inbox, in the chat of that number", async () => {
    await expect(inbound()).resolves.toEqual({ stored: true });
    expect(chatRepo.upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        customerId: 'client-a',
        waId: '919800000001',
        crmNumberId: 'paired',
        inbound: true,
      })
    );
    expect(leadWhatsAppService.onInbound).toHaveBeenCalledWith('org-1', '919800000001', 'client-a');
  });

  it('gets someone of the team, but not for a STOP', async () => {
    await inbound();
    expect(assignNew).toHaveBeenCalledTimes(1);
    await inbound({ text: 'STOP' });
    expect(assignNew).toHaveBeenCalledTimes(1);
  });

  it('is refused with a wrong secret, and while the chats are off', async () => {
    await expect(inbound({}, 'secret-2')).rejects.toMatchObject({ status: 401 });
    use({ chatCustomerId: null });
    await expect(inbound()).rejects.toMatchObject({ status: 410 });
    expect(chatRepo.upsertConversation).not.toHaveBeenCalled();
  });

  it('is no order answer on a number that sends no order messages', async () => {
    await inbound({ text: 'no' });
    expect(codReplyService.record).not.toHaveBeenCalled();
  });

  it('is asked for again when the order answer is lost, after everything else is done', async () => {
    connection.mockResolvedValue({ id: 'conn-1' });
    vi.mocked(codReplyService.record).mockRejectedValueOnce(new Error('db'));
    await expect(inbound({ text: 'no' })).rejects.toMatchObject({ status: 503 });
    expect(leadWhatsAppService.onInbound).toHaveBeenCalledOnce();
  });

  it('counts once when it comes twice, but a missed COD answer is still taken', async () => {
    connection.mockResolvedValue({ id: 'conn-1' });
    chatRepo.findMessageByWamid.mockResolvedValue({ conversationId: 'chat-1' } as never);
    chatRepo.claimMessage.mockResolvedValueOnce({ message: { id: 'm' }, isNew: false } as never);
    await expect(inbound()).resolves.toEqual({ stored: false });
    expect(chatRepo.upsertConversation).not.toHaveBeenCalled();
    expect(leadWhatsAppService.onInbound).not.toHaveBeenCalled();
    expect(chatRepo.addUnread).not.toHaveBeenCalled();
    expect(codReplyService.record).toHaveBeenCalledOnce();
  });

  it('shows a file without text as its kind, and STOP stops the automatic messages', async () => {
    await inbound({ type: 'document', text: '' });
    expect(chatRepo.claimMessage).toHaveBeenCalledWith(
      expect.objectContaining({ body: '[document]' })
    );
    await inbound({ text: 'Cancel' });
    await inbound({ text: 'Stop', pressed_button: true });
    expect(chatRepo.setOptedOut).not.toHaveBeenCalled();
    await inbound({ text: 'Stop.' });
    expect(chatRepo.setOptedOut).toHaveBeenCalledWith('chat-1', expect.any(Date));
  });
});

describe('a delivery status from PodoCRM', () => {
  const status = (body: object) =>
    signed((raw, signature) => podoCrmChatsService.receiveStatus(raw, signature), {
      wamid: 'w-out',
      status: 'delivered',
      ...body,
    });

  it('waits for its message for an hour', async () => {
    chatRepo.raiseMessageStatus.mockResolvedValue(false);
    await expect(status({})).rejects.toMatchObject({ status: 409 });
    await expect(status({ at: '2026-01-01T00:00:00Z' })).resolves.toEqual({ applied: false });
    chatRepo.raiseMessageStatus.mockResolvedValue(true);
    await expect(status({})).resolves.toEqual({ applied: true });
  });
});

describe('a reply written here', () => {
  const reply = () => podoCrmChatsService.reply(scope, 'chat-1', 'Rs 500', 'Surbhi');
  const answers = (status: number, body: object = {}) =>
    fetchMock.mockImplementation(async () => Response.json(body, { status }));

  it('goes out through PodoCRM and is stored once', async () => {
    await expect(reply()).resolves.toEqual({ messageId: 'w-out' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://crm.test/api/sync/whatsapp/send');
    expect(JSON.parse(init.body)).toMatchObject({
      phone_number_id: 'paired',
      to: '919800000001',
      text: 'Rs 500',
      sender: { product: 'podo_social', user_name: 'Surbhi' },
    });
    expect(chatRepo.createMessage).toHaveBeenCalledOnce();
    // PodoCRM's own report about it was faster.
    chatRepo.findMessageByWamid.mockResolvedValue({ conversationId: 'chat-1' } as never);
    await reply();
    expect(chatRepo.createMessage).toHaveBeenCalledOnce();
  });

  it('is not sent after 24 hours, nor on a number that is no longer linked', async () => {
    chatRepo.findConversationById.mockResolvedValueOnce({
      ...chat,
      lastInboundAt: new Date(Date.now() - 25 * 3_600_000),
    } as never);
    await expect(reply()).rejects.toMatchObject({ status: 422 });
    use({ phoneNumberId: 'another' });
    await expect(reply()).rejects.toMatchObject({ status: 422 });
    use({ chatCustomerId: null });
    await expect(reply()).rejects.toMatchObject({ status: 422 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says why PodoCRM did not send it, and warns when nobody knows', async () => {
    answers(422, { message: 'WhatsApp did not take this message', code: 'NOT_SENT' });
    await expect(reply()).rejects.toMatchObject({
      status: 422,
      message: 'WhatsApp did not take this message',
    });
    answers(502);
    await expect(reply()).rejects.toThrow(/could not confirm/);
    fetchMock.mockRejectedValue(new DOMException('late', 'TimeoutError'));
    await expect(reply()).rejects.toThrow(/could not confirm/);
    fetchMock.mockRejectedValue(new TypeError('x', { cause: { code: 'ECONNREFUSED' } }));
    await expect(reply()).rejects.toThrow(/nothing was sent/);
    expect(chatRepo.createMessage).not.toHaveBeenCalled();
  });
});

describe('whose inbox it is', () => {
  it('is saved only when PodoCRM took it, and moves the chats along', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 404 }));
    await expect(podoCrmChatsService.setChatClient('org-1', 'client-a')).rejects.toMatchObject({
      status: 422,
    });
    expect(syncRepo.setChatClient).not.toHaveBeenCalled();
    fetchMock.mockImplementation(async () =>
      Response.json({ data: { enabled: true, display_phone: '+91 90000 00000' } })
    );
    await expect(podoCrmChatsService.setChatClient('org-1', 'client-a')).resolves.toMatchObject({
      chatClientId: 'client-a',
      chatNumberPhone: '+91 90000 00000',
    });
    expect(chatRepo.moveCrmChats).toHaveBeenCalledWith('org-1', 'paired', 'client-a');
    expect(freeLostAfterMove.mock.calls.map(([, ...args]) => args)).toEqual([
      ['org-1', 'client-a'],
    ]);
  });

  it('can be switched off while PodoCRM is away', async () => {
    fetchMock.mockRejectedValue(new Error('away'));
    await podoCrmChatsService.setChatClient('org-1', null);
    expect(syncRepo.setChatClient).toHaveBeenCalledWith('org-1', { chatCustomerId: null });
  });
});

describe('what PodoCRM says it sent', () => {
  const echo = (body: object) =>
    signed((raw, signature) => podoCrmWhatsAppSyncService.ingestPartnerEcho(raw, signature), {
      wamid: 'w-out',
      to: '919800000001',
      type: 'text',
      text: 'Hi',
      ...body,
    });

  it('names who wrote it, in both forms, and takes a file without text', async () => {
    await echo({ sender: { product: 'podocrm', user_name: 'Priya' } });
    await echo({ sender: 'Ravi' });
    await echo({ sender: { product: 'podo_social', user_name: 'Surbhi' } });
    await echo({ type: 'image', text: null });
    expect(
      chatRepo.createMessage.mock.calls.map(([{ body, source, senderLabel }]) => [
        body,
        source,
        senderLabel,
      ])
    ).toEqual([
      ['Hi', 'podocrm', 'Priya'],
      ['Hi', 'podocrm', 'Ravi'],
      ['Hi', 'podosocial', 'Surbhi (PodoSocial)'],
      ['[image]', 'podocrm', 'PodoCRM'],
    ]);
  });

  it('goes to no inbox while none is chosen, unless the number is connected here', async () => {
    use({ chatCustomerId: null });
    await expect(echo({})).resolves.toEqual({ stored: false });
    connection.mockResolvedValue({ organizationId: 'org-2', customerId: 'client-c' });
    await expect(echo({})).resolves.toEqual({ stored: false });
    expect(chatRepo.upsertConversation).not.toHaveBeenCalled();
    connection.mockResolvedValue({ organizationId: 'org-1', customerId: 'client-b' });
    await expect(echo({})).resolves.toEqual({ stored: true });
    expect(chatRepo.upsertConversation).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'client-b', crmNumberId: undefined })
    );
  });
});
