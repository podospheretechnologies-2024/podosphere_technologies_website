import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialPost: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    socialPostError: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('../integrations/core/integration.registry', () => ({
  integrationRegistry: { get: vi.fn() },
}));
vi.mock('../integrations/integration.repository', () => ({ integrationRepository: {} }));
vi.mock('../integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn().mockResolvedValue('token') },
}));
vi.mock('../media/media.repository', () => ({ mediaRepository: {} }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: {
    publishHeld: vi.fn().mockResolvedValue(null),
    postFailed: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: { postFailed: vi.fn() } }));
vi.mock('../posts/recurrence.service', () => ({
  recurrenceService: { afterGroupFinished: vi.fn() },
}));
vi.mock('../posts/post.service', () => ({ readMedia: () => [] }));
vi.mock('../storage/storage.factory', () => ({ getStorage: vi.fn() }));
vi.mock('../webhooks/webhook.service', () => ({ webhookService: { queuePublished: vi.fn() } }));
vi.mock('./publish.queue', () => ({
  publishQueue: { schedule: vi.fn(), findFailed: vi.fn() },
}));

import { prisma } from '@/shared/lib/prisma';
import { mayBeLive } from '../../lib/publish-error';
import { integrationRegistry } from '../integrations/core/integration.registry';
import { notificationService } from '../notifications/notification.service';
import { publishQueue } from './publish.queue';
import { publishService } from './publish.service';

const db = prisma.socialPost as unknown as Record<string, ReturnType<typeof vi.fn>>;
const post = vi.fn();
const publishDate = new Date('2026-12-27T05:30:00Z');
const job = { postId: 'post-1', publishDate: publishDate.toISOString() };
const since = new Date('2026-12-26T10:00:00Z');

function queued(fields: Record<string, unknown> = {}) {
  db.findUnique!.mockResolvedValue({
    id: 'post-1',
    group: 'group-1',
    organizationId: 'org-a',
    customerId: 'client-a',
    parentPostId: null,
    state: 'QUEUE',
    approvalStep: null,
    deletedAt: null,
    publishDate,
    createdAt: new Date('2026-12-26T11:00:00Z'),
    content: 'Hello',
    media: [],
    firstComment: null,
    customer: { name: 'Brand A', clientApprovalSince: since },
    integration: { id: 'li', name: 'Page', providerIdentifier: 'linkedin', internalId: 'x' },
    ...fields,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  db.updateMany!.mockResolvedValue({ count: 1 });
  db.findFirst!.mockResolvedValue(null);
  db.findMany!.mockResolvedValue([]);
  vi.mocked(integrationRegistry.get).mockReturnValue({ identifier: 'linkedin', post } as never);
  post.mockResolvedValue({ releaseId: 'r', releaseUrl: 'u' });
});

describe('the last guard before publishing', () => {
  it('does not publish without the yes, keeps the post as a draft in review and tells the team', async () => {
    queued();
    expect(await publishService.publish(job, true)).toBe('held');
    expect(post).not.toHaveBeenCalled();
    expect(db.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        organizationId: 'org-a',
        customerId: 'client-a',
        group: 'group-1',
        state: 'QUEUE',
        // Rows without a step are NULL, which `not` alone would never match.
        OR: [{ approvalStep: null }, { approvalStep: { not: 'APPROVED' } }],
      }),
      data: expect.objectContaining({ state: 'DRAFT', approvalStep: 'INTERNAL' }),
    });
    expect(notificationService.publishHeld).toHaveBeenCalledWith('org-a', {
      customerId: 'client-a',
      customerName: 'Brand A',
      group: 'group-1',
      reason: 'not_approved',
    });
  });

  it('tells the team once when several channels of the post come up', async () => {
    queued();
    db.updateMany!.mockResolvedValueOnce({ count: 0 });
    expect(await publishService.publish(job, true)).toBe('held');
    expect(notificationService.publishHeld).not.toHaveBeenCalled();
  });

  it('ignores a stale job of a post that is back with the client, however late it is', async () => {
    queued({ state: 'DRAFT', approvalStep: 'CLIENT' });
    expect(await publishService.publish(job, true)).toBe('skipped');
    expect(post).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['approved by the client', { approvalStep: 'APPROVED' }],
    ['scheduled before the switch went on', { createdAt: new Date('2026-12-26T09:00:00Z') }],
    ['of a client without the switch', { customer: { name: 'B', clientApprovalSince: null } }],
    ['without a client', { customer: null, customerId: null }],
  ])('publishes a post %s', async (_name, fields) => {
    queued(fields);
    expect(await publishService.publish(job, true)).toBe('published');
    expect(post).toHaveBeenCalledTimes(1);
  });

  describe('with an open [HOLD]', () => {
    const text = (content: string, state = 'QUEUE', firstComment: string | null = null) => ({
      state,
      content,
      firstComment,
    });

    it.each([
      ['its text', [text('[HOLD: price] Now cheaper')]],
      ['the text of another channel', [text('Hello'), text(' [hold: date] Hello')]],
      ['the first comment', [text('Hello', 'QUEUE', '[HOLD: link]')]],
    ])('takes an approved post back when %s has it', async (_name, texts) => {
      queued({ approvalStep: 'APPROVED' });
      db.findMany!.mockResolvedValue(texts);
      expect(await publishService.publish(job, true)).toBe('held');
      expect(post).not.toHaveBeenCalled();
      expect(db.findMany!.mock.calls[0]![0].where).toEqual({
        organizationId: 'org-a',
        group: 'group-1',
        deletedAt: null,
      });
      expect(db.updateMany).toHaveBeenCalledWith({
        where: { organizationId: 'org-a', group: 'group-1', deletedAt: null, state: 'QUEUE' },
        data: {
          state: 'DRAFT',
          approvalStep: 'INTERNAL',
          error: 'Not published: Finish the [HOLD] part first.',
        },
      });
      expect(notificationService.publishHeld).toHaveBeenCalledWith(
        'org-a',
        expect.objectContaining({ reason: 'open_hold' })
      );
    });

    it('fails a comment under a post that is live already', async () => {
      queued({
        approvalStep: 'APPROVED',
        parentPostId: 'root',
        parentPost: { state: 'PUBLISHED', releaseId: 'r' },
      });
      db.findMany!.mockResolvedValue([text('Hello', 'PUBLISHED'), text('[HOLD: link]')]);
      expect(await publishService.publish(job, true)).toBe('failed');
      expect(post).not.toHaveBeenCalled();
      expect(notificationService.postFailed).toHaveBeenCalledWith(
        'org-a',
        expect.objectContaining({ underLivePost: true })
      );
    });
  });
});

describe('a job that gave up', () => {
  it.each([
    ['post', null, false],
    ['comment', 'root', true],
  ])('says that the %s may be live', async (_name, parentPostId, underLivePost) => {
    queued({ approvalStep: 'APPROVED', parentPostId });
    db.findMany!.mockResolvedValueOnce([{ id: 'post-1', publishDate }]);
    vi.mocked(publishQueue.findFailed).mockResolvedValue(new Set(['post-1']));
    expect(await publishService.sweep()).toEqual({ queued: 0 });
    const told = vi.mocked(notificationService.postFailed).mock.lastCall![1];
    expect(told.underLivePost).toBe(underLivePost);
    expect(mayBeLive(told.message)).toBe(true);
  });
});
