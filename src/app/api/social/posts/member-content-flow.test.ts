import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * One team member runs a client's post from the first draft to the platform: create, edit, send to
 * the client, the client says yes in the portal, publish. Only the database, the queue, the storage
 * and the platform itself are replaced.
 */

type Row = Record<string, unknown>;

const store = vi.hoisted(() => ({
  posts: [] as Row[],
  channels: [] as Row[],
  media: [] as Row[],
  permissions: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'podo_client' ? { value: 'client-a' } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
    APP_URL: 'https://social.example.com',
  }),
}));
vi.mock('@/modules/auth/server/session', () => ({
  getCurrentUser: async () => ({
    id: 'user-1',
    role: 'MEMBER',
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  }),
}));
vi.mock('@/shared/lib/prisma', () => {
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, wanted]) => {
      if (wanted === undefined) return true;
      if (key === 'OR') return (wanted as Row[]).some((part) => matches(row, part));
      const value = row[key];
      if (wanted === null || typeof wanted !== 'object') return (value ?? null) === wanted;
      if (wanted instanceof Date) return (value as Date).getTime() === wanted.getTime();
      return Object.entries(wanted).every(([test, operand]) => {
        if (test === 'in') return (operand as unknown[]).includes(value);
        if (test === 'not') return (value ?? null) !== operand;
        if (test === 'gte') return (value as Date) >= (operand as Date);
        if (test === 'lt') return (value as Date) < (operand as Date);
        // JSON filters are only used to find posts that were sent back.
        return false;
      });
    });
  const customer = {
    id: 'client-a',
    name: 'Brand A',
    clientApprovalSince: new Date('2026-01-01T00:00:00Z'),
  };
  const full = (row: Row) => ({
    ...row,
    customer,
    integration: store.channels.find((channel) => channel.id === row.integrationId),
    parentPost: store.posts.find((post) => post.id === row.parentPostId) ?? null,
    tags: [],
  });
  const posts = {
    create: async ({ data }: { data: Row }) => {
      const at = store.posts.length + 1;
      const row = {
        settings: {},
        deletedAt: null,
        error: null,
        releaseUrl: null,
        ...data,
        // The media column is JSON, so it comes back as a copy.
        media: JSON.parse(JSON.stringify(data.media)),
        id: `post-${at}`,
        createdAt: data.createdAt ?? new Date(Date.UTC(2026, 11, 27, 0, 0, at)),
        updatedAt: new Date(),
      };
      store.posts.push(row);
      return { id: row.id };
    },
    findMany: async ({ where }: { where: Row }) =>
      store.posts.filter((row) => matches(row, where)).map(full),
    findFirst: async ({ where }: { where: Row }) => {
      const row = store.posts.find((entry) => matches(entry, where));
      return row ? full(row) : null;
    },
    findUnique: async ({ where }: { where: Row }) => {
      const row = store.posts.find((entry) => matches(entry, where));
      return row ? full(row) : null;
    },
    update: async ({ where, data }: { where: Row; data: Row }) =>
      Object.assign(
        store.posts.find((entry) => matches(entry, where))!,
        { updatedAt: new Date() },
        data
      ),
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const rows = store.posts.filter((row) => matches(row, where));
      rows.forEach((row) => Object.assign(row, { updatedAt: new Date() }, data));
      return { count: rows.length };
    },
  };
  const table = (rows: () => Row[]) => ({
    findMany: async ({ where }: { where: Row }) => rows().filter((row) => matches(row, where)),
    findFirst: async ({ where }: { where: Row }) =>
      rows().find((row) => matches(row, where)) ?? null,
  });
  const prisma: Row = {
    socialPost: posts,
    socialIntegration: table(() => store.channels),
    socialMedia: table(() => store.media),
    socialCustomer: {
      findMany: async () => [customer],
      findFirst: async () => customer,
    },
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: store.permissions }],
    },
    clientApprover: { count: async () => 1 },
    organization: { findUnique: async () => ({ timeZone: 'Asia/Kolkata' }) },
    socialRecurrence: { count: async () => 0, findUnique: async () => null },
    socialExternalPost: { findMany: async () => [] },
    auditLog: { create: async () => ({}), findMany: async () => [] },
  };
  prisma.$transaction = async (work: ((tx: Row) => unknown) | Promise<unknown>[]) =>
    typeof work === 'function' ? work(prisma) : Promise.all(work);
  return { prisma };
});
vi.mock('@/modules/social/server/integrations/core/integration.registry', () => ({
  integrationRegistry: { get: vi.fn() },
}));
vi.mock('@/modules/social/server/integrations/integration.service', () => ({
  integrationService: { getAccessToken: async () => 'token' },
}));
vi.mock('@/modules/social/server/notifications/notification.service', () => ({
  notificationService: {
    approvalNeeded: async () => null,
    clientDecided: async () => null,
    publishHeld: async () => null,
    postFailed: async () => null,
  },
}));
vi.mock('@/modules/social/server/portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/modules/social/server/ops-portal/portal-events.service', () => ({
  portalEvents: { postDecision: vi.fn(), postFailed: vi.fn() },
}));
vi.mock('@/modules/social/server/publishing/publish.queue', () => ({
  publishQueue: { schedule: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@/modules/social/server/storage/storage.factory', () => ({
  getStorage: () => ({ read: async () => Buffer.from('') }),
}));
vi.mock('@/modules/social/server/webhooks/webhook.service', () => ({
  webhookService: { queuePublished: vi.fn() },
}));

import { approvalService } from '@/modules/social/server/approvals/approval.service';
import { integrationRegistry } from '@/modules/social/server/integrations/core/integration.registry';
import { portalApprovalAlertService } from '@/modules/social/server/portal/portal-approval-alert.service';
import { portalContentService } from '@/modules/social/server/portal/portal-content.service';
import { publishQueue } from '@/modules/social/server/publishing/publish.queue';
import { publishService } from '@/modules/social/server/publishing/publish.service';
import { copyOfPost } from '@/modules/social/lib/post-copy';
import { mediaInput } from '@/modules/social/lib/post-media';
import type { PostGroup } from '@/modules/social/types/post';
import { GET, PUT } from './[group]/route';
import { POST as approval } from './[group]/approval/route';
import { POST } from './route';

const DATE = '2030-01-05T05:30:00.000Z';
const session = {
  approverId: 'apr-a',
  organizationId: 'org-a',
  customerId: 'client-a',
  mustChangePassword: false,
};
const send = vi.fn();
const askClient = portalApprovalAlertService.notifyClientApprovalNeeded;

const channel = (id: string, customerId: string) => ({
  id,
  organizationId: 'org-a',
  customerId,
  name: id,
  username: null,
  picture: null,
  providerIdentifier: 'instagram',
  internalId: 'x',
  disabled: false,
  refreshNeeded: false,
  deletedAt: null,
});
const file = (id: string, type: 'IMAGE' | 'VIDEO', fields: Row = {}) => ({
  id,
  organizationId: 'org-a',
  customerId: 'client-a',
  name: id,
  path: `/api/social/media/files/${id}`,
  type,
  format: 'POST',
  mimeType: type === 'VIDEO' ? 'video/mp4' : 'image/jpeg',
  fileSize: 1000,
  width: type === 'VIDEO' ? null : 1080,
  height: type === 'VIDEO' ? null : 1350,
  alt: null,
  status: 'READY',
  deletedAt: null,
  ...fields,
});

function request(body: unknown) {
  return new NextRequest('https://social.example.com/api/social/posts', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

function post(
  type: 'draft' | 'schedule',
  content: string,
  mediaFormats: Record<string, string>,
  { mediaIds = Object.keys(mediaFormats), integrationId = 'insta' } = {}
) {
  return request({
    type,
    date: DATE,
    posts: [{ integrationId, values: [{ content, mediaIds, mediaFormats, delay: 0 }] }],
  });
}

const ctx = (group: string) => ({ params: Promise.resolve({ group }) });

async function created(response: Response): Promise<string> {
  expect(response.status).toBe(201);
  return ((await response.json()) as { group: string }).group;
}

const waiting = async () => (await portalContentService.get(session, '2030-01')).needsYou;
const live = () => store.posts.filter((row) => row.deletedAt === null);

async function publishAll() {
  for (const row of live()) {
    await publishService.publish(
      { postId: row.id as string, publishDate: (row.publishDate as Date).toISOString() },
      true
    );
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  store.posts = [];
  store.channels = [channel('insta', 'client-a'), channel('insta-b', 'client-b')];
  store.media = [
    file('photo', 'IMAGE'),
    file('tall', 'IMAGE', { width: 1080, height: 1920 }),
    file('clip', 'VIDEO'),
    file('reel', 'VIDEO', { format: 'REEL' }),
    file('private-b', 'IMAGE', { customerId: 'client-b' }),
  ];
  store.permissions = ['draft', 'publish', 'approve'];
  send.mockResolvedValue({ releaseId: 'r', releaseUrl: 'https://instagram.example/p/1' });
  vi.mocked(integrationRegistry.get).mockReturnValue({
    identifier: 'instagram',
    name: 'Instagram',
    maxLength: () => 2200,
    post: send,
  } as never);
});

const KINDS: [string, Record<string, string>, { type: string; format: string }[]][] = [
  ['a picture', { photo: 'post' }, [{ type: 'image', format: 'post' }]],
  ['a picture as a story', { tall: 'story' }, [{ type: 'image', format: 'story' }]],
  ['a video as a reel', { clip: 'reel' }, [{ type: 'video', format: 'reel' }]],
  ['a video as a story', { reel: 'story' }, [{ type: 'video', format: 'story' }]],
  [
    'a carousel that starts with a reel',
    { reel: 'reel', photo: 'post' },
    [
      { type: 'video', format: 'post' },
      { type: 'image', format: 'post' },
    ],
  ],
];

describe('a member with draft, publish and approve', () => {
  it.each(KINDS)('takes %s from draft to the platform', async (_name, formats, expected) => {
    const group = await created(await POST(post('draft', 'First text', formats)));
    expect(await waiting()).toEqual([]);

    const edited = await PUT(post('draft', 'Better text', formats), ctx(group));
    expect(edited.status).toBe(200);
    expect(askClient).not.toHaveBeenCalled();

    const sent = await approval(request({ action: 'submit_client' }), ctx(group));
    expect(await sent.json()).toMatchObject({ approvalStep: 'CLIENT' });
    await vi.waitFor(() => expect(askClient).toHaveBeenCalledTimes(1));

    // The client sees what will go out, in the same format.
    const [item] = await waiting();
    expect(item).toMatchObject({ text: 'Better text', media: expected });

    // Nothing goes out before their yes.
    await publishAll();
    expect(send).not.toHaveBeenCalled();

    await approvalService.portalDecide(session, group, 'approve', undefined, {
      version: item.version,
    });
    expect(publishQueue.schedule).toHaveBeenLastCalledWith([
      expect.objectContaining({ publishDate: new Date(DATE) }),
    ]);

    await publishAll();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toMatchObject({ content: 'Better text', media: expected });
    expect(send.mock.calls[0]![1].media.map((entry: { url: string }) => entry.url)).toEqual(
      Object.keys(formats).map((id) => `https://social.example.com/api/social/media/files/${id}`)
    );
    expect(live().every((row) => row.state === 'PUBLISHED')).toBe(true);
  });

  it.each(KINDS)('copies %s in the same format and order', async (_name, formats, expected) => {
    const group = await created(await POST(post('draft', 'Hello', formats)));
    const original = (await (await GET(request({}), ctx(group))).json()) as PostGroup;

    const copy = copyOfPost(original);
    const [thread] = copy.posts;
    // What the composer sends for the copy.
    const copied = await created(
      await POST(
        request({
          type: 'draft',
          date: copy.publishDate,
          posts: [
            {
              integrationId: thread.channel.id,
              values: thread.values.map(({ content, media, delay }) => ({
                content,
                ...mediaInput(media),
                delay,
              })),
            },
          ],
        })
      )
    );
    expect(copied).not.toBe(group);
    expect(live().find((row) => row.group === copied)!.media).toMatchObject(
      Object.keys(formats).map((id, at) => ({ id, ...expected[at] }))
    );
  });

  it('asks the client again when only the format or the order changes, not when the date does', async () => {
    const save = (body: NextRequest, group: string) => PUT(body, ctx(group));
    const group = await created(await POST(post('schedule', 'Hello', { tall: 'story' })));
    await approvalService.portalDecide(session, group, 'approve', undefined, {
      version: (await waiting())[0].version,
    });
    expect(live()[0]).toMatchObject({ state: 'QUEUE', approvalStep: 'APPROVED' });

    await save(post('schedule', 'Hello', { tall: 'story' }), group);
    expect(live()[0]).toMatchObject({ state: 'QUEUE', approvalStep: 'APPROVED' });

    store.media.find((row) => row.id === 'tall')!.height = 1350;
    await save(post('schedule', 'Hello', { tall: 'post' }), group);
    expect(live()[0]).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });

    await save(post('schedule', 'Hello', { tall: 'post', photo: 'post' }), group);
    const { version } = (await waiting())[0];
    await approvalService.portalDecide(session, group, 'approve', undefined, { version });
    await save(post('schedule', 'Hello', { photo: 'post', tall: 'post' }), group);
    expect(live()[0]).toMatchObject({ state: 'DRAFT', approvalStep: 'CLIENT' });
  });

  it('stops a post that Instagram would refuse before the client is asked', async () => {
    const refused = await POST(post('schedule', 'Hello', { tall: 'post' }));
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/insta: This picture is 1080 x 1920/);

    const group = await created(await POST(post('draft', 'Hello', { tall: 'post' })));
    const sent = await approval(request({ action: 'submit_client' }), ctx(group));
    expect(sent.status).toBe(400);
    expect((await sent.json()).error).toMatch(/cannot go to the client yet.*4:5/);
    expect(await waiting()).toEqual([]);
    expect(askClient).not.toHaveBeenCalled();
  });

  it('cannot use a channel or a file of another client', async () => {
    const other = await POST(
      post('draft', 'Hello', { photo: 'post' }, { integrationId: 'insta-b' })
    );
    expect(other.status).toBe(404);
    const theirs = await POST(post('draft', 'Hello', { 'private-b': 'post' }));
    expect(theirs.status).toBe(400);
    expect(store.posts).toEqual([]);
  });

  it('publishes posts from before formats were kept in the format of the library', async () => {
    await POST(post('schedule', 'Hello', { reel: 'reel' }));
    const [row] = live();
    delete (row.media as Row[])[0].format;
    Object.assign(row, { state: 'QUEUE', approvalStep: 'APPROVED' });
    await publishAll();
    expect(send.mock.calls[0]![1].media).toMatchObject([{ format: 'reel' }]);
  });

  it('keeps the format of the library when the caller names none', async () => {
    await POST(post('draft', 'Hello', {}, { mediaIds: ['reel'] }));
    expect(live()[0].media).toMatchObject([{ id: 'reel', format: 'reel' }]);
  });
});

describe('a member with draft only', () => {
  beforeEach(() => {
    store.permissions = ['draft'];
  });

  it.each(KINDS)(
    'makes %s ready, but cannot send or schedule it',
    async (_name, formats, media) => {
      const group = await created(await POST(post('draft', 'Hello', formats)));
      expect((await PUT(post('draft', 'Better', formats), ctx(group))).status).toBe(200);
      expect(live()[0]).toMatchObject({ state: 'DRAFT', content: 'Better', media });

      // 404: the scope helper does not tell apart "no right" and "not yours".
      expect((await POST(post('schedule', 'Hello', formats))).status).toBe(404);
      expect((await PUT(post('schedule', 'Better', formats), ctx(group))).status).toBe(404);
      expect((await approval(request({ action: 'submit_client' }), ctx(group))).status).toBe(404);

      const review = await approval(request({ action: 'submit_internal' }), ctx(group));
      expect(await review.json()).toMatchObject({ approvalStep: 'INTERNAL' });

      expect(await waiting()).toEqual([]);
      await publishAll();
      expect(send).not.toHaveBeenCalled();
      expect(askClient).not.toHaveBeenCalled();
    }
  );
});
