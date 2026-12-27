import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findFirst: vi.fn() },
    adAccount: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    socialInboxThread: { findUnique: vi.fn(), findFirst: vi.fn() },
    socialMetaEvent: {
      createMany: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    socialExternalPost: { findUnique: vi.fn(), update: vi.fn() },
  },
}));
const storeInbound = vi.fn();
vi.mock('../inbox/store-inbound', async (original) => ({
  ...(await original<typeof import('../inbox/store-inbound')>()),
  storeInbound: (...args: unknown[]) => storeInbound(...args),
}));
vi.mock('../inbox/inbox.service', () => ({ resolveContactName: async () => 'Asha' }));
const notify = vi.fn();
vi.mock('../notifications/notification.service', () => ({
  notificationService: { create: (...args: unknown[]) => notify(...args) },
}));

import { prisma } from '@/shared/lib/prisma';
import { findChatAdSource } from './ad-source.service';
import { parseMetaEvents } from './meta-event.parse';
import { metaEventService } from './meta-event.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const DAY = 24 * 60 * 60 * 1000;

const change = (object: string, field: string, value: unknown, id = 'acc-1') => ({
  object,
  entry: [{ id, time: 1_790_000_000, changes: [{ field, value }] }],
});
const chat = (event: Record<string, unknown>, object = 'page') => ({
  object,
  entry: [
    {
      id: 'acc-1',
      messaging: [
        {
          sender: { id: 'user-1' },
          recipient: { id: 'acc-1' },
          timestamp: 1_790_000_000_000,
          ...event,
        },
      ],
    },
  ],
});

/** The table, with its unique dedupe key. */
const table = new Map<string, Record<string, unknown>>();
const rows = () => [...table.values()];

/** Runs a delivery through saving and handling. Returns its rows. */
async function receive(payload: unknown) {
  const known = new Set(table.keys());
  await metaEventService.record(payload);
  db.socialMetaEvent.findMany.mockResolvedValueOnce(
    [...table].filter(([key, row]) => !known.has(key) && !row.handledAt).map(([, row]) => row)
  );
  await metaEventService.process();
  return [...table].filter(([key]) => !known.has(key)).map(([, row]) => row);
}

beforeEach(() => {
  vi.resetAllMocks();
  table.clear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const channel = {
    id: 'int-1',
    organizationId: 'org-a',
    customerId: 'c1',
    name: 'Shop',
    username: null,
  };
  db.socialIntegration.findFirst.mockResolvedValue(channel);
  db.adAccount.findUnique.mockResolvedValue({ organizationId: 'org-a', customerId: 'c1' });
  db.adAccount.findFirst.mockResolvedValue({ name: 'Shop ads' });
  db.socialInboxThread.findUnique.mockResolvedValue({ id: 'thread-1' });
  notify.mockResolvedValue({ id: 'n1' });
  db.socialMetaEvent.createMany.mockImplementation(async ({ data }) => {
    let count = 0;
    for (const row of data) {
      if (table.has(row.dedupeKey)) continue;
      table.set(row.dedupeKey, {
        id: `e${table.size}`,
        handledAt: null,
        createdAt: new Date(),
        ...row,
      });
      count += 1;
    }
    return { count };
  });
  db.socialMetaEvent.updateMany.mockImplementation(async ({ where, data }) => {
    const row = rows().find((item) => item.id === where.id);
    if (!row || (where.handledAt === null && row.handledAt)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
});

describe('saving webhook events', () => {
  it('leaves messages, comments and leads to the inbox', () => {
    expect(parseMetaEvents(chat({ message: { mid: 'm1', text: 'secret' } }))).toEqual([]);
    for (const field of ['feed', 'leadgen']) {
      expect(parseMetaEvents(change('page', field, { message: 'x' }))).toEqual([]);
    }
    expect(parseMetaEvents(change('instagram', 'comments', { text: 'x' }))).toEqual([]);
  });

  it('keeps one row when Meta delivers an event again', async () => {
    const mention = change('page', 'mention', { post_id: 'p1', verb: 'add', item: 'post' });
    await receive(mention);
    await receive(mention);
    expect(rows()).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('drops events of accounts nobody connected', async () => {
    db.socialIntegration.findFirst.mockResolvedValue(null);
    expect(await receive(change('page', 'ratings', { rating: 5 }))).toEqual([]);
    db.adAccount.findUnique.mockResolvedValue(null);
    expect(await receive(change('ad_account', 'creative_fatigue', {}))).toEqual([]);
  });

  it('never throws, whatever comes in', async () => {
    for (const payload of [null, 3, 'x', [], { object: 'page', entry: [null, { id: {} }] }]) {
      expect(await metaEventService.record(payload)).toEqual({ stored: 0, open: 0 });
    }
    db.socialIntegration.findFirst.mockRejectedValue(new Error('db down'));
    expect(await metaEventService.record(change('page', 'mention', {}))).toEqual({
      stored: 0,
      open: 0,
    });
  });

  it('stores a new kind of event raw', async () => {
    const [row] = await receive(change('page', 'something_new', 'text'));
    expect(row).toMatchObject({
      field: 'something_new',
      payload: { value: 'text' },
      handledAs: 'stored',
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it('only stores reads, deliveries, reactions and edits, and drops the edited text', async () => {
    const stored = [
      await receive(chat({ read: { watermark: 1 } })),
      await receive(chat({ delivery: { mids: ['m'], watermark: 1 } })),
      await receive(chat({ reaction: { mid: 'm', action: 'react', emoji: '❤' } })),
      await receive(chat({ message_edit: { mid: 'm', text: 'private words', num_edit: 1 } })),
    ].flat();
    expect(stored.map((row) => row.field)).toEqual([
      'message_reads',
      'message_deliveries',
      'message_reactions',
      'message_edits',
    ]);
    expect(JSON.stringify(stored)).not.toContain('private words');
    expect(notify).not.toHaveBeenCalled();
    expect(storeInbound).not.toHaveBeenCalled();
  });
});

describe('other people’s words', () => {
  it('are not saved with a mention, a review or a live comment, only ids, type and time', () => {
    const payloads = [
      change('page', 'mention', {
        from: { id: 'u1', name: 'Ravi' },
        post_id: 'p1',
        item: 'post',
        verb: 'add',
        message: 'secret',
        created_time: 1_790_000_000,
      }),
      change('page', 'ratings', {
        item: 'rating',
        verb: 'add',
        rating: 4,
        reviewer_id: 'u2',
        reviewer_name: 'Ravi',
        review_text: 'secret',
      }),
      change('instagram', 'live_comments', {
        id: 'c1',
        text: 'secret',
        from: { id: 'u3', username: 'Ravi' },
        media: { id: 'm1' },
      }),
    ].flatMap((payload) => parseMetaEvents(payload).map((event) => event.payload));
    expect(payloads).toEqual([
      {
        from: { id: 'u1' },
        post_id: 'p1',
        item: 'post',
        verb: 'add',
        created_time: 1_790_000_000,
      },
      { item: 'rating', verb: 'add', rating: 4, reviewer_id: 'u2' },
      { id: 'c1', from: { id: 'u3' }, media: { id: 'm1' } },
    ]);
  });
});

describe('handling them', () => {
  it('tells the client’s team about a mention, without a name or a quote', async () => {
    await receive(change('instagram', 'mentions', { media_id: '1', comment_id: '2' }));
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'meta_event',
        organizationId: 'org-a',
        customerId: 'c1',
        email: false,
      })
    );
    expect(notify.mock.calls[0]![0].content).toContain('mentioned "Shop" in a comment');
  });

  it('tells about a review, and not about the Page’s own mention or a comment under a review', async () => {
    await receive(
      change('page', 'ratings', {
        item: 'rating',
        verb: 'add',
        recommendation_type: 'negative',
        reviewer_name: 'Ravi',
        review_text: 'bad',
      })
    );
    expect(notify.mock.calls[0]![0].content).toBe(
      'Someone does not recommend "Shop" on Facebook. Open Facebook to answer.'
    );
    await receive(change('page', 'ratings', { item: 'comment', verb: 'add' }));
    await receive(change('page', 'mention', { from: { id: 'acc-1' }, post_id: '1' }));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('asks for one live comment notice an hour per channel', async () => {
    await receive(
      change('instagram', 'live_comments', { id: 'c1', text: 'hi', from: { id: 'u' } })
    );
    const { dedupeHours, dedupePrefix, content } = notify.mock.calls[0]![0];
    expect([dedupeHours, dedupePrefix]).toEqual([1, content]);
  });

  it('puts a pressed button in the chat, once', async () => {
    const press = chat({ postback: { mid: 'm_9', title: 'Get started', payload: 'START' } });
    const [row] = await receive(press);
    await receive(press);
    expect(storeInbound).toHaveBeenCalledTimes(1);
    expect(storeInbound).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-a',
        platform: 'facebook',
        kind: 'dm',
        contactExternalId: 'user-1',
        messageExternalId: 'm_9',
        body: '[Button] Get started',
        needsReply: true,
      })
    );
    expect(row).toMatchObject({ handledAs: 'inbox', threadId: 'thread-1' });
  });

  it('links the ad that started a chat, also when it came with the first message', async () => {
    const [first] = await receive(chat({ referral: { source: 'ADS', ad_id: '77' } }));
    expect(first).toMatchObject({ field: 'messaging_referrals', threadId: 'thread-1' });
    const [second] = await receive(
      chat(
        { message: { mid: 'm2', text: 'private words', referral: { ad_id: '78' } } },
        'instagram'
      )
    );
    expect(second).toMatchObject({ field: 'message_referral', threadId: 'thread-1' });
    expect(JSON.stringify(second)).not.toContain('private words');
  });

  it('adds a story’s final numbers and skips keys it does not know', async () => {
    db.socialExternalPost.findUnique.mockResolvedValue({ extraMetrics: { shares: 2 } });
    const [row] = await receive(
      change('instagram', 'story_insights', {
        media_id: '5',
        reach: '40',
        impressions: 55,
        taps_forward: 3,
        exits: 1,
        replies: 0,
        something: { odd: 1 },
      })
    );
    expect(row).toMatchObject({ handledAs: 'story_numbers' });
    expect(db.socialExternalPost.update.mock.calls[0]![0].data).toMatchObject({
      reach: 40,
      impressions: 55,
      extraMetrics: { shares: 2, replies: 0, navigation: { tap_forward: 3, tap_exit: 1 } },
    });
    const [odd] = await receive(
      change('instagram', 'story_insights', { media_id: '6', other: true })
    );
    expect(odd).toMatchObject({ handledAs: 'stored' });
  });

  it('tells about ad notices once a day per account, kind and ad', async () => {
    const [row] = await receive(
      change(
        'ad_account',
        'with_issues_ad_objects',
        { id: '9', level: 'AD', error_summary: 'Rejected' },
        '12'
      )
    );
    expect(row).toMatchObject({ accountId: 'act_12' });
    expect(notify).toHaveBeenCalledWith({
      organizationId: 'org-a',
      type: 'meta_event',
      content: 'Shop ads (act_12): Problem with an ad, ad 9. Rejected',
      link: '/dashboard/social/ads',
      email: false,
      dedupeHours: 24,
      dedupePrefix: 'Shop ads (act_12): Problem with an ad, ad 9.',
    });
  });

  it('gives a failed event back for the next run, and gives up after an hour', async () => {
    notify.mockRejectedValue(new Error('db down'));
    const [row] = await receive(change('page', 'mention', { post_id: '1' }));
    expect(row).toMatchObject({ handledAt: null, error: 'db down' });
    row!.createdAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
    db.socialMetaEvent.findMany.mockResolvedValueOnce([row]);
    await metaEventService.process();
    expect(row).toMatchObject({ handledAs: 'failed', handledAt: expect.any(Date) });
  });
});

describe('cleaning up', () => {
  it('keeps reads 7 days, ad notices 90 and the rest 30', async () => {
    db.socialMetaEvent.deleteMany.mockResolvedValue({ count: 4 });
    const now = new Date('2026-12-27T00:00:00Z');
    expect(await metaEventService.cleanup(now)).toEqual({ deleted: 4 });
    const before = (days: number) => ({ lt: new Date(now.getTime() - days * DAY) });
    expect(db.socialMetaEvent.deleteMany.mock.calls[0]![0].where.OR).toEqual([
      {
        field: { in: ['message_reads', 'message_deliveries', 'message_reactions'] },
        createdAt: before(7),
      },
      { object: { not: 'ad_account' }, createdAt: before(30) },
      { object: 'ad_account', createdAt: before(90) },
    ]);
  });
});

describe('who may see them', () => {
  const scope = { organizationId: 'org-a', customerIds: ['c1'] };

  it('lists notices of the ad accounts of this scope only', async () => {
    db.adAccount.findMany.mockResolvedValue([]);
    expect(await metaEventService.listAdNotices(scope)).toEqual([]);
    expect(db.socialMetaEvent.findMany).not.toHaveBeenCalled();

    db.adAccount.findMany.mockResolvedValue([{ externalId: 'act_1', name: 'Shop ads' }]);
    db.socialMetaEvent.findMany.mockResolvedValue([
      { id: 'e', accountId: 'act_1', field: 'odd', payload: null, eventAt: new Date(0) },
    ]);
    expect(await metaEventService.listAdNotices(scope)).toEqual([
      {
        id: 'e',
        accountName: 'Shop ads',
        label: 'Notice',
        subject: null,
        message: null,
        at: new Date(0).toISOString(),
      },
    ]);
    expect(db.adAccount.findMany.mock.calls[0]![0].where).toEqual({
      organizationId: 'org-a',
      customerId: { in: ['c1'] },
    });
    expect(db.socialMetaEvent.findMany.mock.calls[0]![0].where).toEqual({
      organizationId: 'org-a',
      object: 'ad_account',
      accountId: { in: ['act_1'] },
    });
  });

  it('answers 404 for a chat of another workspace', async () => {
    db.socialInboxThread.findFirst.mockResolvedValue(null);
    await expect(findChatAdSource(scope, 'theirs')).rejects.toMatchObject({ status: 404 });
    expect(db.socialInboxThread.findFirst.mock.calls[0]![0].where).toMatchObject({
      id: 'theirs',
      organizationId: 'org-a',
      customerId: { in: ['c1'] },
    });
    expect(db.socialMetaEvent.findMany).not.toHaveBeenCalled();
  });

  it('reads the ad of a chat', async () => {
    db.socialInboxThread.findFirst.mockResolvedValue({
      id: 't',
      platform: 'instagram',
      externalId: 'user-1',
      channelInternalId: 'acc-1',
    });
    db.socialMetaEvent.findMany.mockResolvedValue([
      { payload: { referral: { ref: 'link' } }, eventAt: new Date(1) },
      {
        payload: { referral: { ad_id: '77', ads_context_data: { ad_title: 'Diwali' } } },
        eventAt: new Date(0),
      },
    ]);
    expect(await findChatAdSource(scope, 't')).toMatchObject({ adId: '77', title: 'Diwali' });
    expect(db.socialMetaEvent.findMany.mock.calls[0]![0].where).toMatchObject({
      organizationId: 'org-a',
      object: 'instagram',
    });
  });
});
