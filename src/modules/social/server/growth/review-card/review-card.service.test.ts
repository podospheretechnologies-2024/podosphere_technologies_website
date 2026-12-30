import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  store: null as Record<string, unknown> | null,
  channels: [] as Record<string, unknown>[],
  media: [] as Record<string, unknown>[],
  usedMedia: [] as string[],
  brandKit: {} as Record<string, unknown>,
  messages: [] as Record<string, unknown>[],
  cards: [] as Record<string, unknown>[],
  settings: [] as Record<string, unknown>[],
  redis: new Map<string, string>(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/shared/server/own-scope', () => ({
  // The real one joins with AND; here the parts have no key in common.
  ownedWhere: ({ organizationId }: Row, _kind: string, ...filters: Row[]) =>
    Object.assign({ organizationId }, ...filters),
}));
vi.mock('@/shared/server/client-scope', () => ({
  organizationScope: (organizationId: string) => ({ organizationId, customerIds: 'all' }),
  singleAssignedCustomerId: ({ customerIds }: { customerIds: string | string[] }) =>
    Array.isArray(customerIds) && customerIds.length === 1 ? customerIds[0] : null,
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string, value: string, ...rest: unknown[]) => {
      if (rest.includes('NX') && db.redis.has(key)) return null;
      db.redis.set(key, value);
      return 'OK';
    },
    get: async (key: string) => db.redis.get(key) ?? null,
    del: async (key: string) => db.redis.delete(key),
  },
}));
vi.mock('@/shared/lib/prisma', () => {
  type Where = Row & { organizationId?: string; customerId?: string; id?: string };
  const own = (rows: Row[], { organizationId, customerId, id }: Where) =>
    rows.filter(
      (row) =>
        row.organizationId === organizationId &&
        row.customerId === customerId &&
        (id === undefined || row.id === id)
    );
  /** Messages as the database would find them: every part of the filter counts. */
  const messages = (where: Row & { thread: Row }) => {
    const { externalId } = where as { externalId?: { in: string[] } };
    // Every version of some messages, hidden ones as well.
    if (externalId) {
      return db.messages.filter(
        (row) =>
          externalId.in.includes(row.externalId as string) &&
          row.direction === where.direction &&
          (['organizationId', 'customerId'] as const).every(
            (key) => (row.thread as Row)[key] === where.thread[key]
          )
      );
    }
    return db.messages.filter((row) => {
      const thread = row.thread as Row;
      const labels = (where.thread.OR as Row[] | undefined)?.map((entry) => entry.aiLabel);
      return (
        (where.id === undefined || row.id === where.id) &&
        row.direction === where.direction &&
        row.hiddenAt === where.hiddenAt &&
        (['organizationId', 'customerId', 'closedAt', 'hiddenAt'] as const).every(
          (key) => key in where.thread && thread[key] === where.thread[key]
        ) &&
        (!labels || labels.includes(thread.aiLabel))
      );
    });
  };
  return {
    prisma: {
      socialShopifyStore: { findFirst: async () => db.store },
      socialIntegration: {
        findMany: async ({ where }: { where: Where & { id: { in: string[] } } }) =>
          own(db.channels, { ...where, id: undefined }).filter((row) =>
            (where.id as unknown as { in: string[] }).in.includes(row.id as string)
          ),
      },
      socialInboxMessage: {
        findFirst: vi.fn(async ({ where }) => messages(where)[0] ?? null),
        findMany: vi.fn(async ({ where }) => messages(where)),
      },
      socialReviewCard: {
        create: vi.fn(async ({ data }: { data: Row }) => {
          const row = { id: `card-${db.cards.length + 1}`, createdAt: new Date(), ...data };
          db.cards.push(row);
          return row;
        }),
        findFirst: async ({ where }: { where: Where }) => own(db.cards, where)[0] ?? null,
        findMany: async ({ where }: { where: Where }) => own(db.cards, where),
        deleteMany: async ({ where }: { where: Where }) => {
          const gone = own(db.cards, where);
          db.cards = db.cards.filter((row) => !gone.includes(row));
          return { count: gone.length };
        },
      },
      socialGrowthSettings: {
        findFirst: async ({ where }: { where: Where }) => own(db.settings, where)[0] ?? null,
        upsert: vi.fn(async ({ create }: { create: Row }) => {
          db.settings = [
            ...db.settings.filter((row) => row.customerId !== create.customerId),
            create,
          ];
        }),
      },
      user: { findMany: async () => [{ id: 'user-1', name: 'Asha' }] },
    },
  };
});
vi.mock('../../media/media.repository', () => ({
  mediaRepository: {
    findUsable: vi.fn(
      async ({ organizationId, customerIds }: Row & { customerIds: string[] }, id: string) =>
        db.media.find(
          (row) =>
            row.id === id &&
            row.organizationId === organizationId &&
            [customerIds[0], null].includes(row.customerId as string | null)
        ) ?? null
    ),
    findManyByIds: vi.fn(async (organizationId: string, ids: string[]) =>
      db.media.filter(
        (row) => row.organizationId === organizationId && ids.includes(row.id as string)
      )
    ),
    usedInPosts: vi.fn(async (_: string, ids: string[]) =>
      ids.filter((id) => db.usedMedia.includes(id))
    ),
    update: vi.fn(),
  },
}));
vi.mock('../../storage/storage.factory', () => ({
  getStorage: () => ({ read: vi.fn(async () => Buffer.from('bytes')) }),
}));
vi.mock('../product-post/product-photo', () => ({
  readPhoto: vi.fn(async () => ({ mode: 'cover' })),
  productPhoto: vi.fn(),
}));
vi.mock('../../media/media.service', () => {
  let count = 0;
  return {
    mediaService: {
      upload: vi.fn(async () => ({ id: `m${(count += 1)}` })),
      remove: vi.fn(async () => undefined),
    },
  };
});
vi.mock('../../posts/post.service', () => {
  let count = 0;
  return {
    postService: {
      nextFreeSlot: vi.fn(
        async (_: string, __: string[], taken: Date[]) =>
          new Date(Date.UTC(2027, 0, 5 + taken.length, 5, 30))
      ),
      create: vi.fn(async () => ({ group: `g${(count += 1)}` })),
      remove: vi.fn(async () => undefined),
    },
  };
});
vi.mock('../../ai/brand-kit.service', () => ({
  brandKitService: {
    get: vi.fn(async () => ({
      brand_name: '',
      logo_url: '',
      primary_colour: '',
      accent_colour: '',
      languages: 'Hinglish',
      ...db.brandKit,
    })),
  },
}));
vi.mock('../../ai/branded-template.service', () => ({
  // What the shared branding falls back to: the agency's own.
  resolveBrandVisuals: vi.fn(async () => ({
    brandName: 'The Agency',
    logoDataUri: 'data:image/png;base64,agency',
    primary: '#612BD3',
    accent: '#2563EB',
    text: '#FFFFFF',
    mutedText: '#FFFFFF',
  })),
}));
vi.mock('./review-picture', () => ({
  renderReviewPicture: vi.fn(async () => ({ data: Buffer.from('jpeg'), warnings: [] })),
}));

import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import { mediaRepository } from '../../media/media.repository';
import { mediaService } from '../../media/media.service';
import { UNSENT_TEXT } from '../../inbox/dm-text';
import { resolveBrandVisuals } from '../../ai/branded-template.service';
import { postService } from '../../posts/post.service';
import { reviewPreviewSchema, saveReviewCardSchema } from './review-card.schema';
import { reviewCardService } from './review-card.service';
import { renderReviewPicture } from './review-picture';

const client = (customerId = 'client-a', organizationId = 'org-a') => ({
  scope: { organizationId, customerIds: [customerId] },
  organizationId,
  customerId,
  customerName: `Name of ${customerId}`,
});
const gc = client();
const reader = { userId: 'user-1', canReadInbox: true };
const row = (part: Row, customerId = 'client-a') => ({
  organizationId: 'org-a',
  customerId,
  ...part,
});
const message = (id: string, body: string, thread: Row = {}, part: Row = {}) => ({
  id,
  externalId: `on-meta-${id}`,
  body,
  direction: 'inbound',
  hiddenAt: null,
  kind: 'comment',
  createdAt: new Date('2026-12-20T10:00:00Z'),
  thread: row({
    platform: 'instagram',
    kind: 'comment',
    contactName: 'Priya Sharma',
    aiLabel: 'praise',
    closedAt: null,
    hiddenAt: null,
    ...thread,
  }),
  ...part,
});

let requests = 0;
const fields = {
  text: 'The vase looks just like the photos.',
  firstName: 'Priya Sharma',
  source: 'google',
  rating: 4,
  layout: 'quote',
  look: 'brand',
  language: 'english',
};
const body = (part: object = {}) =>
  saveReviewCardSchema.parse({
    requestId: `00000000-0000-4000-8000-${String((requests += 1)).padStart(12, '0')}`,
    ...fields,
    consent: true,
    consentNote: 'WhatsApp, 12 Dec',
    caption: 'Thank you',
    channels: { feed: ['ig', 'fb'], pin: ['pin'] },
    ...part,
  });
const save = (part: object = {}, who = reader, where = gc) =>
  reviewCardService.saveDrafts(where, body(part), who);
const drawn = () => vi.mocked(renderReviewPicture).mock.calls.map(([input]) => input);

beforeEach(() => {
  vi.clearAllMocks();
  db.redis.clear();
  db.store = null;
  db.cards = [];
  db.settings = [];
  db.usedMedia = [];
  db.brandKit = {};
  db.media = [
    row({ id: 'photo', name: 'a.jpg', type: 'IMAGE' }),
    row({ id: 'film', name: 'a.mp4', type: 'VIDEO' }),
    row({ id: 'foreign', name: 'b.jpg', type: 'IMAGE' }, 'client-b'),
  ];
  db.messages = [
    message('praise', 'Such lovely work, thank you!'),
    message('foreign', 'Lovely work here too', { customerId: 'client-b' }),
    message('question', 'What does it cost?', { aiLabel: 'question' }),
    message('picture', '[Image] https://example.com/a.jpg'),
    message('ok', 'ok'),
    message('deleted', 'Lovely but taken back', { closedAt: new Date() }),
    message('hidden', 'Lovely but hidden', {}, { hiddenAt: new Date() }),
    message('own', 'Thank you so much', {}, { direction: 'outbound' }),
  ];
  db.channels = [
    row({ id: 'ig', name: 'ig', providerIdentifier: 'instagram' }),
    row({ id: 'fb', name: 'fb', providerIdentifier: 'facebook' }),
    row({ id: 'pin', name: 'pin', providerIdentifier: 'pinterest' }),
    row({ id: 'other', name: 'other', providerIdentifier: 'instagram' }, 'client-b'),
  ];
});

describe('saveDrafts', () => {
  it('saves drafts and the proof of consent, and nothing that goes out', async () => {
    const { drafts, cardId } = await save();
    expect(drafts.map(({ format, channels }) => [format, channels])).toEqual([
      ['feed', ['ig', 'fb']],
      ['pin', ['pin']],
    ]);
    for (const [, post] of vi.mocked(postService.create).mock.calls) {
      expect(post.type).toBe('draft');
    }
    expect(new Set(drafts.map(({ date }) => date)).size).toBe(2);
    expect(db.cards).toEqual([
      expect.objectContaining({
        id: cardId,
        organizationId: 'org-a',
        customerId: 'client-a',
        text: fields.text,
        firstName: 'Priya',
        source: 'google',
        rating: 4,
        consentBy: 'user-1',
        consentAt: expect.any(Date),
        consentNote: 'WhatsApp, 12 Dec',
        inboxMessageId: null,
        postGroups: drafts.map(({ group }) => group),
      }),
    ]);
    // With its text known, no AI looks at the picture.
    expect(mediaService.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: gc.scope,
        alt: `“${fields.text}” Priya. Google review, 4 of 5.`,
      })
    );
    // The log tells that it happened, not who said what.
    expect(JSON.stringify(vi.mocked(logAudit).mock.calls)).not.toMatch(/Priya|vase/);
  });

  it('never saves without consent', () => {
    for (const consent of [false, undefined, 'true', 1]) {
      expect(saveReviewCardSchema.safeParse({ ...body(), consent }).success).toBe(false);
    }
  });

  it('takes a rating of 1 to 5 or none, and gives none by itself', async () => {
    for (const rating of [0, 6, 4.5, '5']) {
      expect(saveReviewCardSchema.safeParse({ ...body(), rating }).success).toBe(false);
    }
    await save({ rating: undefined });
    expect(drawn()[0].rating).toBeNull();
    expect(db.cards[0].rating).toBeNull();
  });

  it('blocks personal data and long reviews until a person decides', async () => {
    const text = `Call 98765 43210. ${'It is lovely. '.repeat(40)}`;
    await expect(save({ text })).rejects.toThrow(/a phone number: 98765 43210/);
    await expect(save({ text, hidePersonal: true })).rejects.toThrow(/shorten it first/);
    await save({ text, hidePersonal: true, shortenTo: 160 });
    expect(drawn()[0].text).toMatch(/^Call …\. It is lovely\. .*…$/);
    expect(db.cards[0].text).toBe(drawn()[0].text);
    expect(JSON.stringify(db.cards)).not.toContain('98765');
    expect(saveReviewCardSchema.safeParse({ ...body(), shortenTo: 5000 }).success).toBe(false);
  });

  it('warns about a claim and still saves', async () => {
    const { warnings } = await save({ text: 'It cured my skin in a week' });
    expect(warnings.join()).toMatch(/cured/);
    expect(db.cards).toHaveLength(1);
  });

  it('says so when the short words lost a “but”', async () => {
    const text = `${'The vase came quickly and it is well made. '.repeat(4)}But it broke.`;
    const { warnings } = await save({ text, shortenTo: 160 });
    expect(warnings.join()).toMatch(/words after “But” are cut off/);
    expect((await save({ text })).warnings).toEqual([]);
  });

  it('uses the client’s own name and colours, never the agency’s', async () => {
    await save();
    expect(drawn()[0].brand).toMatchObject({
      brandName: 'Name of client-a',
      logoDataUri: null,
      primary: '#0F172A',
    });
    db.store = { shopName: 'Client Shop', primaryUrl: 'https://shop.example' };
    await save();
    expect(drawn().at(-1)!.brand.brandName).toBe('Client Shop');
    const pins = vi.mocked(postService.create).mock.calls.map(([, { posts }]) => posts[0].options);
    expect(pins[1]?.pinterest).not.toHaveProperty('link');
    expect(pins[3]?.pinterest?.link).toBe('https://shop.example');
  });

  it('saves once for a double click and a retry', async () => {
    const same = body();
    const run = () => reviewCardService.saveDrafts(gc, same, reader);
    const [first, second] = await Promise.allSettled([run(), run()]);
    expect([first.status, second.status]).toEqual(['fulfilled', 'rejected']);
    expect(await run()).toEqual((first as PromiseFulfilledResult<unknown>).value);
    expect(db.cards).toHaveLength(1);
    expect(postService.create).toHaveBeenCalledTimes(2);
  });

  it('leaves nothing behind when a draft or the proof cannot be saved', async () => {
    vi.mocked(postService.create)
      .mockResolvedValueOnce({ group: 'x' } as never)
      .mockRejectedValueOnce(new Error('database'));
    const same = body();
    const run = () => reviewCardService.saveDrafts(gc, same, reader);
    await expect(run()).rejects.toThrow('database');
    expect(postService.remove).toHaveBeenCalledTimes(1);
    expect(mediaService.remove).toHaveBeenCalledTimes(2);
    expect(db.cards).toEqual([]);

    vi.clearAllMocks();
    vi.mocked(prisma.socialReviewCard.create).mockRejectedValueOnce(new Error('no proof'));
    await expect(run()).rejects.toThrow('no proof');
    expect(postService.remove).toHaveBeenCalledTimes(2);
    expect(mediaService.remove).toHaveBeenCalledTimes(2);
    // And the same press works once the database is back.
    expect((await run()).drafts).toHaveLength(2);
  });

  it('refuses a past date and channels that do not fit or are another client’s', async () => {
    await expect(save({ date: '2020-01-01T10:00:00Z' })).rejects.toThrow(/future/);
    await expect(save({ channels: { feed: ['other'] } })).rejects.toMatchObject({ status: 404 });
    await expect(save({ channels: { feed: ['pin'] } })).rejects.toMatchObject({ status: 400 });
    expect(db.cards).toEqual([]);
    expect(mediaService.upload).not.toHaveBeenCalled();
  });
});

describe('inbox', () => {
  it('lists only readable praise of this client', async () => {
    expect(await reviewCardService.praise(gc)).toEqual([
      {
        id: 'praise',
        text: 'Such lovely work, thank you!',
        firstName: 'Priya',
        source: 'instagram',
        isPrivate: false,
        date: '2026-12-20T10:00:00.000Z',
      },
    ]);
    db.messages = [message('dm', 'Such lovely work', {}, { kind: 'dm' })];
    expect((await reviewCardService.praise(gc))[0].isPrivate).toBe(true);
  });

  const PRAISE = 'Such lovely work, thank you!';
  const later = (minutes: number) => new Date(Date.UTC(2026, 11, 20, 10, minutes));
  const listed = async () => (await reviewCardService.praise(gc)).map(({ id }) => id);

  it('starts without a name when the account does not tell a full one', async () => {
    for (const contactName of ['priya_sharma', 'Priya', 'Mrs Sharma', null]) {
      db.messages = [message('praise', PRAISE, { contactName })];
      expect((await reviewCardService.praise(gc))[0].firstName).toBe('');
    }
  });

  it('refuses a message that was changed or taken back after it was picked', async () => {
    const picked = { inboxMessageId: 'praise', text: PRAISE };
    const refused = { status: 409, message: expect.stringMatching(/changed or took back/) };
    await expect(save({ ...picked, text: 'The best shop in the world!' })).rejects.toMatchObject(
      refused
    );
    db.messages = [message('praise', UNSENT_TEXT)];
    await expect(save(picked)).rejects.toMatchObject(refused);
    // An edit is stored next to the old text.
    db.messages = [
      message('praise', PRAISE),
      message(
        'edit',
        'Not so lovely any more',
        {},
        { externalId: 'on-meta-praise', createdAt: later(5) }
      ),
    ];
    await expect(save(picked)).rejects.toMatchObject(refused);
    const preview = reviewPreviewSchema.parse({ ...fields, ...picked, format: 'feed' });
    await expect(reviewCardService.preview(gc, preview, reader)).rejects.toMatchObject(refused);
    expect(renderReviewPicture).not.toHaveBeenCalled();
    expect(db.cards).toEqual([]);
  });

  it('never uses a line of the inbox itself as the words of a customer', async () => {
    const lines = [
      UNSENT_TEXT,
      '[Message that can only be seen in the app]',
      '[Shared post]\n[Image]',
      '[Button] Get started now',
    ];
    db.messages = lines.map((line, index) => message(`m${index}`, line));
    expect(await listed()).toEqual([]);
    for (const [index, text] of lines.entries()) {
      await expect(save({ inboxMessageId: `m${index}`, text })).rejects.toMatchObject({
        status: 404,
      });
    }
    // Brackets of the customer's own are fine.
    db.messages = [message('own', '[Update] Still lovely after a year')];
    expect(await listed()).toEqual(['own']);
  });

  it('offers only the newest text of an edited comment, and only for this client', async () => {
    const version = (id: string, text: string, minutes: number, part: Row = {}) =>
      message(id, text, {}, { externalId: 'c1', createdAt: later(minutes), ...part });
    db.messages = [
      version('new', 'Lovely, but it broke', 9),
      version('old', 'Lovely in every way', 1),
      message(
        'foreign',
        'Another text here',
        { customerId: 'client-b' },
        {
          externalId: 'c1',
          createdAt: later(20),
        }
      ),
    ];
    expect(await listed()).toEqual(['new']);
    // Two texts of the same moment: nobody knows which one still stands.
    db.messages = [version('a', 'Lovely, but it broke', 1), version('b', 'Lovely in every way', 1)];
    expect(await listed()).toEqual([]);
    // Two messages without an id on the platform have nothing to do with each other.
    db.messages = [
      message('x', 'Lovely in every way', {}, { externalId: null }),
      message('y', 'Lovely colours too', {}, { externalId: null }),
    ];
    expect(await listed()).toEqual(['x', 'y']);
  });

  it('never brings a deleted comment back through another version of it', async () => {
    const part = { externalId: 'c1' };
    db.messages = [
      // The edit arrived after the comment was deleted.
      message('late', 'Lovely in every way!', {}, { ...part, createdAt: later(9) }),
      message('gone', 'Lovely in every way', {}, { ...part, hiddenAt: later(5) }),
    ];
    expect(await listed()).toEqual([]);
    await expect(
      save({ inboxMessageId: 'late', text: 'Lovely in every way!' })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('reads the source of the picked message again', async () => {
    await save({ inboxMessageId: 'praise', text: PRAISE, source: 'google' });
    expect(drawn()[0]).toMatchObject({
      text: 'Such lovely work, thank you!',
      source: 'instagram',
    });
    expect(db.cards[0]).toMatchObject({
      inboxMessageId: 'praise',
      source: 'instagram',
      isPrivate: false,
    });
  });

  it('refuses messages of another client, ones that are gone, and our own', async () => {
    for (const inboxMessageId of ['foreign', 'deleted', 'hidden', 'own', 'nothing']) {
      await expect(save({ inboxMessageId })).rejects.toMatchObject({ status: 404 });
    }
    await expect(
      save({ inboxMessageId: 'praise' }, reader, client('client-a', 'org-b'))
    ).rejects.toMatchObject({ status: 404 });
    expect(renderReviewPicture).not.toHaveBeenCalled();
  });

  it('needs the inbox right to use a message, also for a preview', async () => {
    const stranger = { ...reader, canReadInbox: false };
    await expect(save({ inboxMessageId: 'praise' }, stranger)).rejects.toMatchObject({
      status: 403,
    });
    const preview = reviewPreviewSchema.parse({
      ...fields,
      inboxMessageId: 'praise',
      format: 'feed',
    });
    await expect(reviewCardService.preview(gc, preview, stranger)).rejects.toMatchObject({
      status: 403,
    });
    expect(prisma.socialInboxMessage.findFirst).not.toHaveBeenCalled();
  });
});

describe('photo', () => {
  it('takes a picture of this client’s library and no other', async () => {
    await save({ layout: 'photo', photoId: 'photo', channels: { story: ['ig'] } });
    expect(drawn()[0].photo).toEqual({ mode: 'cover' });
    for (const photoId of ['foreign', 'film', 'nothing']) {
      await expect(save({ layout: 'photo', photoId })).rejects.toMatchObject({ status: 404 });
    }
  });
});

describe('preview', () => {
  const look = async (where = gc) => {
    const body = reviewPreviewSchema.parse({ ...fields, format: 'feed' });
    await reviewCardService.preview(where, body, reader);
    return drawn().at(-1)!.brand;
  };

  it('loads the brand once for a while, and at once when it changed', async () => {
    const where = client('client-preview');
    db.brandKit = { primary_colour: '#111111' };
    await look(where);
    await look(where);
    expect(resolveBrandVisuals).toHaveBeenCalledTimes(1);
    db.brandKit = { primary_colour: '#222222' };
    await look(where);
    expect(resolveBrandVisuals).toHaveBeenCalledTimes(2);
    db.store = { shopName: 'New Shop', primaryUrl: null };
    expect((await look(where)).brandName).toBe('New Shop');
  });
});

describe('cards', () => {
  const all = { canDraft: true };

  it('keeps notes and private words from people who may only look', async () => {
    await save();
    await save({ source: 'whatsapp', text: 'Told you in private' });
    db.messages = [message('dm', 'Such lovely work', {}, { kind: 'dm' })];
    await save({ inboxMessageId: 'dm', text: 'Such lovely work' });
    const looker = (await reviewCardService.overview(gc, { canDraft: false })).cards;
    expect(looker.map(({ text }) => text)).toEqual([fields.text, null, null]);
    expect(looker.map(({ consentNote }) => consentNote)).toEqual([null, null, null]);
    const drafter = (await reviewCardService.overview(gc, all)).cards;
    expect(drafter.map(({ text }) => text)).toEqual([
      fields.text,
      'Told you in private',
      'Such lovely work',
    ]);
    expect(drafter[1].consentNote).toBe('WhatsApp, 12 Dec');
  });

  it('counts the pictures and deletes those that no post uses, when asked to', async () => {
    const { cardId } = await save();
    const ids = db.cards[0].mediaIds as string[];
    expect(ids).toHaveLength(2);
    db.media = [
      ...ids.map((id) => row({ id, type: 'IMAGE' })),
      row({ id: 'photo', type: 'IMAGE' }),
    ];
    db.usedMedia = [ids[0]];
    expect(await reviewCardService.pictures(gc, cardId)).toEqual({ total: 2, unused: 1 });
    await expect(reviewCardService.pictures(client('client-b'), cardId)).rejects.toMatchObject({
      status: 404,
    });

    // A post took it in the meantime: nothing is lost and the person can try again.
    vi.mocked(mediaService.remove).mockRejectedValueOnce(new Error('A post still needs this file'));
    await expect(reviewCardService.remove(gc, cardId, { withPictures: true })).rejects.toThrow(
      /still needs/
    );
    expect(db.cards).toHaveLength(1);

    vi.mocked(mediaService.remove).mockClear();
    await reviewCardService.remove(gc, cardId, { withPictures: true });
    expect(vi.mocked(mediaService.remove).mock.calls).toEqual([[gc.scope, ids[1]]]);
    // Its description held the words.
    expect(mediaRepository.update).toHaveBeenCalledExactlyOnceWith(ids[1], { alt: null });
    expect(db.cards).toEqual([]);
  });

  it('shows the consent, and keeps other clients out', async () => {
    const { cardId } = await save();
    const { cards } = await reviewCardService.overview(gc, all);
    expect(cards).toEqual([
      expect.objectContaining({
        id: cardId,
        consentBy: 'Asha',
        consentNote: 'WhatsApp, 12 Dec',
        drafts: 2,
      }),
    ]);
    for (const stranger of [client('client-b'), client('client-a', 'org-b')]) {
      expect((await reviewCardService.overview(stranger, all)).cards).toEqual([]);
      await expect(
        reviewCardService.remove(stranger, cardId, { withPictures: false })
      ).rejects.toMatchObject({
        status: 404,
      });
    }
    await reviewCardService.remove(gc, cardId, { withPictures: false });
    expect(db.cards).toEqual([]);
    expect(mediaService.remove).not.toHaveBeenCalled();
    expect(postService.remove).not.toHaveBeenCalled();
  });
});

describe('review link', () => {
  const query = { kind: 'svg', size: 1024, language: 'english' } as const;

  it('keeps one link per client and makes codes from that one only', async () => {
    const { reviewUrl } = await reviewCardService.setLink(gc, 'ChIJTESTxxTESTxxTESTxxTEST');
    expect(reviewUrl).toMatch(/^https:\/\/search\.google\.com\/local\/writereview/);
    expect((await reviewCardService.overview(gc, { canDraft: true })).reviewUrl).toBe(reviewUrl);
    expect(await reviewCardService.qr(gc, query)).toMatchObject({
      type: 'image/svg+xml',
      fileName: 'google-review-qr.svg',
    });
    await expect(reviewCardService.qr(client('client-b'), query)).rejects.toMatchObject({
      status: 404,
    });
    expect(
      (await reviewCardService.overview(client('client-b'), { canDraft: true })).reviewUrl
    ).toBeNull();
    expect((await reviewCardService.overview(gc, { canDraft: true })).qrWarnings).toEqual([]);
    db.store = { shopName: 'A very long name of a shop '.repeat(6), primaryUrl: null };
    expect((await reviewCardService.overview(gc, { canDraft: true })).qrWarnings.join()).toMatch(
      /too long for the card/
    );
    await reviewCardService.setLink(gc, '');
    expect((await reviewCardService.overview(gc, { canDraft: true })).reviewUrl).toBeNull();
  });

  it('refuses other addresses', async () => {
    await expect(
      reviewCardService.setLink(gc, 'https://evil.example/review')
    ).rejects.toMatchObject({ status: 400 });
    expect(prisma.socialGrowthSettings.upsert).not.toHaveBeenCalled();
  });
});
