import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ role: 'MEMBER', permissions: [] as string[] }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'podo_client' ? { value: 'client-a' } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: session.permissions }],
    },
    socialCustomer: { findFirst: async () => ({ id: 'client-a', name: 'Client A' }) },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({
  getCurrentUser: async () => ({
    id: 'user-1',
    role: session.role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  }),
}));
vi.mock('@/shared/server/current-organization', () => ({
  getCurrentOrganization: async () => ({ id: 'org-a' }),
}));
vi.mock('@/shared/server/rate-limit', () => ({
  assertRateLimit: vi.fn(),
  assertRateLimitOf: vi.fn(),
}));
vi.mock('@/modules/social/server/growth/product-post/product-post.service', () => ({
  productPostService: {
    products: vi.fn(async () => ({ state: 'no-store' })),
    preview: vi.fn(async () => ({ data: Buffer.from('jpeg'), warnings: ['Name “दीया” is cut'] })),
    saveDrafts: vi.fn(async () => ({ drafts: [], warnings: [] })),
  },
}));

import { PICTURE_WARNINGS_HEADER } from '@/modules/social/config/product-post';
import { productPostService } from '@/modules/social/server/growth/product-post/product-post.service';
import { HttpError } from '@/shared/server/http-error';
import { assertRateLimitOf } from '@/shared/server/rate-limit';
import { POST as preview } from './preview/route';
import { GET as products } from './products/route';
import { POST as save } from './route';

const URL = 'https://social.example.com/api/social/growth/product-post';
const post = (body: unknown) =>
  new NextRequest(URL, { method: 'POST', body: JSON.stringify(body) });
const design = { layout: 'clean', look: 'light', language: 'english' };
const productId = 'gid://shopify/Product/1';
const shown = { price: 799, oldPrice: null, from: false, percent: null, variant: null };
const picture = { productId, shown, format: 'feed', ...design };
const drafts = {
  requestId: '3f0c1f5e-52a3-4f0b-9a55-0a6a3a3f3b11',
  items: [{ productId, shown }],
  caption: 'Hello',
  channels: { feed: ['ig'] },
  ...design,
};

beforeEach(() => {
  vi.clearAllMocks();
  session.role = 'MEMBER';
  session.permissions = [];
});

describe('rights', () => {
  it('lets somebody who may only look see the products and nothing more', async () => {
    session.permissions = ['view'];
    expect((await products(new NextRequest(`${URL}/products?q=vase`))).status).toBe(200);
    expect((await preview(post(picture))).status).toBeGreaterThanOrEqual(403);
    expect((await save(post(drafts))).status).toBeGreaterThanOrEqual(403);
    expect(productPostService.preview).not.toHaveBeenCalled();
    expect(productPostService.saveDrafts).not.toHaveBeenCalled();
  });

  it('reads one product by its id, and no made-up id', async () => {
    session.permissions = ['view'];
    const one = (id: string) => new NextRequest(`${URL}/products?${new URLSearchParams({ id })}`);
    expect((await products(one(productId))).status).toBe(200);
    expect(productPostService.products).toHaveBeenCalledWith(
      { organizationId: 'org-a', customerIds: ['client-a'] },
      { id: productId }
    );
    expect((await products(one('1 OR 1=1'))).status).toBe(400);
  });

  it('lets somebody with the draft right make drafts for the client on screen', async () => {
    session.permissions = ['view', 'draft'];
    expect((await save(post(drafts))).status).toBe(200);
    expect(productPostService.saveDrafts).toHaveBeenCalledWith(
      { organizationId: 'org-a', customerIds: ['client-a'] },
      expect.objectContaining({ caption: 'Hello', duplicatesOk: false })
    );
  });
});

describe('preview', () => {
  beforeEach(() => {
    session.role = 'ADMIN';
  });

  it('answers a picture that is not kept, with its warnings', async () => {
    const response = await preview(post(picture));
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(decodeURIComponent(response.headers.get(PICTURE_WARNINGS_HEADER)!))).toEqual([
      'Name “दीया” is cut',
    ]);
  });

  it('hands over the signal of the request, so a cancelled one is not drawn', async () => {
    const request = post(picture);
    await preview(request);
    expect(vi.mocked(productPostService.preview).mock.calls[0][2]).toBe(request.signal);
    vi.mocked(productPostService.preview).mockRejectedValueOnce(new HttpError(499, 'Cancelled'));
    expect((await preview(post(picture))).status).toBe(499);
  });

  it('stops after too many', async () => {
    vi.mocked(assertRateLimitOf).mockRejectedValueOnce(new HttpError(429, 'Too many previews.'));
    expect((await preview(post(picture))).status).toBe(429);
    expect(productPostService.preview).not.toHaveBeenCalled();
  });
});
