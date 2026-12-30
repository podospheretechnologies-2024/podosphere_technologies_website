import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0' }) }));

const threadFindFirst = vi.fn();
const threadUpdate = vi.fn();
const userFindFirst = vi.fn();
const messageCreate = vi.fn();
const settingsFindFirst = vi.fn();

const instagram = {
  id: 'int-ig',
  organizationId: 'org-1',
  customerId: 'client-1',
  providerIdentifier: 'instagram',
  internalId: 'ig-1',
  additionalSettings: { facebookPageId: 'page-1' },
};
const page = { ...instagram, id: 'int-fb', providerIdentifier: 'facebook', internalId: 'page-1' };
let connected: (typeof instagram)[] = [];
const integrationFindFirst = vi.fn(
  async ({ where }: { where: { providerIdentifier: string; internalId: string } }) =>
    connected.find(
      (row) =>
        row.providerIdentifier === where.providerIdentifier && row.internalId === where.internalId
    ) ?? null
);

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: {
      findFirst: (a: { where: { providerIdentifier: string; internalId: string } }) =>
        integrationFindFirst(a),
    },
    socialInboxThread: {
      findFirst: (...a: unknown[]) => threadFindFirst(...a),
      update: (...a: unknown[]) => threadUpdate(...a),
    },
    user: { findFirst: (...a: unknown[]) => userFindFirst(...a) },
    socialInboxMessage: { create: (...a: unknown[]) => messageCreate(...a) },
    socialInboxAutoSettings: { findFirst: (...a: unknown[]) => settingsFindFirst(...a) },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn(async (row: { id: string }) => `token-${row.id}`) },
}));
const markRefreshNeeded = vi.fn(async () => undefined);
vi.mock('../integrations/integration.repository', () => ({
  integrationRepository: { markRefreshNeeded: (...a: unknown[]) => markRefreshNeeded(...(a as [])) },
}));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));

import { organizationScope } from '@/shared/server/client-scope';
import { inboxService } from './inbox.service';

const scope = organizationScope('org-1', 'client-1');
const fetchMock = vi.fn();
const HOUR = 3_600_000;
const inbound = (kind: 'comment' | 'dm', externalId: string, hoursAgo: number) => ({
  id: externalId,
  direction: 'inbound',
  kind,
  externalId,
  body: 'Hi',
  sentBy: null,
  senderName: null,
  hiddenAt: null,
  createdAt: new Date(Date.now() - hoursAgo * HOUR),
});
const chat = (messages: object[], over = {}) => ({
  id: 'thread-1',
  organizationId: 'org-1',
  customerId: 'client-1',
  platform: 'instagram',
  kind: 'comment',
  channelInternalId: 'ig-1',
  externalId: 'person-1',
  contactName: 'asha',
  lastPreview: 'Hi',
  lastMessageAt: new Date(),
  assigneeId: null,
  slaDueAt: null,
  firstResponseAt: null,
  closedAt: null,
  messages,
  notes: [],
  ...over,
});
function sentRequest(index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as [URL, RequestInit];
  return {
    path: url.pathname,
    body: JSON.parse(String(init.body)) as Record<string, unknown>,
    token: (init.headers as Record<string, string>).Authorization,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  connected = [instagram, page];
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ id: 'out-1', message_id: 'out-1' }))
  );
  vi.stubGlobal('fetch', fetchMock);
  settingsFindFirst.mockResolvedValue(null);
  messageCreate.mockImplementation(async ({ data }) => ({
    id: 'm',
    createdAt: new Date(),
    ...data,
  }));
  threadUpdate.mockImplementation(async ({ data }) => ({ ...chat([]), ...data, labels: [] }));
});
afterEach(() => vi.unstubAllGlobals());

describe('inboxService.reply', () => {
  it('answers under the comment by default', async () => {
    threadFindFirst.mockResolvedValue(chat([inbound('comment', 'c-1', 1)]));
    await inboxService.reply(scope, 'thread-1', 'Thanks!', { senderName: 'Ravi' });
    expect(sentRequest()).toMatchObject({
      path: '/v26.0/c-1/replies',
      body: { message: 'Thanks!' },
      token: 'Bearer token-int-ig',
    });
    expect(messageCreate.mock.calls[0][0].data).toMatchObject({
      kind: 'comment',
      sentBy: 'team',
      senderName: 'Ravi',
    });
  });

  it('writes no private message to the person of a colleague, for whoever sees only their own', async () => {
    const restricted = [{ customerId: 'client-1', seeUnassigned: false }];
    const limited = { ...scope, viewer: { userId: 'me', restricted } };
    threadFindFirst.mockResolvedValue(
      chat([inbound('comment', 'c-1', 1)], { assigneeId: 'colleague' })
    );
    await expect(inboxService.reply(limited, 'thread-1', 'Hi', { as: 'dm' })).rejects.toMatchObject(
      { status: 403 }
    );
    await expect(
      inboxService.updateThread(limited, 'thread-1', { assigneeId: 'me' })
    ).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).not.toHaveBeenCalled();
    // The public answer is for everyone, and so is the rest without the switch.
    await inboxService.reply(limited, 'thread-1', 'Thanks!');
    await inboxService.reply(scope, 'thread-1', 'Hi', { as: 'dm' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('says not found when a chat went to someone else in between', async () => {
    threadFindFirst.mockResolvedValue(chat([]));
    threadUpdate.mockRejectedValue(Object.assign(new Error('gone'), { code: 'P2025' }));
    await expect(
      inboxService.updateThread(scope, 'thread-1', { status: 'closed' })
    ).rejects.toMatchObject({ status: 404 });
  });

  it('sends a private message on the comment through the Page, with the Page connection', async () => {
    threadFindFirst.mockResolvedValue(chat([inbound('comment', 'c-1', 1)]));
    await inboxService.reply(scope, 'thread-1', 'Details here', { as: 'dm' });
    expect(sentRequest()).toEqual({
      path: '/v26.0/page-1/messages',
      body: { recipient: { comment_id: 'c-1' }, message: { text: 'Details here' } },
      token: 'Bearer token-int-fb',
    });
    // Only a Page of the same organization and client may lend its token.
    expect(integrationFindFirst.mock.calls.at(-1)?.[0].where).toMatchObject({
      organizationId: 'org-1',
      customerId: 'client-1',
      providerIdentifier: 'facebook',
    });
  });

  it('falls back to the Instagram connection when the Page is not connected', async () => {
    connected = [instagram];
    threadFindFirst.mockResolvedValue(chat([inbound('comment', 'c-1', 1)]));
    await inboxService.reply(scope, 'thread-1', 'Details here', { as: 'dm' });
    expect(sentRequest().token).toBe('Bearer token-int-ig');
  });

  it('simply answers when the person has already written directly', async () => {
    threadFindFirst.mockResolvedValue(
      chat([inbound('comment', 'c-1', 3), inbound('dm', 'mid-1', 1)], { kind: 'dm' })
    );
    await inboxService.reply(scope, 'thread-1', 'Hello');
    expect(sentRequest().body).toMatchObject({ recipient: { id: 'person-1' } });
  });

  it('answers the comment, not the message, in a chat that has both', async () => {
    threadFindFirst.mockResolvedValue(
      chat([inbound('comment', 'c-1', 3), inbound('dm', 'mid-1', 1)], { kind: 'dm' })
    );
    await inboxService.reply(scope, 'thread-1', 'Thanks', { as: 'comment' });
    expect(sentRequest().path).toBe('/v26.0/c-1/replies');
  });

  it('pauses auto replies only for a client that uses them', async () => {
    threadFindFirst.mockResolvedValue(chat([inbound('dm', 'mid-1', 1)], { kind: 'dm' }));
    await inboxService.reply(scope, 'thread-1', 'Hello');
    expect(threadUpdate.mock.calls[0][0].data).not.toHaveProperty('autoPausedAt');

    settingsFindFirst.mockResolvedValue({ enabled: true });
    await inboxService.reply(scope, 'thread-1', 'Hello', { sentBy: 'client' });
    expect(threadUpdate.mock.calls[1][0].data.autoPausedAt).toBeInstanceOf(Date);
  });

  it.each([4, 613, 80002])(
    'knows code %s as "too fast", so it can be tried later',
    async (code) => {
      threadFindFirst.mockResolvedValue(chat([inbound('comment', 'c-1', 1)]));
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ error: { message: 'Limit exceeded', code } }), {
          status: 400,
        })
      );
      await expect(inboxService.reply(scope, 'thread-1', 'Hi')).rejects.toMatchObject({
        status: 429,
      });
    }
  );

  it('marks the channel for reconnect when Meta says its token is dead', async () => {
    threadFindFirst.mockResolvedValue(chat([inbound('dm', 'mid-1', 1)], { kind: 'dm' }));
    fetchMock.mockImplementation(async () =>
      Response.json({ error: { message: 'Session expired', code: 190 } }, { status: 400 })
    );
    await expect(inboxService.reply(scope, 'thread-1', 'Hello')).rejects.toThrow('Reconnect');
    expect(markRefreshNeeded).toHaveBeenCalledWith('int-ig');
  });

  it('says so for a service that is not connected here yet', async () => {
    threadFindFirst.mockResolvedValue(chat([inbound('dm', 'w-1', 1)], { platform: 'whatsapp' }));
    await expect(inboxService.reply(scope, 'thread-1', 'Hi')).rejects.toThrow('not connected');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('inboxService.getThread', () => {
  const options = async (messages: object[]) => {
    threadFindFirst.mockResolvedValue(chat(messages));
    const detail = await inboxService.getThread(scope, 'thread-1');
    return { as: detail?.canReplyAs, blocked: Boolean(detail?.dmBlockedReason) };
  };
  const privateMessage = { ...inbound('dm', 'out', 1), direction: 'outbound' };

  it.each([
    ['a fresh comment', [inbound('comment', 'c', 2)], ['comment', 'dm'], false],
    [
      'a comment already answered privately',
      [inbound('comment', 'c', 2), privateMessage],
      ['comment'],
      true,
    ],
    ['a comment older than 7 days', [inbound('comment', 'c', 200)], ['comment'], true],
    ['a message from today', [inbound('dm', 'm', 2)], ['dm'], false],
    ['a message from two days ago', [inbound('dm', 'm', 50)], ['dm'], true],
    ['a message from last month', [inbound('dm', 'm', 700)], [], true],
  ])('knows how to answer %s', async (_name, messages, as, blocked) => {
    expect(await options(messages)).toEqual({ as, blocked });
  });
});

describe('inboxService.updateThread', () => {
  it('gives a chat only to someone who may open that client, or to nobody', async () => {
    threadFindFirst.mockResolvedValue({ id: 'thread-1', customerId: 'client-1' });
    const member = (customerId: string) => ({
      name: 'Riya',
      role: 'MEMBER',
      clientMemberships: [{ customerId, permissions: ['inbox'] }],
    });
    userFindFirst.mockResolvedValue(member('client-2'));
    await expect(
      inboxService.updateThread(scope, 'thread-1', { assigneeId: 'user-1' })
    ).rejects.toThrow('Riya may not open this client’s inbox');
    expect(threadUpdate).not.toHaveBeenCalled();

    userFindFirst.mockResolvedValue(member('client-1'));
    await inboxService.updateThread(scope, 'thread-1', { assigneeId: 'user-1' });
    await inboxService.updateThread(scope, 'thread-1', { assigneeId: null });
    expect(threadUpdate.mock.calls.map(([args]) => args.data)).toEqual([
      { assigneeId: 'user-1', assignedAt: expect.any(Date), takenByMember: false },
      { assigneeId: null, assignedAt: null, takenByMember: false },
    ]);
  });

  it('closes a chat, lets auto replies start again and stores each label once', async () => {
    threadFindFirst.mockResolvedValue({ id: 'thread-1' });
    await inboxService.updateThread(scope, 'thread-1', {
      status: 'closed',
      labels: ['VIP', 'vip ', 'Order'],
    });
    expect(threadFindFirst.mock.calls[0][0].where).toEqual({
      AND: [{ organizationId: 'org-1', customerId: { in: ['client-1'] } }, { id: 'thread-1' }],
    });
    expect(threadUpdate.mock.calls[0][0].data).toEqual({
      status: 'closed',
      unread: false,
      autoPausedAt: null,
      labels: { deleteMany: {}, create: [{ label: 'VIP' }, { label: 'Order' }] },
    });
  });
});
