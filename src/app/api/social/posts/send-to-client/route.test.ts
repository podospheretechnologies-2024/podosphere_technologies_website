import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  memberships: [] as { customerId: string; permissions: string[] }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
    APP_URL: 'http://localhost:4000',
  }),
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('@/modules/social/server/notifications/notification.service', () => ({
  notificationService: { sentManyToClient: vi.fn(), approvalNeeded: vi.fn() },
}));
vi.mock('@/modules/social/server/ops-portal/portal-events.service', () => ({ portalEvents: {} }));
vi.mock('@/modules/social/server/portal/portal-approval-alert.service', () => ({
  portalApprovalAlertService: { notifyClientApprovalNeeded: vi.fn() },
}));
vi.mock('@/modules/social/server/whatsapp/agency-whatsapp.service', () => ({
  agencyWhatsAppService: { approvalAlertPlan: vi.fn() },
}));
vi.mock('@/modules/social/server/publishing/publish.queue', () => ({
  publishQueue: { schedule: vi.fn() },
}));

type Where = {
  organizationId: string;
  customerId?: string | { in: string[] };
  group?: string | { in: string[] };
  id?: { in: string[] };
  OR?: { approvalStep: string | null }[];
};
type Post = Record<string, unknown> & { id: string; group: string; customerId: string };
const store = vi.hoisted(() => ({ posts: [] as unknown[] }));

vi.mock('@/shared/lib/prisma', () => {
  const inside = (want: string | { in: string[] } | undefined, value: string) =>
    want === undefined || (typeof want === 'string' ? want === value : want.in.includes(value));
  const matching = (where: Where) =>
    (store.posts as Post[]).filter(
      (post) =>
        post.organizationId === where.organizationId &&
        inside(where.customerId, post.customerId) &&
        inside(where.group, post.group) &&
        inside(where.id, post.id) &&
        (!where.OR || where.OR.some(({ approvalStep }) => approvalStep === post.approvalStep))
    );
  const clients = [
    { id: 'client-a', organizationId: 'org-a', name: 'Aroma' },
    { id: 'client-b', organizationId: 'org-a', name: 'Bloom' },
    { id: 'client-x', organizationId: 'org-x', name: 'Elsewhere' },
  ];
  const prisma = {
    $transaction: async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma),
    socialClientMember: { findMany: async () => session.memberships },
    socialCustomer: {
      findFirst: async ({ where }: { where: { id: string; organizationId: string } }) =>
        clients.find((row) => row.id === where.id && row.organizationId === where.organizationId) ??
        null,
    },
    clientApprover: { count: vi.fn() },
    socialMedia: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({
          id,
          mimeType: 'image/jpeg',
          ...(id === 'tall' ? { width: 1080, height: 1920 } : {}),
        })),
    },
    socialPost: {
      findMany: async ({ where }: { where: Where }) => matching(where).map((row) => ({ ...row })),
      updateMany: vi.fn(async ({ where, data }: { where: Where; data: object }) => {
        const rows = matching(where);
        for (const row of rows) Object.assign(row, data);
        return { count: rows.length };
      }),
    },
  };
  return { prisma };
});

import { getCurrentUser } from '@/modules/auth/server/session';
import { CONTENT_MANAGER_PERMISSIONS } from '@/modules/auth/config/client-permissions';
import { notificationService } from '@/modules/social/server/notifications/notification.service';
import { portalApprovalAlertService } from '@/modules/social/server/portal/portal-approval-alert.service';
import { publishQueue } from '@/modules/social/server/publishing/publish.queue';
import { agencyWhatsAppService } from '@/modules/social/server/whatsapp/agency-whatsapp.service';
import { prisma } from '@/shared/lib/prisma';
import { logAudit } from '@/shared/server/audit.service';
import type { SendManyResponse } from '@/modules/social/types/post';
import { POST } from './route';

const alertClient = vi.mocked(portalApprovalAlertService.notifyClientApprovalNeeded);
const alertTeam = vi.mocked(notificationService.sentManyToClient);
const logins = vi.mocked(prisma.clientApprover.count);

function post(group: string, extra: Record<string, unknown> = {}) {
  return {
    id: `${group}-1`,
    organizationId: 'org-a',
    group,
    customerId: 'client-a',
    parentPostId: null,
    state: 'DRAFT',
    approvalStep: null,
    publishDate: new Date('2030-01-05T05:30:00Z'),
    integrationId: 'channel-1',
    content: `Text of ${group}`,
    firstComment: null,
    description: null,
    media: [{ id: 'm1', type: 'image' }],
    settings: {},
    integration: { name: 'Aroma', providerIdentifier: 'instagram' },
    ...extra,
  };
}

function signIn(role: 'ADMIN' | 'MEMBER', memberships: Record<string, readonly string[]> = {}) {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
  session.memberships = Object.entries(memberships).map(([customerId, permissions]) => ({
    customerId,
    permissions: [...permissions],
  }));
}

async function call(body: object) {
  const response = await POST(
    new NextRequest('https://social.example.com/api/social/posts/send-to-client', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
  return { status: response.status, body: (await response.json()) as SendManyResponse };
}

const stepOf = (group: string) =>
  (store.posts as { group: string; approvalStep: unknown }[]).find((row) => row.group === group)
    ?.approvalStep;
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  vi.clearAllMocks();
  logins.mockResolvedValue(1);
  alertClient.mockResolvedValue(undefined);
  alertTeam.mockResolvedValue(null);
  vi.mocked(agencyWhatsAppService.approvalAlertPlan).mockResolvedValue(null);
  store.posts = [
    post('g1'),
    post('g2', { approvalStep: 'INTERNAL' }),
    post('hold', { content: '[HOLD: price] Mug offer' }),
    post('hold-comment', { firstComment: '[HOLD] link' }),
    post('no-photo', { media: [] }),
    post('brief', {
      media: [],
      description: 'Blue mug',
      integration: { name: 'Aroma', providerIdentifier: 'facebook' },
    }),
    post('changed', { approvalStep: 'REJECTED' }),
    post('waiting', { approvalStep: 'CLIENT' }),
    post('scheduled', { state: 'QUEUE' }),
    post('other', { customerId: 'client-b' }),
    post('shared'),
    { ...post('shared', { customerId: 'client-b' }), id: 'shared-2' },
  ];
});

describe('a content manager of client A', () => {
  beforeEach(() => signIn('MEMBER', { 'client-a': CONTENT_MANAGER_PERMISSIONS }));

  it('sends several posts with one alert to the client', async () => {
    const { status, body } = await call({
      customerId: 'client-a',
      groups: ['g1', 'g2', 'g1'],
      send: true,
    });
    expect(status).toBe(200);
    expect(body).toEqual({
      clientName: 'Aroma',
      whatsapp: null,
      results: [
        { group: 'g1', name: '"Text of g1"', ok: true },
        { group: 'g2', name: '"Text of g2"', ok: true },
      ],
    });
    expect([stepOf('g1'), stepOf('g2')]).toEqual(['CLIENT', 'CLIENT']);
    await flush();
    expect(alertClient.mock.calls).toEqual([['org-a', 'client-a']]);
    expect(alertTeam.mock.calls).toEqual([
      ['org-a', { customerId: 'client-a', customerName: 'Aroma', sent: 2, byUserId: 'user-1' }],
    ]);
    expect(notificationService.approvalNeeded).not.toHaveBeenCalled();
    expect(publishQueue.schedule).not.toHaveBeenCalled();
    expect(logAudit).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('names what it leaves out, and why (send: %s)', async (send) => {
    const skipped = ['hold', 'hold-comment', 'no-photo', 'brief', 'changed', 'waiting'];
    const { body } = await call({
      customerId: 'client-a',
      groups: ['g1', ...skipped, 'scheduled', 'other', 'shared', 'gone'],
      send,
    });
    const reasons = Object.fromEntries(
      body.results.map((result) => [result.group, result.ok ? 'ok' : result.error])
    );
    expect(reasons).toEqual({
      g1: 'ok',
      hold: 'Finish the [HOLD] part first.',
      'hold-comment': 'Finish the [HOLD] part first.',
      'no-photo': 'Aroma: Instagram posts need at least one image or video',
      brief: 'It still needs an image or video.',
      changed: 'A change was asked for. Edit the post first.',
      waiting: 'Post is already waiting for the client or approved',
      scheduled: 'Only drafts can enter the approval workflow',
      other: 'Post not found.',
      shared: 'It also goes to channels of another client.',
      gone: 'Post not found.',
    });
    expect(body.results.find((result) => result.group === 'hold')?.name).toBe(
      '"[HOLD: price] Mug offer"'
    );
    // Nothing of another client's post is told.
    expect(body.results.find((result) => result.group === 'other')?.name).toBe('Unknown post');
    expect([stepOf('hold'), stepOf('changed'), stepOf('other')]).toEqual([null, 'REJECTED', null]);
  });

  it.each([true, false])('runs the checks of the composer per post (send: %s)', async (send) => {
    const tall = (format: string) => [{ id: 'tall', type: 'image', format }];
    const linkedin = { integration: { name: 'Aroma', providerIdentifier: 'linkedin-page' } };
    const asDocument = { settings: { options: { linkedin: { asDocument: true } } } };
    store.posts.push(
      post('feed', { content: 'Diwali offer', media: tall('post') }),
      post('story', { media: tall('story') }),
      post('document', { ...linkedin, ...asDocument }),
      post('tall-linkedin', { ...linkedin, media: tall('post') })
    );
    const { body } = await call({
      customerId: 'client-a',
      groups: ['feed', 'story', 'document', 'tall-linkedin'],
      send,
    });
    expect(body.results).toEqual([
      {
        group: 'feed',
        name: '"Diwali offer"',
        ok: false,
        error: expect.stringMatching(/^Aroma: This picture is 1080 x 1920\. Instagram feed/),
      },
      { group: 'story', name: '"Text of story"', ok: true },
      {
        group: 'document',
        name: '"Text of document"',
        ok: false,
        error: expect.stringMatching(/^Aroma: A LinkedIn document needs 2 to 20 images/),
      },
      { group: 'tall-linkedin', name: '"Text of tall-linkedin"', ok: true },
    ]);
    expect(stepOf('feed')).toBeNull();
    expect(stepOf('story')).toBe(send ? 'CLIENT' : null);
  });

  it('changes nothing and tells nobody without send', async () => {
    const { body } = await call({ customerId: 'client-a', groups: ['g1'] });
    expect(body.results[0]).toMatchObject({ group: 'g1', ok: true });
    await flush();
    expect(prisma.socialPost.updateMany).not.toHaveBeenCalled();
    expect(alertClient).not.toHaveBeenCalled();
    expect(alertTeam).not.toHaveBeenCalled();
    expect(logAudit).not.toHaveBeenCalled();
  });

  it('tells the client once when two people press at the same moment', async () => {
    const body = { customerId: 'client-a', groups: ['g1', 'g2'], send: true };
    const answers = await Promise.all([call(body), call({ ...body, groups: ['g2', 'g1'] })]);
    const results = answers.flatMap((answer) => answer.body.results);
    expect(results.filter((result) => result.ok)).toHaveLength(2);
    expect(results.filter((result) => !result.ok).map((result) => result.error)).toEqual([
      'Someone else just sent or changed it. Look at it again.',
      'Someone else just sent or changed it. Look at it again.',
    ]);
    await flush();
    expect(alertClient).toHaveBeenCalledTimes(1);
    expect(alertTeam).toHaveBeenCalledTimes(1);
    expect(logAudit).toHaveBeenCalledTimes(2);
  });

  it('says before the send that a WhatsApp message goes too', async () => {
    vi.mocked(agencyWhatsAppService.approvalAlertPlan).mockResolvedValue('later');
    const { body } = await call({ customerId: 'client-a', groups: ['g1'] });
    expect(body.whatsapp).toBe('later');
    expect(agencyWhatsAppService.approvalAlertPlan).toHaveBeenCalledWith('org-a', 'client-a');
  });

  it('sends no alert when nothing could go', async () => {
    await call({ customerId: 'client-a', groups: ['hold'], send: true });
    await flush();
    expect(alertClient).not.toHaveBeenCalled();
    expect(alertTeam).not.toHaveBeenCalled();
  });

  it('is refused when nobody at the client can log in', async () => {
    logins.mockResolvedValue(0);
    const { status } = await call({ customerId: 'client-a', groups: ['g1'], send: true });
    expect(status).toBe(400);
    expect(stepOf('g1')).toBeNull();
  });

  it('is refused for another client, and above 30 posts', async () => {
    expect((await call({ customerId: 'client-b', groups: ['other'], send: true })).status).toBe(
      404
    );
    const groups = Array.from({ length: 31 }, (_, index) => `g${index}`);
    expect((await call({ customerId: 'client-a', groups, send: true })).status).toBe(400);
    expect(prisma.socialPost.updateMany).not.toHaveBeenCalled();
  });
});

describe('others', () => {
  it('a member with the draft right only is refused, also for the check', async () => {
    signIn('MEMBER', { 'client-a': ['view', 'draft'], 'client-b': ['approve'] });
    for (const send of [true, false]) {
      expect((await call({ customerId: 'client-a', groups: ['g1'], send })).status).toBe(404);
    }
    expect(stepOf('g1')).toBeNull();
  });

  it('an admin may send for every client of their own agency', async () => {
    signIn('ADMIN');
    expect((await call({ customerId: 'client-b', groups: ['other'], send: true })).status).toBe(
      200
    );
    expect(stepOf('other')).toBe('CLIENT');
    expect((await call({ customerId: 'client-x', groups: ['g1'], send: true })).status).toBe(404);
  });
});
