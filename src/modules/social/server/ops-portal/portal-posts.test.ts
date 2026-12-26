import type { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

interface Channel {
  id: string;
  organizationId: string;
  customerId: string | null;
  deletedAt: Date | null;
  providerIdentifier: string;
  name: string;
}
interface Post {
  id: string;
  organizationId: string;
  customerId: string | null;
  integrationId: string;
  integration: Channel;
  group: string;
  parentPostId: string | null;
  state: string;
  approvalStep: string | null;
  publishDate: Date;
  content: string;
  releaseId: string | null;
  releaseUrl: string | null;
  deletedAt: Date | null;
}

type Where = Record<string, unknown>;

/** Evaluates the parts of a Prisma `where` these queries use, so the filters themselves are tested. */
function matches(row: object, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return (condition as Where[]).every((w) => matches(row, w));
    if (key === 'OR') return (condition as Where[]).some((w) => matches(row, w));
    const value = (row as Where)[key];
    if (condition === null || typeof condition !== 'object') return value === condition;
    const operators = condition as { in?: unknown[]; gte?: Date; lt?: Date; not?: unknown };
    if (operators.in) return operators.in.includes(value);
    if (operators.gte && operators.lt) {
      return (value as Date) >= operators.gte && (value as Date) < operators.lt;
    }
    if (operators.not === null) return value !== null;
    if (value && typeof value === 'object') return matches(value, condition as Where);
    throw new Error(`unsupported condition on ${key}`);
  });
}

const db = vi.hoisted(() => ({
  customers: [] as object[],
  posts: [] as object[],
  external: [] as object[],
  key: null as object | null,
}));

vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: {
      findFirst: vi.fn(
        async ({ where }) => db.customers.find((row) => matches(row, where)) ?? null
      ),
    },
    socialPost: {
      findMany: vi.fn(async ({ where, take, orderBy }) =>
        (db.posts as Post[])
          .filter((row) => matches(row, where))
          .sort(
            (a, b) =>
              (a.publishDate.getTime() - b.publishDate.getTime() || a.id.localeCompare(b.id)) *
              (orderBy[0].publishDate === 'asc' ? 1 : -1)
          )
          .slice(0, take)
      ),
    },
    socialExternalPost: {
      findMany: vi.fn(async ({ where }) => db.external.filter((row) => matches(row, where))),
    },
    socialApiClient: {
      findUnique: vi.fn(async () => db.key),
      update: vi.fn().mockResolvedValue({}),
    },
    socialApiUsageLog: { create: vi.fn().mockResolvedValue({}) },
  },
}));
vi.mock('@/shared/lib/redis', () => ({
  redis: { incr: vi.fn().mockResolvedValue(2), expire: vi.fn() },
}));
vi.mock('../billing/plan.service', () => ({ planService: { assertFeature: vi.fn() } }));

import { GET } from '@/app/api/v1/ops/clients/[customerId]/posts/route';
import { prisma } from '@/shared/lib/prisma';
import { PORTAL_POSTS_PER_SIDE, portalPostsService } from './portal-posts.service';

const ORG = 'org-a';
const customer = (over: object = {}) => ({
  id: 'client-a',
  organizationId: ORG,
  deletedAt: null,
  opsPortalClientId: '42',
  organization: { timeZone: 'Asia/Kolkata' },
  ...over,
});
const channel = (over: Partial<Channel> = {}): Channel => ({
  id: 'ch-1',
  organizationId: ORG,
  customerId: 'client-a',
  deletedAt: null,
  providerIdentifier: 'instagram',
  name: 'Example Store',
  ...over,
});
const post = (over: Partial<Post> = {}): Post => ({
  id: 'post',
  organizationId: ORG,
  customerId: 'client-a',
  integrationId: 'ch-1',
  integration: channel(),
  group: 'group-1',
  parentPostId: null,
  state: 'QUEUE',
  approvalStep: null,
  publishDate: new Date('2026-12-10T06:00:00.000Z'),
  content: 'Hello',
  releaseId: null,
  releaseUrl: null,
  deletedAt: null,
  ...over,
});
const load = (customerId = 'client-a') =>
  portalPostsService.forClient(ORG, customerId, '2026-12-01', '2026-12-31');
const listed = async () => (await load()).posts.map((row) => row.id);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T06:00:00.000Z') });
  db.customers = [customer()];
  db.posts = [];
  db.external = [];
});

afterAll(() => {
  vi.useRealTimers();
});

describe('posts of a client for the Operations portal', () => {
  it('404s an unlinked, deleted or foreign client before reading posts', async () => {
    db.customers = [
      customer({ id: 'unlinked', opsPortalClientId: null }),
      customer({ id: 'deleted', deletedAt: new Date() }),
      customer({ id: 'foreign', organizationId: 'org-b' }),
    ];
    for (const id of ['unlinked', 'deleted', 'foreign', 'nobody']) {
      await expect(load(id)).rejects.toMatchObject({ status: 404 });
    }
    expect(prisma.socialPost.findMany).not.toHaveBeenCalled();
  });

  it('uses the post’s own client, and the channel’s client only when the post has none', async () => {
    const other = channel({ id: 'ch-2', customerId: 'client-b' });
    db.posts = [
      post({ id: 'own-client', integration: other }),
      post({ id: 'channel-client', customerId: null }),
      post({ id: 'other-client-same-channel', customerId: 'client-b' }),
      post({ id: 'other-channel', customerId: null, integration: other }),
      post({ id: 'no-client', customerId: null, integration: channel({ customerId: null }) }),
      post({ id: 'other-org', organizationId: 'org-b' }),
      post({ id: 'other-org-channel', integration: channel({ organizationId: 'org-b' }) }),
    ];
    expect(await listed()).toEqual(['channel-client', 'own-client']);
  });

  it('leaves out drafts, sent back, deleted, thread replies and removed channels', async () => {
    db.posts = [
      post({ id: 'draft', state: 'DRAFT' }),
      post({ id: 'sent-back', state: 'DRAFT', approvalStep: 'REJECTED' }),
      post({ id: 'deleted', deletedAt: new Date() }),
      post({ id: 'reply', parentPostId: 'root' }),
      post({ id: 'removed-channel', integration: channel({ deletedAt: new Date() }) }),
    ];
    expect(await listed()).toEqual([]);
  });

  it('maps the states of a post, in time order', async () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day, 6));
    db.posts = [
      post({ id: '5', state: 'QUEUE', approvalStep: 'APPROVED', publishDate: at(5) }),
      post({ id: '4', state: 'DRAFT', approvalStep: 'CLIENT', publishDate: at(4) }),
      post({ id: '3', state: 'DRAFT', approvalStep: 'INTERNAL', publishDate: at(3) }),
      post({ id: '2', state: 'ERROR', approvalStep: 'APPROVED', publishDate: at(2) }),
      post({ id: '1', state: 'PUBLISHED', approvalStep: 'APPROVED', publishDate: at(1) }),
    ];
    expect((await load()).posts.map((row) => [row.id, row.status])).toEqual([
      ['1', 'published'],
      ['2', 'failed'],
      ['3', 'internal_review'],
      ['4', 'client_review'],
      ['5', 'scheduled'],
    ]);
  });

  it('reads whole days of the organization’s time zone', async () => {
    db.posts = [
      post({ id: 'before', publishDate: new Date('2026-11-30T18:29:59.999Z') }),
      post({ id: 'first', publishDate: new Date('2026-11-30T18:30:00.000Z') }),
      post({ id: 'last', publishDate: new Date('2026-12-31T18:29:59.999Z') }),
      post({ id: 'after', publishDate: new Date('2026-12-31T18:30:00.000Z') }),
    ];
    expect(await listed()).toEqual(['first', 'last']);
  });

  it('returns exactly the agreed fields, with the platform’s own time and link when known', async () => {
    db.posts = [
      post({
        id: 'live',
        state: 'PUBLISHED',
        content: '😀'.repeat(300),
        releaseId: 'ig-1',
        releaseUrl: 'https://www.instagram.com',
      }),
    ];
    const publishedAt = new Date('2026-12-10T06:00:07.000Z');
    const permalink = 'https://www.instagram.com/p/abc/';
    db.external = [
      {
        integrationId: 'ch-9',
        externalId: 'ig-1',
        publishedAt: new Date(0),
        permalink: 'https://x.test/p/1',
      },
      { integrationId: 'ch-1', externalId: 'ig-1', publishedAt, permalink },
    ];
    expect(await load()).toEqual({
      customerId: 'client-a',
      from: '2026-12-01',
      to: '2026-12-31',
      posts: [
        {
          id: 'live',
          group: 'group-1',
          status: 'published',
          publishAt: '2026-12-10T06:00:00.000Z',
          publishedAt: publishedAt.toISOString(),
          channel: { provider: 'instagram', name: 'Example Store' },
          contentPreview: '😀'.repeat(200),
          permalink,
        },
      ],
      truncated: false,
    });
  });

  it('gives no link when only the platform’s home page or an unsafe address is stored', async () => {
    const stored = ['https://www.instagram.com', 'javascript:alert(1)', 'not a link', null];
    db.posts = [
      ...stored.map((releaseUrl, i) => post({ id: `p${i}`, state: 'PUBLISHED', releaseUrl })),
      post({ id: 'ok', state: 'PUBLISHED', releaseUrl: 'https://www.facebook.com/1_2' }),
      post({ id: 'requeued', releaseUrl: 'https://www.facebook.com/1_2' }),
    ];
    const { posts } = await load();
    expect(posts).toHaveLength(6);
    expect(posts.flatMap((row) => (row.permalink ? [[row.id, row.permalink]] : []))).toEqual([
      ['ok', 'https://www.facebook.com/1_2'],
    ]);
    expect(posts.every((row) => row.publishedAt === null)).toBe(true);
  });

  it('caps past and coming posts apart, keeps those nearest to now, and says so', async () => {
    const day = (date: string) => new Date(`2026-12-${date}T06:00:00.000Z`);
    db.posts = Array.from({ length: PORTAL_POSTS_PER_SIDE }, (_, i) =>
      post({ id: `past${i}`, publishDate: day('10') })
    );
    db.posts.push(post({ id: 'next', publishDate: day('20') }));
    expect(await load()).toMatchObject({ truncated: false });

    db.posts.push(post({ id: 'oldest', publishDate: day('02') }));
    const page = await load();
    expect(page.truncated).toBe(true);
    expect(page.posts).toHaveLength(PORTAL_POSTS_PER_SIDE + 1);
    expect(page.posts.at(-1)?.id).toBe('next');
    expect(page.posts.some((row) => row.id === 'oldest')).toBe(false);
  });
});

describe('GET /api/v1/ops/clients/:id/posts', () => {
  const call = (query: string, customerId = 'client-a') =>
    GET(
      {
        headers: new Headers({ authorization: 'Bearer ps_live_test' }),
        nextUrl: new URL(`http://localhost/api/v1/ops/clients/${customerId}/posts${query}`),
      } as unknown as NextRequest,
      { params: Promise.resolve({ customerId }) }
    );
  const range = '?from=2026-12-01&to=2026-12-31';
  const key = (over: object = {}) => ({
    id: 'key-1',
    organizationId: ORG,
    customerId: null,
    status: 'active',
    permissions: ['ops:sync'],
    ipAllowlist: null,
    dailyLimit: 1000,
    ...over,
  });

  it('answers an organization-wide ops:sync key only', async () => {
    db.posts = [post()];
    db.key = key();
    const response = await call(range);
    expect(response.status).toBe(200);
    expect((await response.json()).posts).toHaveLength(1);

    db.key = key({ customerId: 'client-a' });
    expect((await call(range)).status).toBe(403);
    db.key = key({ permissions: ['sso:issue'] });
    expect((await call(range)).status).toBe(403);
    db.key = key({ status: 'revoked' });
    expect((await call(range)).status).toBe(401);
    db.key = key({ organizationId: 'org-b' });
    expect((await call(range)).status).toBe(404);
  });

  it('refuses a missing, reversed or too long range with 400', async () => {
    db.key = key();
    for (const query of ['', '?from=2026-12-02&to=2026-12-01', '?from=2026-09-01&to=2026-12-31']) {
      const response = await call(query);
      expect(response.status).toBe(400);
      expect(await response.json()).toHaveProperty('message');
    }
  });
});
