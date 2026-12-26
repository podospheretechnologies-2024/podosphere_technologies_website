import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));

const integrationFindFirst = vi.fn();
const threadFindUnique = vi.fn();
const threadUpsert = vi.fn();
const messageFindFirst = vi.fn();
const messageCreate = vi.fn();

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: {
      findFirst: (...args: unknown[]) => integrationFindFirst(...args),
    },
    socialInboxThread: {
      findUnique: (...args: unknown[]) => threadFindUnique(...args),
      upsert: (...args: unknown[]) => threadUpsert(...args),
    },
    socialInboxMessage: {
      findFirst: (...args: unknown[]) => messageFindFirst(...args),
      create: (...args: unknown[]) => messageCreate(...args),
    },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({ integrationService: {} }));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));

import { inboxService } from './inbox.service';

const dm = {
  object: 'page',
  entry: [
    {
      id: 'page-1',
      messaging: [{ sender: { id: 'psid-1' }, message: { mid: 'm_1', text: 'Hello' } }],
    },
  ],
};

function comment(message: string) {
  return {
    object: 'instagram',
    entry: [
      {
        id: 'ig-1',
        changes: [
          {
            field: 'comments',
            value: { id: 'comment-1', text: message, from: { id: 'user-1', username: 'asha' } },
          },
        ],
      },
    ],
  };
}

const waiting = {
  id: 'thread-1',
  lastDirection: 'inbound',
  firstResponseAt: null,
  slaDueAt: new Date('2026-12-26T09:00:00Z'),
};

describe('inboxService.ingestPageWebhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    integrationFindFirst.mockResolvedValue({
      organizationId: 'org-1',
      customerId: 'client-1',
      internalId: 'page-1',
    });
    threadFindUnique.mockResolvedValue(waiting);
    threadUpsert.mockResolvedValue({ id: 'thread-1' });
    messageFindFirst.mockResolvedValue(null);
    messageCreate.mockResolvedValue({ id: 'message-1' });
  });

  it('skips a direct message that is already on the thread', async () => {
    messageFindFirst.mockResolvedValue({ id: 'message-1' });

    expect(await inboxService.ingestPageWebhook(dm)).toEqual({ stored: 0 });
    expect(messageFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { threadId: 'thread-1', direction: 'inbound', externalId: 'm_1' },
      })
    );
    expect(threadUpsert).not.toHaveBeenCalled();
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it('skips a redelivered comment but looks at the text, so an edit is stored', async () => {
    messageFindFirst.mockResolvedValue({ id: 'message-1' });

    expect(await inboxService.ingestPageWebhook(comment('What is the price?'))).toEqual({
      stored: 0,
    });
    expect(messageFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ externalId: 'comment-1', body: 'What is the price?' }),
      })
    );
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it('restarts the SLA when the customer writes after our answer', async () => {
    threadFindUnique.mockResolvedValue({
      ...waiting,
      lastDirection: 'outbound',
      firstResponseAt: new Date('2026-12-26T08:00:00Z'),
    });

    expect(await inboxService.ingestPageWebhook(dm)).toEqual({ stored: 1 });
    const { update } = threadUpsert.mock.calls[0][0] as { update: Record<string, unknown> };
    expect(update).toMatchObject({ firstResponseAt: null, slaBreachedAt: null });
    expect(update.slaDueAt).toBeInstanceOf(Date);
  });

  it('keeps the running clock on a second unanswered message', async () => {
    await inboxService.ingestPageWebhook(dm);
    const { update } = threadUpsert.mock.calls[0][0] as { update: Record<string, unknown> };
    expect(update).not.toHaveProperty('slaDueAt');
  });

  /** Instagram messaging webhook without `text`, as in Meta's docs. */
  function instagramDm(message: Record<string, unknown>) {
    return {
      object: 'instagram',
      entry: [
        {
          id: 'ig-1',
          time: 1518479195594,
          messaging: [
            {
              sender: { id: 'igsid-1' },
              recipient: { id: 'ig-1' },
              timestamp: 1518479195308,
              message: { mid: 'mid-1', ...message },
            },
          ],
        },
      ],
    };
  }

  it('stores a message that is only a photo, with its link in the text and not in the preview', async () => {
    const url = 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=abc';
    const payload = instagramDm({ attachments: [{ type: 'image', payload: { url } }] });

    expect(await inboxService.ingestPageWebhook(payload)).toEqual({ stored: 1 });
    expect(messageCreate).toHaveBeenCalledWith({
      data: {
        threadId: 'thread-1',
        direction: 'inbound',
        body: `[Image] ${url}`,
        externalId: 'mid-1',
      },
    });
    const { update, create } = threadUpsert.mock.calls[0][0];
    expect(update.lastPreview).toBe('[Image]');
    expect(create).toMatchObject({ platform: 'instagram', kind: 'dm', lastPreview: '[Image]' });
  });

  it.each([
    [
      { attachments: [{ type: 'story_mention', payload: { url: 'https://a.test/1' } }] },
      '[Story mention] https://a.test/1',
    ],
    [
      { attachments: [{ type: 'image', payload: { url: 'https://a.test/2', sticker_id: 3 } }] },
      '[Sticker] https://a.test/2',
    ],
    [{ attachments: [{ type: 'something_new' }] }, '[Attachment]'],
    [
      {
        attachments: [
          { type: 'image', payload: { url: 'https://a.test/3' } },
          { type: 'video', payload: {} },
        ],
      },
      '[Image] https://a.test/3\n[Video]',
    ],
    [{ is_unsupported: true }, '[Message that can only be seen in the app]'],
    [
      {
        text: 'See this',
        attachments: [{ type: 'fallback', payload: { url: 'https://a.test/4' } }],
      },
      'See this',
    ],
  ])('stores %j as %s', async (message, body) => {
    await inboxService.ingestPageWebhook(instagramDm(message));
    expect(messageCreate.mock.calls[0][0].data.body).toBe(body);
  });

  it.each([{ is_deleted: true }, { is_echo: true, attachments: [{ type: 'image' }] }, {}])(
    'stores nothing for %j',
    async (message) => {
      expect(await inboxService.ingestPageWebhook(instagramDm(message))).toEqual({ stored: 0 });
      expect(messageCreate).not.toHaveBeenCalled();
    }
  );
});
