import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({
    SESSION_SECRET: 'test-session-secret-at-least-32-chars!!',
    APP_URL: 'http://localhost:4000',
  }),
}));
vi.mock('@/shared/server/access', () => ({ requireClient: vi.fn(), getAccess: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: {
    approvalNeeded: vi.fn().mockResolvedValue(null),
    clientDecided: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: { postDecision: vi.fn() } }));
vi.mock('../publishing/publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => {
  const model = () => ({
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  });
  return {
    prisma: {
      socialPost: model(),
      socialMedia: model(),
      socialCustomer: model(),
      organization: model(),
      socialRecurrence: { count: vi.fn().mockResolvedValue(0) },
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { requireClient } from '@/shared/server/access';
import { notificationService } from '../notifications/notification.service';
import { publishQueue } from '../publishing/publish.queue';
import { approvalService } from './approval.service';
import { postVersion } from './post-version';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const session = {
  approverId: 'apr-a',
  organizationId: 'org-a',
  customerId: 'client-a',
  mustChangePassword: false,
};

function draft(providerIdentifier: string, media: unknown[] = []) {
  return {
    id: 'post-1',
    group: 'group-1',
    state: 'DRAFT',
    approvalStep: 'INTERNAL',
    customerId: 'client-a',
    parentPostId: null,
    publishDate: new Date('2027-01-04T05:30:00Z'),
    integrationId: 'channel-1',
    content: 'Hello',
    media,
    integration: { name: 'Brand page', providerIdentifier },
  };
}

describe('submitToClient', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a post the channel cannot publish and leaves it where it is', async () => {
    db.socialPost.findMany.mockResolvedValueOnce([draft('instagram')]);
    await expect(
      approvalService.submitToClient('org-a', 'client-a', 'group-1')
    ).rejects.toMatchObject({ status: 400 });
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['text', { content: '[HOLD: price] Now cheaper' }],
    ['first comment', { firstComment: ' [hold: link]' }],
  ])('refuses a post with an open [HOLD] in its %s', async (_name, fields) => {
    db.socialPost.findMany.mockResolvedValueOnce([{ ...draft('facebook'), ...fields }]);
    await expect(
      approvalService.submitToClient('org-a', 'client-a', 'group-1')
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Finish the [HOLD] part first'),
    });
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a post whose media was deleted', async () => {
    db.socialPost.findMany.mockResolvedValueOnce([
      draft('instagram', [{ id: 'media-1', url: '/a.png', type: 'image', alt: null }]),
    ]);
    await expect(
      approvalService.submitToClient('org-a', 'client-a', 'group-1')
    ).rejects.toMatchObject({ status: 400 });
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it('moves a publishable post to the client, inside that client only', async () => {
    db.socialPost.findMany.mockResolvedValueOnce([
      draft('instagram', [{ id: 'media-1', url: '/a.png', type: 'image', alt: null }]),
    ]);
    db.socialMedia.findMany.mockResolvedValueOnce([{ id: 'media-1', mimeType: 'image/png' }]);
    await approvalService.submitToClient('org-a', 'client-a', 'group-1');
    expect(db.socialPost.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { organizationId: 'org-a', customerId: { in: ['client-a'] }, group: 'group-1' },
    });
    expect(db.socialPost.updateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: { in: ['post-1'] } },
      data: { approvalStep: 'CLIENT' },
    });
  });
});

describe('portalDecide', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does not schedule a post with an open [HOLD], but takes a no', async () => {
    const post = { ...draft('facebook'), settings: {}, content: '[HOLD: price] Hello' };
    db.socialPost.findMany.mockResolvedValue([post]);
    await expect(
      approvalService.portalDecide(session, 'group-1', 'approve', undefined, {
        version: postVersion([post as never]),
      })
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('The team still has to finish this post'),
    });
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
    expect(publishQueue.schedule).not.toHaveBeenCalled();
    await expect(
      approvalService.portalDecide(session, 'group-1', 'reject', 'Price?')
    ).resolves.toMatchObject({ approvalStep: 'REJECTED' });
  });

  it('gives a late approval a new slot on every row and tells the agency', async () => {
    const post = {
      ...draft('facebook'),
      settings: {},
      publishDate: new Date('2020-01-06T05:30:00Z'),
    };
    db.socialPost.findMany.mockResolvedValueOnce([post]);
    const result = await approvalService.portalDecide(session, 'group-1', 'approve', undefined, {
      version: postVersion([post as never]),
    });

    const { data } = db.socialPost.updateMany.mock.calls[0]?.[0] as {
      data: { state: string; publishDate: Date };
    };
    expect(data.state).toBe('QUEUE');
    expect(data.publishDate.getTime()).toBeGreaterThan(Date.now());
    expect(result.movedTo).toBeTruthy();
    await vi.waitFor(() =>
      expect(notificationService.clientDecided).toHaveBeenCalledWith(
        'org-a',
        expect.objectContaining({ decision: 'approved', group: 'group-1' })
      )
    );
  });

  it('does not queue a post twice when the client clicks twice', async () => {
    const post = {
      ...draft('facebook'),
      settings: {},
      publishDate: new Date(Date.now() + 86_400_000),
    };
    db.socialPost.findMany.mockResolvedValueOnce([post]);
    db.socialPost.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      approvalService.portalDecide(session, 'group-1', 'approve', undefined, {
        version: postVersion([post as never]),
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(publishQueue.schedule).not.toHaveBeenCalled();
  });
});

describe('agencyAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['submit_internal', ['draft', 'approve']],
    ['submit_client', 'approve'],
    ['approve', 'approve'],
    ['reject', 'approve'],
  ] as const)("%s checks the right on the post's own client", async (action, needed) => {
    db.socialPost.findMany.mockResolvedValueOnce([draft('facebook')]);
    vi.mocked(requireClient).mockRejectedValueOnce(new Error('Not found'));
    const scope = { organizationId: 'org-a', customerIds: ['client-a'] };
    await expect(approvalService.agencyAction(scope, 'group-1', action, 'No')).rejects.toThrow();
    expect(requireClient).toHaveBeenCalledWith('client-a', needed);
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });
});
