import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  pages: [] as Row[],
  links: [] as Row[],
  items: [] as Row[],
  posts: [] as Row[],
  media: [] as Row[],
  stores: [] as Row[],
  redis: new Map<string, string>(),
  redisDown: false,
  id: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://s.example' }) }));
vi.mock('@/shared/lib/redis', () => ({
  redis: {
    set: async (key: string, value: string) => {
      if (db.redisDown) throw new Error('redis is down');
      if (db.redis.has(key)) return null;
      db.redis.set(key, value);
      return 'OK';
    },
  },
}));
vi.mock('@/shared/lib/prisma', () => {
  /** Enough of a Prisma `where` for these tests, so a scope that is missing shows. */
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (want === undefined) return true;
      if (key === 'OR') return (want as Row[]).some((part) => matches(row, part));
      if (key === 'bioPage')
        return db.pages.some((p) => p.id === row.bioPageId && matches(p, want as Row));
      if (want !== null && typeof want === 'object' && !(want instanceof Date)) {
        const {
          in: list,
          notIn,
          not,
        } = want as { in?: unknown[]; notIn?: unknown[]; not?: unknown };
        if (list) return list.includes(row[key]);
        if (notIn) return !notIn.includes(row[key]);
        return row[key] !== not;
      }
      return row[key] === want;
    });
  const apply = (row: Row, data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const step = (value as { increment?: number } | null)?.increment;
      row[key] = step ? (row[key] as number) + step : value;
      if (key === 'priceCheckedAt' && typeof value === 'string') row[key] = new Date(value);
      if (['look', 'layout'].includes(key) && !Array.isArray(value) && !(value as Row).background)
        row[key] = null;
    }
    return row;
  };
  const table = (rows: () => Row[], defaults: Row = {}) => ({
    findMany: async ({ where }: { where?: Row } = {}) =>
      rows().filter((row) => matches(row, where)),
    findFirst: async ({ where }: { where?: Row } = {}) =>
      rows().find((row) => matches(row, where)) ?? null,
    create: async ({ data }: { data: Row }) => {
      const row = apply({ ...defaults, id: `new-${++db.id}` }, data);
      rows().push(row);
      return row;
    },
    update: async ({ where, data }: { where: Row; data: Row }) =>
      apply(
        rows().find((row) => matches(row, where))!,
        data
      ),
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const found = rows().filter((row) => matches(row, where));
      found.forEach((row) => apply(row, data));
      return { count: found.length };
    },
    deleteMany: async ({ where }: { where: Row }) => {
      for (const row of rows().filter((entry) => matches(entry, where)))
        rows().splice(rows().indexOf(row), 1);
    },
  });
  const whole = (page: Row | null | undefined) => {
    const of = (rows: Row[]) =>
      rows
        .filter((row) => row.bioPageId === page!.id)
        .sort((a, b) => Number(a.position) - Number(b.position));
    return page ? { ...page, links: of(db.links), items: of(db.items) } : null;
  };
  const pages = table(() => db.pages, {
    views: 0,
    look: null,
    layout: null,
    noindex: true,
    deletedAt: null,
    createdAt: new Date(0),
  });
  const items = table(() => db.items, { clicks: 0 });
  const links = table(() => db.links, { clicks: 0 });
  const prisma = {
    socialBioPage: {
      ...pages,
      findMany: async (args: { where: Row }) => (await pages.findMany(args)).map(whole),
      findFirst: async (args: { where: Row }) => whole(await pages.findFirst(args)),
      findUniqueOrThrow: async (args: { where: Row }) => whole(await pages.findFirst(args)),
      create: async ({ data: { links: l, items: i, ...data } }: { data: Row }) => {
        const page = await pages.create({ data });
        for (const row of (l as { create: Row[] }).create)
          await links.create({ data: { ...row, bioPageId: page.id } });
        for (const row of (i as { create: Row[] }).create)
          await items.create({ data: { ...row, bioPageId: page.id } });
        return whole(page);
      },
    },
    socialBioLink: links,
    socialBioItem: items,
    socialPost: table(() => db.posts),
    socialMedia: table(() => db.media),
    socialShopifyStore: table(() => db.stores),
    $transaction: async (run: (tx: unknown) => unknown) => run(prisma),
  };
  return { prisma };
});
// Shopify itself: products by store, so a question to the wrong store finds nothing.
vi.mock('../growth/shopify-products', () => ({
  canReadProducts: ({ scopes }: { scopes: string }) => scopes.includes('read_products'),
  getProduct: vi.fn(),
  listProducts: vi.fn(),
}));
vi.mock('../ai/branded-template.service', () => ({ resolveBrandVisuals: vi.fn() }));
vi.mock('../ai/brand-kit.service', () => ({ brandKitService: { get: vi.fn() } }));
vi.mock('../media/media.service', () => ({ mediaService: {} }));
vi.mock('../posts/post.service', () => ({ postService: {} }));

import type { ClientScope } from '@/shared/server/client-scope';
import { HttpError } from '@/shared/server/http-error';
import type { ShopProduct } from '../../types/product-post';
import { getProduct } from '../growth/shopify-products';
import { saveBioPageSchema } from './bio-page.schema';
import { bioPageService } from './bio-page.service';
import { refreshPrices } from './bio-prices.service';
import { bioPublicService } from './bio-public.service';

const A: ClientScope = { organizationId: 'org', customerIds: ['client-a'] };
const B: ClientScope = { organizationId: 'org', customerIds: ['client-b'] };
const VASE = 'gid://shopify/Product/1';
const LAMP_OF_B = 'gid://shopify/Product/2';
const shop = new Map<string, ShopProduct>();
const product = (id: string, part: Partial<ShopProduct> = {}): ShopProduct => ({
  id,
  title: 'Vase',
  url: 'https://shop.example/vase?utm_source=own',
  photo: 'https://cdn.shopify.com/vase.jpg',
  currency: 'INR',
  publishedAt: null,
  available: true,
  minPrice: 799,
  maxPrice: 799,
  moreVariants: false,
  variants: [
    {
      id: 'gid://shopify/ProductVariant/1',
      title: 'One',
      price: 799,
      compareAtPrice: 999,
      available: true,
      photo: null,
    },
  ],
  ...part,
});
const body = (part: object = {}) =>
  saveBioPageSchema.parse({ title: 'Page', slug: 'page', published: true, ...part });
const vase = { kind: 'product', productId: VASE };
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

beforeEach(() => {
  vi.mocked(getProduct).mockReset();
  vi.mocked(getProduct).mockImplementation(
    async (store, id) => shop.get(`${store.customerId} ${id}`) ?? null
  );
  shop.clear();
  shop.set(`client-a ${VASE}`, product(VASE));
  shop.set(`client-b ${LAMP_OF_B}`, product(LAMP_OF_B, { title: 'Lamp of B' }));
  for (const rows of [db.pages, db.links, db.items, db.posts, db.media, db.stores]) rows.length = 0;
  db.redis.clear();
  db.redisDown = false;
  const row = { organizationId: 'org', deletedAt: null, status: 'READY', type: 'IMAGE' };
  for (const customerId of ['client-a', 'client-b']) {
    db.stores.push({ ...row, customerId, scopes: 'read_products' });
    const media = [
      { id: `m-${customerId}`, url: `/api/social/media/files/${customerId}.jpg`, type: 'image' },
    ];
    db.media.push({ ...row, id: `m-${customerId}`, customerId, path: media[0].url });
    const post = {
      ...row,
      customerId,
      parentPostId: null,
      content: `Hello from ${customerId}`,
      media,
    };
    db.posts.push({
      ...post,
      id: `p-${customerId}`,
      group: `out-${customerId}`,
      state: 'PUBLISHED',
    });
    db.posts.push({ ...post, id: `d-${customerId}`, group: `draft-${customerId}`, state: 'DRAFT' });
  }
});

describe('saving products', () => {
  it('reads name, picture, price and address from the shop of the client', async () => {
    const page = await bioPageService.create(A, body({ items: [vase] }));
    expect(page.items).toMatchObject([
      {
        title: 'Vase',
        price: 799,
        compareAtPrice: 999,
        imageUrl: 'https://cdn.shopify.com/vase.jpg',
      },
    ]);
    expect(db.items[0]).toMatchObject({
      organizationId: 'org',
      customerId: 'client-a',
      active: true,
    });
  });

  it('keeps id and clicks, asks the shop again only for an old price, and survives a busy shop', async () => {
    const page = await bioPageService.create(A, body({ items: [vase] }));
    const [item] = page.items;
    db.items[0].clicks = 7;
    await bioPageService.update(A, page.id, body({ items: [{ ...vase, id: item.id }] }));
    expect(getProduct).toHaveBeenCalledTimes(1);

    db.items[0].priceCheckedAt = minutesAgo(31);
    shop.set(`client-a ${VASE}`, product(VASE, { title: 'New name' }));
    const read = await bioPageService.update(
      A,
      page.id,
      body({ items: [{ ...vase, id: item.id }] })
    );
    expect(read.items).toMatchObject([{ id: item.id, clicks: 7, title: 'New name' }]);

    db.items[0].priceCheckedAt = minutesAgo(31);
    vi.mocked(getProduct).mockRejectedValue(new HttpError(429, 'Shopify is busy.'));
    const kept = await bioPageService.update(
      A,
      page.id,
      body({ items: [{ ...vase, id: item.id }] })
    );
    expect(kept.items).toMatchObject([{ id: item.id, title: 'New name' }]);
    await expect(
      bioPageService.update(
        A,
        page.id,
        body({ items: [{ kind: 'product', productId: LAMP_OF_B }] })
      )
    ).rejects.toMatchObject({ status: 429 });
  });

  it('leaves look, order and items alone when a request does not name them', async () => {
    const look = {
      background: '#FFFFFF',
      button: '#111111',
      buttonStyle: 'pill',
      font: 'geist',
      logoUrl: null,
      coverUrl: null,
      socials: [],
    };
    const page = await bioPageService.create(
      A,
      body({ items: [vase], look, layout: ['links'], noindex: false })
    );
    const after = await bioPageService.update(A, page.id, body({ title: 'Other' }));
    expect(after).toMatchObject({
      title: 'Other',
      look,
      noindex: false,
      items: [{ title: 'Vase' }],
    });
    expect(after.layout).toEqual(['links', 'shop', 'posts']);
    expect(
      (await bioPageService.update(A, page.id, body({ look: null, items: [] }))).look
    ).toBeNull();
    expect(db.items).toHaveLength(0);
  });

  it('refuses a product that is not in the online store, a variant that is gone, and a missing store', async () => {
    shop.set(`client-a ${VASE}`, product(VASE, { url: null }));
    await expect(bioPageService.create(A, body({ items: [vase] }))).rejects.toMatchObject({
      status: 400,
    });
    shop.set(`client-a ${VASE}`, product(VASE));
    const variantId = 'gid://shopify/ProductVariant/99';
    await expect(
      bioPageService.create(A, body({ items: [{ ...vase, variantId }] }))
    ).rejects.toMatchObject({ status: 409 });
    db.stores.length = 0;
    await expect(bioPageService.create(A, body({ items: [vase] }))).rejects.toThrow(
      /no Shopify store/
    );
  });
});

describe('isolation between clients', () => {
  it('finds no product or unpublished post, and no post or picture of another client', async () => {
    const tryItems = (items: object[]) => bioPageService.create(A, body({ items }));
    const post = (postGroup: string) => ({ kind: 'post', postGroup, url: 'https://shop.example' });
    await expect(tryItems([{ kind: 'product', productId: LAMP_OF_B }])).rejects.toMatchObject({
      status: 404,
    });
    await expect(tryItems([post('out-client-b')])).rejects.toMatchObject({ status: 404 });
    await expect(tryItems([post('draft-client-a')])).rejects.toMatchObject({ status: 404 });
    const look = {
      background: '#FFFFFF',
      button: '#111111',
      buttonStyle: 'pill',
      font: 'geist',
      logoUrl: null,
      coverUrl: '/api/social/media/files/client-b.jpg',
      socials: [],
    };
    await expect(bioPageService.create(A, body({ look }))).rejects.toMatchObject({ status: 404 });
    expect(db.pages).toHaveLength(0);
    const page = await tryItems([post('out-client-a')]);
    expect(page.items).toMatchObject([
      {
        title: 'Hello from client-a',
        imageUrl: '/api/social/media/files/client-a.jpg',
        productId: null,
      },
    ]);
  });

  it('cannot open, change or delete a page of another client', async () => {
    const page = await bioPageService.create(A, body());
    expect(await bioPageService.list(B)).toEqual([]);
    await expect(bioPageService.update(B, page.id, body())).rejects.toMatchObject({ status: 404 });
    await expect(bioPageService.remove(B, page.id)).rejects.toMatchObject({ status: 404 });
  });

  it('never touches an item whose id belongs to another page', async () => {
    const mine = await bioPageService.create(A, body({ items: [vase] }));
    const lamp = { kind: 'product', productId: LAMP_OF_B };
    const theirs = await bioPageService.create(B, body({ slug: 'b', items: [lamp] }));
    const stolen = { ...vase, id: theirs.items[0].id };
    const after = await bioPageService.update(A, mine.id, body({ items: [stolen] }));
    expect(after.items[0].id).not.toBe(theirs.items[0].id);
    expect(db.items.find(({ id }) => id === theirs.items[0].id)).toMatchObject({
      title: 'Lamp of B',
    });
  });

  it('uses the client of the page, also when "All clients" is on screen', async () => {
    const page = await bioPageService.create(A, body());
    const all: ClientScope = { organizationId: 'org', customerIds: 'all' };
    const lamp = { kind: 'product', productId: LAMP_OF_B };
    await expect(
      bioPageService.update(all, page.id, body({ items: [lamp] }))
    ).rejects.toMatchObject({ status: 404 });
    expect((await bioPageService.update(all, page.id, body({ items: [vase] }))).items).toHaveLength(
      1
    );
  });
});

describe('addresses', () => {
  it('takes only https for a new one and keeps an old http one', async () => {
    const link = (url: string) => ({ links: [{ label: 'Shop', url }] });
    await expect(bioPageService.create(A, body(link('http://old.example')))).rejects.toMatchObject({
      status: 400,
    });
    const page = await bioPageService.create(A, body(link('https://new.example')));
    db.links[0].url = 'http://old.example';
    db.pages[0].avatarUrl = 'http://old.example/a.png';
    const old = { ...link('http://old.example'), avatarUrl: 'http://old.example/a.png' };
    await expect(bioPageService.update(A, page.id, body(old))).resolves.toBeTruthy();
    const foreign = body({ avatarUrl: 'https://other.example/a.png' });
    await expect(bioPageService.update(A, page.id, foreign)).rejects.toMatchObject({ status: 400 });
  });
});

describe('the public page', () => {
  it('is only there while it is published, and names no address', async () => {
    await bioPageService.create(
      A,
      body({ items: [vase], links: [{ label: 'Site', url: 'https://secret.example' }] })
    );
    const result = await bioPublicService.getPage('page');
    expect(result?.page.items).toMatchObject([
      { title: 'Vase', price: { price: '₹799', percent: 20 } },
    ]);
    expect(JSON.stringify(result?.page)).not.toMatch(
      /secret\.example|shop\.example|gid:|clicks|client-a/
    );
    expect(result?.pricesAreOld).toBe(false);
    db.pages[0].published = false;
    expect(await bioPublicService.getPage('page')).toBeNull();
    Object.assign(db.pages[0], { published: true, deletedAt: new Date() });
    expect(await bioPublicService.getPage('page')).toBeNull();
  });

  it('ignores a stored look that is not a look', async () => {
    await bioPageService.create(A, body());
    db.pages[0].look = { background: 'red;}</style><script>' };
    expect((await bioPublicService.getPage('page'))?.page.look).toBeNull();
  });
});

describe('a tap on an item', () => {
  it('adds only the marks that are missing', async () => {
    const page = await bioPageService.create(A, body({ items: [vase] }));
    const { id } = page.items[0];
    expect(await bioPublicService.resolveItem(id)).toBe(
      `https://shop.example/vase?utm_source=own&utm_medium=social&utm_content=${id}`
    );
    db.items[0].targetUrl = 'https://shop.example/vase';
    expect(await bioPublicService.resolveItem(id)).toBe(
      `https://shop.example/vase?utm_source=bio&utm_medium=social&utm_content=${id}`
    );
    db.items[0].targetUrl = 'javascript:alert(1)';
    expect(await bioPublicService.resolveItem(id)).toBeNull();
  });

  it('goes nowhere from a page that is not published or deleted, or without such an item', async () => {
    const page = await bioPageService.create(A, body({ items: [vase] }));
    const { id } = page.items[0];
    expect(await bioPublicService.resolveItem('nope')).toBeNull();
    db.pages[0].published = false;
    expect(await bioPublicService.resolveItem(id)).toBeNull();
    Object.assign(db.pages[0], { published: true, deletedAt: new Date() });
    expect(await bioPublicService.resolveItem(id)).toBeNull();
  });
});

describe('refreshing prices', () => {
  const oldPage = async (items: object[] = [vase]) => {
    const page = await bioPageService.create(A, body({ items }));
    db.items.forEach((item) => (item.priceCheckedAt = minutesAgo(31)));
    vi.mocked(getProduct).mockClear();
    return page;
  };

  it('is due after 30 minutes and runs once per page at a time', async () => {
    const page = await oldPage();
    expect((await bioPublicService.getPage('page'))?.pricesAreOld).toBe(true);
    shop.set(
      `client-a ${VASE}`,
      product(VASE, { minPrice: 699, variants: [{ ...product(VASE).variants[0], price: 699 }] })
    );
    await Promise.all([refreshPrices(page.id), refreshPrices(page.id), refreshPrices(page.id)]);
    expect(getProduct).toHaveBeenCalledTimes(1);
    expect(db.items[0]).toMatchObject({ price: 699 });
    expect((await bioPublicService.getPage('page'))?.pricesAreOld).toBe(false);
  });

  it('hides a product that the shop stopped selling, and shows it again when it is back', async () => {
    const page = await oldPage();
    shop.delete(`client-a ${VASE}`);
    await refreshPrices(page.id);
    expect((await bioPublicService.getPage('page'))?.page.items).toEqual([]);
    shop.set(`client-a ${VASE}`, product(VASE));
    db.redis.clear();
    db.items[0].priceCheckedAt = minutesAgo(31);
    await refreshPrices(page.id);
    expect((await bioPublicService.getPage('page'))?.page.items).toHaveLength(1);
  });

  it('keeps the picture of a post', async () => {
    const page = await oldPage([{ kind: 'post', postGroup: 'out-client-a', productId: VASE }]);
    await refreshPrices(page.id);
    expect(db.items[0]).toMatchObject({
      title: 'Vase',
      imageUrl: '/api/social/media/files/client-a.jpg',
    });
  });

  it('keeps the page and stops showing the price when the shop does not answer', async () => {
    const page = await oldPage();
    vi.mocked(getProduct).mockRejectedValue(new HttpError(502, 'Shopify is down'));
    await expect(refreshPrices(page.id)).rejects.toThrow('down');
    // The lock stays, so the next visit does not ask again at once.
    await refreshPrices(page.id);
    expect(getProduct).toHaveBeenCalledTimes(1);
    expect((await bioPublicService.getPage('page'))?.page.items[0].price).toMatchObject({
      state: 'price',
    });
    db.items[0].priceCheckedAt = minutesAgo(361);
    expect((await bioPublicService.getPage('page'))?.page.items).toMatchObject([
      { title: 'Vase', price: { state: 'ask' } },
    ]);
  });

  it('asks nobody without the lock, a store or the permission', async () => {
    const page = await oldPage();
    db.redisDown = true;
    await expect(refreshPrices(page.id)).rejects.toThrow('redis');
    db.redisDown = false;
    db.stores.find((store) => store.customerId === 'client-a')!.scopes = 'read_orders';
    await refreshPrices(page.id);
    expect(getProduct).not.toHaveBeenCalled();
  });

  it('reads at most 12 products in one visit', async () => {
    const page = await oldPage();
    for (let n = 10; n < 30; n += 1) {
      db.items.push({ ...db.items[0], id: `x${n}`, productId: `gid://shopify/Product/${n}` });
    }
    await refreshPrices(page.id);
    expect(getProduct).toHaveBeenCalledTimes(12);
  });
});
