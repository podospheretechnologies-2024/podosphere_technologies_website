import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ permissions: [] as string[] }));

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
    role: 'MEMBER',
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  }),
}));
vi.mock('@/shared/server/current-organization', () => ({
  getCurrentOrganization: async () => ({ id: 'org-a' }),
}));
vi.mock('@/modules/social/server/bio-pages/bio-page.service', () => ({
  bioPageService: {
    list: vi.fn(async () => []),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    remove: vi.fn(),
  },
}));
vi.mock('@/modules/social/server/posts/instagram-grid.service', () => ({
  instagramGrid: vi.fn(async () => ({ posts: [] })),
}));

import { bioPageService } from '@/modules/social/server/bio-pages/bio-page.service';
import { instagramGrid } from '@/modules/social/server/posts/instagram-grid.service';
import { GET as grid } from '../posts/grid/route';
import { DELETE, PUT } from './[id]/route';
import { GET, POST } from './route';

const URL = 'https://social.example.com/api/social';
const send = (method: string, body?: object) =>
  new NextRequest(`${URL}/bio-pages`, { method, body: body && JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: 'p1' }) };
const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
const page = {
  title: 'T',
  items: [{ kind: 'product', productId: 'gid://shopify/Product/1', price: 1 }],
};

beforeEach(() => {
  vi.clearAllMocks();
  session.permissions = [];
});

describe('rights', () => {
  it('lets somebody who may only look see the pages and the grid, and change nothing', async () => {
    session.permissions = ['view'];
    expect((await GET()).status).toBe(200);
    expect((await grid(new NextRequest(`${URL}/posts/grid?channel=ig`))).status).toBe(200);
    expect(instagramGrid).toHaveBeenCalledWith(scope, 'ig');
    expect((await POST(send('POST', page))).status).toBeGreaterThanOrEqual(403);
    expect((await PUT(send('PUT', page), ctx)).status).toBeGreaterThanOrEqual(403);
    expect((await DELETE(send('DELETE'), ctx)).status).toBeGreaterThanOrEqual(403);
    expect(bioPageService.create).not.toHaveBeenCalled();
    expect(bioPageService.update).not.toHaveBeenCalled();
    expect(bioPageService.remove).not.toHaveBeenCalled();
  });

  it('hands the server only which product it is', async () => {
    session.permissions = ['view', 'draft'];
    expect((await POST(send('POST', page))).status).toBe(201);
    expect(vi.mocked(bioPageService.create).mock.calls[0]).toMatchObject([
      scope,
      { items: [{ kind: 'product', productId: 'gid://shopify/Product/1' }] },
    ]);
    expect(JSON.stringify(vi.mocked(bioPageService.create).mock.calls[0])).not.toContain('price');
  });
});

it('says what is wrong with a request', async () => {
  session.permissions = ['view', 'draft'];
  expect((await grid(new NextRequest(`${URL}/posts/grid`))).status).toBe(400);
  const bad = await PUT(send('PUT', { ...page, look: { background: 'red' } }), ctx);
  expect(bad.status).toBe(400);
  expect(bioPageService.update).not.toHaveBeenCalled();
});
