import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  stores: [] as Record<string, unknown>[],
  channels: [] as Record<string, unknown>[],
  media: [] as { id: string; organizationId: string; customerId: string; originalName: string }[],
  posts: [] as Record<string, unknown>[],
  redis: new Map<string, string>(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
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
  type Where = { organizationId: string; customerId?: string };
  const owned = (rows: Record<string, unknown>[], { organizationId, customerId }: Where) =>
    rows.filter((row) => row.organizationId === organizationId && row.customerId === customerId);
  return {
    prisma: {
      socialShopifyStore: {
        findFirst: async ({ where }: { where: Where }) => owned(db.stores, where)[0] ?? null,
      },
      socialIntegration: {
        findMany: async ({ where }: { where: Where & { id: { in: string[] } } }) =>
          owned(db.channels, where).filter((row) => where.id.in.includes(row.id as string)),
      },
      socialMedia: {
        findMany: async ({
          where,
        }: {
          where: Where & { OR: { originalName: { startsWith: string } }[] };
        }) =>
          (owned(db.media, where) as typeof db.media).filter((row) =>
            where.OR.some(({ originalName }) =>
              row.originalName.startsWith(originalName.startsWith)
            )
          ),
      },
      socialPost: { findMany: async ({ where }: { where: Where }) => owned(db.posts, where) },
      // This client approves posts before they go out.
      socialCustomer: { findMany: vi.fn(async () => [{ id: 'client-a', name: 'Client A' }]) },
      clientApprover: { count: async () => 1 },
    },
  };
});
vi.mock('../../portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn() },
}));
vi.mock('../../integrations/core/integration.registry', () => ({
  integrationRegistry: { get: vi.fn() },
}));
vi.mock('../../integrations/integration.repository', () => ({
  integrationRepository: {
    findManyByIds: vi.fn(async (organizationId: string, ids: string[]) =>
      db.channels.filter(
        (row) => row.organizationId === organizationId && ids.includes(row.id as string)
      )
    ),
  },
}));
vi.mock('../../media/media.repository', () => ({
  mediaRepository: {
    findManyByIds: async (_: string, ids: string[]) =>
      db.media
        .filter((row) => ids.includes(row.id))
        .map((row) => ({ ...row, path: '/x.jpg', type: 'IMAGE', format: 'POST', alt: 'alt' })),
  },
}));
vi.mock('../../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('../../tags/tag.repository', () => ({ tagRepository: { findManyByIds: vi.fn() } }));
vi.mock('../../tags/tag.service', () => ({ toTagItem: vi.fn() }));
vi.mock('../../posts/post.repository', () => ({
  postRepository: {
    createGroup: vi.fn(),
    findGroup: vi.fn(async () => []),
    findTakenDates: vi.fn(async () => []),
    softDeleteGroup: vi.fn(async () => 1),
  },
}));
vi.mock('../../posts/recurrence.service', () => ({
  recurrenceService: { saveForGroup: vi.fn(), deactivateForGroup: vi.fn() },
}));
vi.mock('../../media/media.service', () => ({
  mediaService: {
    upload: vi.fn(
      async ({
        scope,
        fileName,
      }: {
        scope: { organizationId: string; customerIds: string[] };
        fileName: string;
      }) => {
        const id = `m${db.media.length + 1}`;
        db.media.push({
          id,
          organizationId: scope.organizationId,
          customerId: scope.customerIds[0],
          originalName: fileName,
        });
        return { id };
      }
    ),
    setAlt: vi.fn(),
    remove: vi.fn(async () => undefined),
  },
}));
vi.mock('../../ai/brand-kit.service', () => ({
  brandKitService: {
    get: vi.fn(async () => ({
      brand_name: '',
      logo_url: '',
      primary_colour: '',
      accent_colour: '',
      languages: 'Hinglish',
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
vi.mock('../shopify-products', () => ({
  canReadProducts: (store: { scopes: string }) => store.scopes.includes('read_products'),
  getProduct: vi.fn(),
  listProducts: vi.fn(async () => ({ products: [], nextCursor: null })),
}));
vi.mock('./product-photo', () => ({ productPhoto: vi.fn(async () => ({ mode: 'cover' })) }));
vi.mock('./product-picture', () => ({
  renderProductPicture: vi.fn(async () => ({ data: Buffer.from('jpeg'), warnings: [] })),
}));

import { mediaService } from '../../media/media.service';
import { postRepository, type CreateGroupData } from '../../posts/post.repository';
import { portalApprovalAlertService } from '../../portal/portal-approval-alert.service';
import { publishQueue } from '../../publishing/publish.queue';
import { getProduct } from '../shopify-products';
import { productPhoto } from './product-photo';
import { renderProductPicture } from './product-picture';
import { saveProductPostSchema } from './product-post.schema';
import { productPostService } from './product-post.service';

const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
const pid = (number: number) => `gid://shopify/Product/${number}`;
const channel = (id: string, providerIdentifier: string, customerId = 'client-a') => ({
  id,
  name: id,
  providerIdentifier,
  customerId,
  organizationId: 'org-a',
  postingTimes: [],
});
const shown = { price: 799, oldPrice: null, from: false, percent: null, variant: null };
const pick = (number: number, part: object = {}) => ({ productId: pid(number), shown, ...part });
let requests = 0;
const body = (part: object = {}) =>
  saveProductPostSchema.parse({
    requestId: `00000000-0000-4000-8000-${String((requests += 1)).padStart(12, '0')}`,
    items: [pick(1)],
    layout: 'price-card',
    look: 'brand',
    language: 'english',
    caption: 'Hello',
    channels: { feed: ['ig', 'fb', 'li'] },
    ...part,
  });
const products = (count: number) => Array.from({ length: count }, (_, index) => pick(index + 1));
const groups = () =>
  vi.mocked(postRepository.createGroup).mock.calls.map(([data]) => data as CreateGroupData);

beforeEach(() => {
  vi.clearAllMocks();
  db.redis.clear();
  db.media = [];
  db.posts = [];
  db.stores = [
    {
      id: 's',
      organizationId: 'org-a',
      customerId: 'client-a',
      scopes: 'read_products',
      shopName: 'Client Shop',
    },
  ];
  db.channels = [
    channel('ig', 'instagram'),
    channel('fb', 'facebook'),
    channel('li', 'linkedin-page'),
    channel('pin', 'pinterest'),
    channel('other', 'instagram', 'client-b'),
  ];
  vi.mocked(getProduct).mockImplementation(async (_, id) => ({
    id,
    title: `Vase ${id.split('/').pop()}`,
    url: `https://shop.example/products/${id.split('/').pop()}`,
    photo: 'https://cdn.shopify.com/a.jpg',
    currency: 'INR',
    publishedAt: null,
    available: true,
    minPrice: 799,
    maxPrice: 799,
    moreVariants: false,
    variants: [
      {
        id: `v${id}`,
        title: 'Default Title',
        price: 799,
        compareAtPrice: null,
        available: true,
        photo: null,
      },
    ],
  }));
});

describe('saveDrafts', () => {
  it('makes drafts only, also for a client who approves posts, and tells nobody', async () => {
    const { drafts } = await productPostService.saveDrafts(
      scope,
      body({ channels: { feed: ['ig', 'fb', 'li'], story: ['ig'], pin: ['pin'] } })
    );
    expect(drafts.map(({ format, channels }) => [format, channels])).toEqual([
      ['feed', ['ig']],
      ['feed', ['fb', 'li']],
      ['story', ['ig']],
      ['pin', ['pin']],
    ]);
    expect(groups()).toHaveLength(4);
    for (const { state, creationMethod, organizationId } of groups()) {
      expect({ state, creationMethod, organizationId }).toEqual({
        state: 'DRAFT',
        creationMethod: 'WEB',
        organizationId: 'org-a',
      });
    }
    for (const [jobs] of vi.mocked(publishQueue.schedule).mock.calls) expect(jobs).toEqual([]);
    expect(portalApprovalAlertService.notifyClientApprovalNeeded).not.toHaveBeenCalled();
  });

  it('gives Instagram "Link in bio" and the others the link', async () => {
    await productPostService.saveDrafts(scope, body());
    const [instagram, others] = groups();
    expect(instagram.threads[0].values[0].content).toBe('Hello\n\nLink in bio.');
    for (const thread of others.threads) {
      expect(thread.values[0].content).toBe('Hello\n\nhttps://shop.example/products/1');
    }
    // One picture serves both posts.
    expect(renderProductPicture).toHaveBeenCalledTimes(1);
  });

  it('makes one carousel in the picked order, three stories and a pin of five', async () => {
    const items = products(6).reverse();
    const { warnings } = await productPostService.saveDrafts(
      scope,
      body({ items, channels: { feed: ['fb'], story: ['fb'], pin: ['pin'] } })
    );
    const [feed, ...rest] = groups();
    const names = feed.threads[0].values[0].media.map(
      ({ id }) => db.media.find((row) => row.id === id)!.originalName
    );
    expect(names).toEqual([6, 5, 4, 3, 2, 1].map((n) => `product-${n}-price-card-feed.jpg`));
    expect(rest.map((group) => group.threads[0].values[0].media.length)).toEqual([1, 1, 1, 5]);
    expect(rest[3].threads[0].options).toEqual({
      pinterest: {
        title: 'Vase 6',
        link: 'https://shop.example/products/6',
        altText: 'Vase 6, ₹799; Vase 5, ₹799; Vase 4, ₹799; Vase 3, ₹799; Vase 2, ₹799',
        carousel: true,
      },
    });
    expect(warnings).toEqual([
      'Only the first 3 products got a story.',
      'The pin shows the first 5 products.',
    ]);
    expect(mediaService.setAlt).toHaveBeenCalledWith(scope, expect.any(String), 'Vase 6, ₹799');
  });

  it('never lets the AI look at its own pictures', async () => {
    await productPostService.saveDrafts(scope, body());
    expect(mediaService.upload).toHaveBeenCalledWith(expect.objectContaining({ describe: false }));
  });

  it('shows the client’s own name instead of the agency’s branding', async () => {
    await productPostService.saveDrafts(scope, body());
    expect(vi.mocked(renderProductPicture).mock.calls[0][0].brand).toMatchObject({
      brandName: 'Client Shop',
      logoDataUri: null,
      primary: '#0F172A',
      accent: '#0F172A',
    });
  });

  it('saves once for a double click and a retry', async () => {
    const same = body();
    const [first, second] = await Promise.allSettled([
      productPostService.saveDrafts(scope, same),
      productPostService.saveDrafts(scope, same),
    ]);
    expect([first.status, second.status]).toEqual(['fulfilled', 'rejected']);
    const again = await productPostService.saveDrafts(scope, same);
    expect(again).toEqual((first as PromiseFulfilledResult<unknown>).value);
    await expect(
      productPostService.saveDrafts(scope, { ...same, caption: 'Other' })
    ).rejects.toMatchObject({ status: 409 });
    expect(groups()).toHaveLength(2);
  });

  it('leaves nothing behind when it fails halfway, and may be tried again', async () => {
    vi.mocked(postRepository.createGroup)
      .mockResolvedValueOnce(undefined as never)
      .mockRejectedValueOnce(new Error('database'));
    const same = body();
    await expect(productPostService.saveDrafts(scope, same)).rejects.toThrow('database');
    expect(postRepository.softDeleteGroup).toHaveBeenCalledTimes(1);
    expect(mediaService.remove).toHaveBeenCalledTimes(1);
    expect((await productPostService.saveDrafts(scope, same)).drafts).toHaveLength(2);
  });

  it('asks before a second open post with the same product', async () => {
    db.media.push({ ...scopeRow('client-a'), id: 'old', originalName: 'product-1-offer-feed.jpg' });
    db.media.push({ ...scopeRow('client-a'), id: 'x', originalName: 'product-11-offer-feed.jpg' });
    db.posts = [
      {
        ...scopeRow('client-a'),
        state: 'QUEUE',
        publishDate: new Date('2027-01-05T05:30:00Z'),
        media: [{ id: 'old' }],
      },
    ];
    await expect(productPostService.saveDrafts(scope, body())).rejects.toMatchObject({
      status: 409,
      details: { duplicates: [{ productId: pid(1), state: 'queue' }] },
    });
    expect(groups()).toHaveLength(0);
    await productPostService.saveDrafts(scope, body({ duplicatesOk: true }));
    expect(groups()).toHaveLength(2);
  });

  it('refuses sold out, unpublished and wrongly dressed products', async () => {
    const product = await getProduct({} as never, pid(1));
    vi.mocked(getProduct).mockResolvedValue({
      ...product!,
      available: false,
      variants: [{ ...product!.variants[0], available: false }],
    });
    await expect(productPostService.saveDrafts(scope, body())).rejects.toThrow(/Sold out/);
    await productPostService.saveDrafts(scope, body({ items: [pick(1, { soldOutOk: true })] }));
    vi.mocked(getProduct).mockResolvedValue({ ...product!, url: null });
    await expect(productPostService.saveDrafts(scope, body())).rejects.toThrow(/not published/);
    vi.mocked(getProduct).mockResolvedValue(product);
    for (const layout of ['offer', 'new-arrival']) {
      await expect(productPostService.saveDrafts(scope, body({ layout }))).rejects.toMatchObject({
        status: 400,
      });
    }
  });

  it('keeps to the client and to channels that take the format', async () => {
    const save = (channels: object) => productPostService.saveDrafts(scope, body({ channels }));
    await expect(save({ feed: ['other'] })).rejects.toMatchObject({ status: 404 });
    await expect(save({ feed: ['pin'] })).rejects.toMatchObject({ status: 400 });
    await expect(save({ story: ['li'] })).rejects.toMatchObject({ status: 400 });
    // Another client has no store here, and another organisation does not see this one.
    for (const stranger of [
      { organizationId: 'org-a', customerIds: ['client-b'] },
      { organizationId: 'org-b', customerIds: ['client-a'] },
    ]) {
      await expect(productPostService.saveDrafts(stranger, body())).rejects.toMatchObject({
        status: expect.any(Number),
      });
      expect(await productPostService.products(stranger, {})).toEqual({ state: 'no-store' });
    }
    await expect(
      productPostService.saveDrafts({ organizationId: 'org-a', customerIds: 'all' }, body())
    ).rejects.toMatchObject({ status: 400 });
    expect(groups()).toHaveLength(0);
    expect(renderProductPicture).not.toHaveBeenCalled();
  });

  it('names the variant and links to it wherever its price stands', async () => {
    const product = (await getProduct({} as never, pid(1)))!;
    const [first] = product.variants;
    const id = 'gid://shopify/ProductVariant/77';
    vi.mocked(getProduct).mockResolvedValue({
      ...product,
      maxPrice: 1499,
      variants: [
        { ...first, id, title: 'Single', compareAtPrice: 999 },
        { ...first, id: 'gid://shopify/ProductVariant/78', title: 'Double', price: 1499 },
      ],
    });
    const single = { ...shown, oldPrice: 999, percent: 20, variant: 'Single' };
    await productPostService.saveDrafts(
      scope,
      body({
        items: [pick(1, { variantId: id, shown: single, pictureName: 'Vase' })],
        channels: { feed: ['fb'], pin: ['pin'] },
      })
    );
    const link = 'https://shop.example/products/1?variant=77';
    const [feed, pin] = groups();
    expect(feed.threads[0].values[0].content).toBe(`Hello\n\n${link}`);
    expect(pin.threads[0].options).toMatchObject({
      pinterest: { title: 'Vase 1, Single', link, altText: 'Vase 1, Single, ₹799' },
    });
    expect(mediaService.setAlt).toHaveBeenCalledWith(scope, 'm1', 'Vase 1, Single, ₹799');
    expect(vi.mocked(renderProductPicture).mock.calls[0][0]).toMatchObject({
      card: { product: 'Vase 1', variant: 'Single' },
      pictureName: 'Vase',
    });
  });

  it('stops when the shop has another price or variant than the screen showed', async () => {
    const product = (await getProduct({} as never, pid(1)))!;
    const changed = {
      ...product,
      minPrice: 899,
      maxPrice: 899,
      variants: [{ ...product.variants[0], price: 899 }],
    };
    vi.mocked(getProduct).mockResolvedValue(changed);
    await expect(productPostService.saveDrafts(scope, body())).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/changed in Shopify: Vase 1/),
      details: { products: [changed] },
    });
    const variantId = 'gid://shopify/ProductVariant/404';
    await expect(
      productPostService.saveDrafts(scope, body({ items: [pick(1, { variantId })] }))
    ).rejects.toMatchObject({ status: 409, details: { products: [changed] } });
    expect(renderProductPicture).not.toHaveBeenCalled();
    await productPostService.saveDrafts(
      scope,
      body({ items: [pick(1, { shown: { ...shown, price: 899 } })] })
    );
    expect(groups()).toHaveLength(2);
  });

  it('asks for a name that the picture font can write', async () => {
    const product = (await getProduct({} as never, pid(1)))!;
    vi.mocked(getProduct).mockResolvedValue({ ...product, title: 'பட்டு சேலை' });
    await expect(productPostService.saveDrafts(scope, body())).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Name on the picture'),
    });
    await productPostService.saveDrafts(
      scope,
      body({ items: [pick(1, { pictureName: ' Silk saree ' })] })
    );
    expect(vi.mocked(renderProductPicture).mock.calls[0][0].pictureName).toBe('Silk saree');
    // Everywhere else the product keeps its real name.
    expect(mediaService.setAlt).toHaveBeenCalledWith(scope, 'm1', 'பட்டு சேலை, ₹799');
  });

  it('gives the drafts of one save different times', async () => {
    const { drafts } = await productPostService.saveDrafts(
      scope,
      body({ items: products(3), channels: { feed: ['ig', 'fb'], story: ['ig'], pin: ['pin'] } })
    );
    const dates = drafts.map(({ date }) => date);
    expect(dates).toHaveLength(6);
    expect(new Set(dates).size).toBe(6);
    expect(dates).toEqual([...dates].sort());
    const date = '2099-01-05T05:30:00.000Z';
    const planned = await productPostService.saveDrafts(scope, body({ date }));
    expect(planned.drafts.map((draft) => draft.date)).toEqual([date, date]);
  });

  it('takes a picture away that got no alt text', async () => {
    vi.mocked(mediaService.setAlt).mockRejectedValueOnce(new Error('database'));
    await expect(productPostService.saveDrafts(scope, body())).rejects.toThrow('database');
    expect(mediaService.remove).toHaveBeenCalledWith(scope, 'm1');
    expect(groups()).toHaveLength(0);
  });

  it('does not plan a draft in the past', async () => {
    const date = '2020-01-01T00:00:00Z';
    await expect(productPostService.saveDrafts(scope, body({ date }))).rejects.toThrow(/future/);
  });
});

const scopeRow = (customerId: string) => ({ organizationId: 'org-a', customerId });

describe('preview', () => {
  const preview = (part: object = {}, signal?: AbortSignal) =>
    productPostService.preview(
      scope,
      {
        ...pick(9),
        format: 'feed',
        layout: 'clean',
        look: 'light',
        language: 'english',
        ...part,
      },
      signal
    );

  it('asks the shop once for one design, and again when its price changed', async () => {
    await preview();
    await preview({ format: 'story' });
    expect(getProduct).toHaveBeenCalledTimes(1);
    await preview({ shown: { ...shown, price: 899 } });
    expect(getProduct).toHaveBeenCalledTimes(2);
  });

  it('neither loads a photo nor draws for somebody who went on', async () => {
    const gone = new AbortController();
    gone.abort();
    await expect(preview({}, gone.signal)).rejects.toMatchObject({ status: 499 });
    const during = new AbortController();
    vi.mocked(productPhoto).mockImplementationOnce(async () => {
      during.abort();
      return { mode: 'cover' } as never;
    });
    await expect(preview({}, during.signal)).rejects.toMatchObject({ status: 499 });
    expect(productPhoto).toHaveBeenCalledTimes(1);
    expect(renderProductPicture).not.toHaveBeenCalled();
  });
});

describe('products', () => {
  it('says what is missing', async () => {
    expect(await productPostService.products(scope, {})).toMatchObject({
      state: 'ok',
      language: 'hinglish',
      brandReady: false,
    });
    db.stores[0].scopes = 'read_orders';
    expect(await productPostService.products(scope, {})).toEqual({ state: 'no-permission' });
  });
});

it('makes pictures for other code', async () => {
  const pictures = await productPostService.makePictures(scope, {
    productId: pid(1),
    layout: 'clean',
    look: 'light',
    formats: ['feed', 'story'],
  });
  expect(pictures).toEqual([
    { format: 'feed', mediaId: 'm1', alt: 'Vase 1, ₹799' },
    { format: 'story', mediaId: 'm2', alt: 'Vase 1, ₹799' },
  ]);
  expect(vi.mocked(renderProductPicture).mock.calls[0][0].language).toBe('hinglish');
  expect(postRepository.createGroup).not.toHaveBeenCalled();
});

describe('saveProductPostSchema', () => {
  it.each([
    [{ items: [] }],
    [{ items: products(11) }],
    [{ items: [...products(1), ...products(1)] }],
    [{ items: [pick(1, { productId: 'gid://shopify/Product/1" OR 1' })] }],
    [{ items: [{ productId: pid(1) }] }],
    [{ items: [pick(1, { pictureName: 'x'.repeat(81) })] }],
    [{ channels: {} }],
    [{ caption: '  ' }],
    [{ coupon: 'SAVE 10' }],
    [{ layout: 'review' }],
  ])('refuses %j', (part) => {
    expect(() => body(part)).toThrow();
  });
});
