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
vi.mock('@/modules/social/server/growth/review-card/review-card.service', () => ({
  reviewCardService: {
    overview: vi.fn(async () => ({ cards: [] })),
    praise: vi.fn(async () => []),
    preview: vi.fn(async () => ({ data: Buffer.from('jpeg'), warnings: ['Left out: 😍'] })),
    saveDrafts: vi.fn(async () => ({ cardId: 'c', drafts: [], warnings: [] })),
    pictures: vi.fn(async () => ({ total: 2, unused: 1 })),
    remove: vi.fn(),
    setLink: vi.fn(async () => ({ reviewUrl: null })),
    qr: vi.fn(async () => ({ body: '<svg/>', type: 'image/svg+xml', fileName: 'a.svg' })),
  },
}));

import { PICTURE_WARNINGS_HEADER } from '@/modules/social/config/product-post';
import { reviewCardService } from '@/modules/social/server/growth/review-card/review-card.service';
import { DELETE as remove, GET as pictures } from './[id]/route';
import { GET as inbox } from './inbox/route';
import { PUT as setLink } from './link/route';
import { POST as preview } from './preview/route';
import { GET as qr } from './qr/route';
import { GET as overview, POST as save } from './route';

const URL = 'https://social.example.com/api/social/growth/review-card';
const send = (body: unknown, method = 'POST') =>
  new NextRequest(URL, { method, body: JSON.stringify(body) });
const review = {
  text: 'Lovely work',
  firstName: 'Priya Sharma',
  source: 'google',
  layout: 'quote',
  look: 'brand',
  language: 'english',
};
const drafts = {
  requestId: '3f0c1f5e-52a3-4f0b-9a55-0a6a3a3f3b11',
  ...review,
  consent: true,
  caption: 'Thank you',
  channels: { feed: ['ig'] },
};
const status = {
  overview: async () => (await overview()).status,
  qr: async () => (await qr(new NextRequest(`${URL}/qr?kind=png&size=2048`))).status,
  inbox: async () => (await inbox()).status,
  preview: async () => (await preview(send({ ...review, format: 'feed' }))).status,
  save: async () => (await save(send(drafts))).status,
  pictures: async () =>
    (await pictures(new NextRequest(URL), { params: Promise.resolve({ id: 'c' }) })).status,
  remove: async () =>
    (await remove(send({}, 'DELETE'), { params: Promise.resolve({ id: 'c' }) })).status,
  link: async () => (await setLink(send({ link: '' }, 'PUT'))).status,
};
const allowed = async () => {
  const names: string[] = [];
  for (const [name, call] of Object.entries(status)) if ((await call()) < 300) names.push(name);
  return names;
};

beforeEach(() => {
  vi.clearAllMocks();
  session.role = 'MEMBER';
  session.permissions = [];
});

describe('rights', () => {
  it('opens each part for the right it needs and no other', async () => {
    expect(await allowed()).toEqual([]);
    session.permissions = ['view'];
    expect(await allowed()).toEqual(['overview', 'qr']);
    session.permissions = ['view', 'draft'];
    expect(await allowed()).toEqual(['overview', 'qr', 'preview', 'save', 'pictures', 'remove']);
    session.permissions = ['view', 'inbox'];
    expect(await allowed()).toEqual(['overview', 'qr', 'inbox']);
    session.permissions = ['view', 'approve'];
    expect(await allowed()).toEqual(['overview', 'qr', 'link']);
    session.role = 'ADMIN';
    expect(await allowed()).toEqual(Object.keys(status));
  });

  it('tells the service whether the person may read notes and private words', async () => {
    session.permissions = ['view'];
    await overview();
    session.permissions = ['view', 'draft'];
    await overview();
    expect(vi.mocked(reviewCardService.overview).mock.calls.map(([, who]) => who)).toEqual([
      { canDraft: false },
      { canDraft: true },
    ]);
  });

  it('tells the service whether the person may read the inbox', async () => {
    session.permissions = ['view', 'draft'];
    await save(send(drafts));
    session.permissions = ['view', 'draft', 'inbox'];
    await save(send(drafts));
    expect(
      vi
        .mocked(reviewCardService.saveDrafts)
        .mock.calls.map(([gc, body, reader]) => [gc.customerId, body.firstName, reader])
    ).toEqual([
      ['client-a', 'Priya', { userId: 'user-1', canReadInbox: false }],
      ['client-a', 'Priya', { userId: 'user-1', canReadInbox: true }],
    ]);
  });
});

describe('answers', () => {
  beforeEach(() => {
    session.role = 'ADMIN';
  });

  it('deletes pictures only when asked to', async () => {
    const params = { params: Promise.resolve({ id: 'c' }) };
    await remove(new NextRequest(`${URL}/c`, { method: 'DELETE' }), params);
    await remove(new NextRequest(`${URL}/c?pictures=unused`, { method: 'DELETE' }), params);
    expect(vi.mocked(reviewCardService.remove).mock.calls.map(([, , how]) => how)).toEqual([
      { withPictures: false },
      { withPictures: true },
    ]);
  });

  it('refuses a save without a source', async () => {
    const response = await save(send({ ...drafts, source: null }));
    expect(response.status).toBe(400);
    expect(reviewCardService.saveDrafts).not.toHaveBeenCalled();
  });

  it('refuses a save without consent, in words', async () => {
    const response = await save(send({ ...drafts, consent: false }));
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('Tick that the customer agreed');
    expect(reviewCardService.saveDrafts).not.toHaveBeenCalled();
  });

  it('sends a preview that is not kept, with its warnings', async () => {
    const response = await preview(send({ ...review, format: 'story' }));
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(decodeURIComponent(response.headers.get(PICTURE_WARNINGS_HEADER)!)).toContain('😍');
  });

  it('makes codes in the offered kinds and sizes only', async () => {
    const response = await qr(new NextRequest(`${URL}/qr?kind=svg&v=abc`));
    expect(response.headers.get('content-disposition')).toBe('inline; filename="a.svg"');
    for (const query of ['', 'kind=pdf', 'kind=png&size=99999']) {
      expect((await qr(new NextRequest(`${URL}/qr?${query}`))).status).toBe(400);
    }
  });
});
