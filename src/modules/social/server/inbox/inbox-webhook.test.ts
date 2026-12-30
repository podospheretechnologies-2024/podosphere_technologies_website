import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ META_GRAPH_VERSION: 'v1' }) }));

const integrationFindFirst = vi.fn();
const threadFindUnique = vi.fn();
const threadUpsert = vi.fn();
const messageFindFirst = vi.fn();
const messageCreate = vi.fn();
const messageUpdate = vi.fn();
const messageUpdateMany = vi.fn();
const threadUpdateMany = vi.fn();

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: {
      findFirst: (...args: unknown[]) => integrationFindFirst(...args),
    },
    socialInboxThread: {
      findUnique: (...args: unknown[]) => threadFindUnique(...args),
      upsert: (...args: unknown[]) => threadUpsert(...args),
      updateMany: (...args: unknown[]) => threadUpdateMany(...args),
    },
    socialInboxMessage: {
      findFirst: (...args: unknown[]) => messageFindFirst(...args),
      create: (...args: unknown[]) => messageCreate(...args),
      update: (...args: unknown[]) => messageUpdate(...args),
      updateMany: (...args: unknown[]) => messageUpdateMany(...args),
    },
  },
}));
vi.mock('../ai/claude.client', () => ({ askClaude: vi.fn(), isClaudeConfigured: () => false }));
vi.mock('../integrations/integration.service', () => ({ integrationService: {} }));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../whatsapp/lead-whatsapp.service', () => ({ leadWhatsAppService: {} }));
vi.mock('../podocrm/podocrm-lead-sync.service', () => ({ podoCrmLeadSyncService: {} }));
const queueAutoReply = vi.fn();
const queueEcho = vi.fn();
vi.mock('./inbox-auto.trigger', async (original) => ({
  ...(await original<typeof import('./inbox-auto.trigger')>()),
  queueAutoReply: (...args: unknown[]) => queueAutoReply(...args),
  queueEcho: (...args: unknown[]) => queueEcho(...args),
}));

import { Prisma } from '@/generated/prisma/client';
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
        kind: 'dm',
        body: `[Image] ${url}`,
        media: [{ type: 'image', url, name: null }],
        externalId: 'mid-1',
        postExternalId: null,
        // When the person sent it, not when Meta delivered it.
        createdAt: new Date(payload.entry[0].messaging[0].timestamp),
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

  it('keeps a photo that came with text, and leaves the media column alone without one', async () => {
    const url = 'https://scontent.xx.fbcdn.net/a.jpg';
    await inboxService.ingestPageWebhook(
      instagramDm({ text: 'This one?', attachments: [{ type: 'image', payload: { url } }] })
    );
    expect(messageCreate.mock.calls[0][0].data).toMatchObject({
      body: 'This one?',
      media: [{ type: 'image', url, name: null }],
    });
    await inboxService.ingestPageWebhook(instagramDm({ text: 'Hi' }));
    expect(messageCreate.mock.calls[1][0].data).not.toHaveProperty('media');
  });

  it.each([{ is_deleted: true }, { is_echo: true, attachments: [{ type: 'image' }] }, {}])(
    'stores nothing for %j',
    async (message) => {
      expect(await inboxService.ingestPageWebhook(instagramDm(message))).toEqual({ stored: 0 });
      expect(messageCreate).not.toHaveBeenCalled();
    }
  );

  it('drops the text of a message the person took back, in this workspace only', async () => {
    messageFindFirst.mockResolvedValue({ id: 'message-1', threadId: 'thread-1', body: 'Oops' });
    await inboxService.ingestPageWebhook(instagramDm({ mid: 'mid-7', is_deleted: true }));
    expect(messageFindFirst.mock.calls[0][0].where).toEqual({
      externalId: 'mid-7',
      direction: 'inbound',
      thread: { organizationId: 'org-1', platform: 'instagram' },
    });
    expect(messageUpdate).toHaveBeenCalledWith({
      where: { id: 'message-1' },
      data: { body: '[Message unsent by the person]', media: Prisma.DbNull },
    });
    expect(messageCreate).not.toHaveBeenCalled();
  });

  describe('auto replies', () => {
    const owner = expect.objectContaining({ organizationId: 'org-1', customerId: 'client-1' });
    const change = (value: Record<string, unknown>) => ({
      object: 'page',
      entry: [{ id: 'page-1', changes: [{ field: 'feed', value }] }],
    });
    const pageComment = {
      item: 'comment',
      verb: 'add',
      comment_id: 'post-1_2',
      post_id: 'post-1',
      parent_id: 'post-1',
      message: 'What is the price?',
      from: { id: 'psid-1', name: 'Asha' },
    };

    const instagramComment = (over: Record<string, unknown>) => {
      const payload = comment('Price?');
      Object.assign(payload.entry[0].changes[0].value, over);
      return payload;
    };

    it('queues a new direct message and a new comment for the client they were written to', async () => {
      await inboxService.ingestPageWebhook(dm);
      await inboxService.ingestPageWebhook(change(pageComment));
      expect(queueAutoReply).toHaveBeenCalledTimes(2);
      expect(queueAutoReply).toHaveBeenCalledWith(owner, {
        threadId: 'thread-1',
        messageId: 'message-1',
        edited: false,
      });
    });

    it.each([
      ['a Facebook comment', change(pageComment), 'post-1'],
      ['an Instagram comment', instagramComment({ media: { id: 'media-1' } }), 'media-1'],
      [
        'a comment under a boosted post',
        instagramComment({ media: { id: 'ad-copy', original_media_id: 'media-1' } }),
        'media-1',
      ],
      ['a comment without a post', instagramComment({}), null],
    ])('stores the post of %s', async (_name, payload, postExternalId) => {
      await inboxService.ingestPageWebhook(payload);
      expect(messageCreate.mock.calls[0][0].data).toMatchObject({ postExternalId });
    });

    it.each([
      ['remove', expect.any(Date)],
      ['hide', expect.any(Date)],
      ['unhide', null],
    ])('notes that a Facebook comment got "%s"', async (verb, hiddenAt) => {
      const { comment_id, item } = pageComment;
      await inboxService.ingestPageWebhook(change({ item, comment_id, verb }));
      expect(messageUpdateMany).toHaveBeenCalledWith({
        where: {
          externalId: 'post-1_2',
          direction: 'inbound',
          thread: { organizationId: 'org-1', platform: 'facebook' },
        },
        data: { hiddenAt },
      });
      expect(messageCreate).not.toHaveBeenCalled();
    });

    it.each([
      ['a reply under a comment', { parent_id: 'post-1_1' }],
      ['an edit', { verb: 'edited' }],
      ['our own account', { from: { id: 'other-id', username: 'Podo_Sphere' } }],
      ['a comment from last week', { created_time: Date.now() / 1000 - 7 * 86400 }],
    ])('keeps %s but does not answer it', async (_name, over) => {
      integrationFindFirst.mockResolvedValue({
        organizationId: 'org-1',
        customerId: 'client-1',
        username: 'podo_sphere',
      });
      expect(await inboxService.ingestPageWebhook(change({ ...pageComment, ...over }))).toEqual({
        stored: 1,
      });
      expect(queueAutoReply).not.toHaveBeenCalled();
    });

    it('does not answer a comment whose text changed', async () => {
      messageFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'message-0' });
      expect(await inboxService.ingestPageWebhook(comment('Price for two?'))).toEqual({
        stored: 1,
      });
      expect(queueAutoReply).not.toHaveBeenCalled();
    });

    it('stores an edit as the newest text, whatever time comes with it', async () => {
      const created_time = Date.now() / 1000 - 3600;
      await inboxService.ingestPageWebhook(change({ ...pageComment, created_time }));
      expect(messageCreate.mock.calls[0][0].data).toHaveProperty('createdAt');
      messageCreate.mockClear();
      threadFindUnique.mockResolvedValue(waiting);
      messageFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'message-0' });
      await inboxService.ingestPageWebhook(
        change({ ...pageComment, verb: 'edited', message: 'Other words', created_time })
      );
      expect(messageCreate.mock.calls[0][0].data).not.toHaveProperty('createdAt');
    });

    it('leaves a photo without words to the team', async () => {
      await inboxService.ingestPageWebhook({
        object: 'page',
        entry: [
          {
            id: 'page-1',
            messaging: [
              {
                sender: { id: 'psid-1' },
                message: { mid: 'm_2', attachments: [{ type: 'image' }] },
              },
            ],
          },
        ],
      });
      expect(messageCreate).toHaveBeenCalled();
      expect(queueAutoReply).not.toHaveBeenCalled();
    });

    it('hands a message our own account sent to the echo check, not to the inbox', async () => {
      await inboxService.ingestPageWebhook({
        object: 'instagram',
        entry: [
          {
            id: 'ig-1',
            messaging: [
              {
                sender: { id: 'ig-1' },
                recipient: { id: 'user-1' },
                timestamp: 5,
                message: { mid: 'm_9', text: 'Hi Asha', is_echo: true },
              },
            ],
          },
        ],
      });
      expect(messageCreate).not.toHaveBeenCalled();
      expect(queueEcho).toHaveBeenCalledWith(
        expect.objectContaining({
          contactExternalId: 'user-1',
          messageExternalId: 'm_9',
          sentAt: 5,
        })
      );
    });

    it('opens the chat again and marks it unread', async () => {
      await inboxService.ingestPageWebhook(dm);
      const { update } = threadUpsert.mock.calls[0][0] as { update: Record<string, unknown> };
      expect(update).toMatchObject({ status: 'open', unread: true });
      expect(messageCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ kind: 'dm', direction: 'inbound' }),
      });
    });
  });
});
