import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('bullmq', () => ({ Worker: vi.fn(), Queue: vi.fn() }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('@/shared/server/audit.service', () => ({ logAudit: vi.fn() }));
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
const queueAdd = vi.fn();
vi.mock('./integration.queue', async (original) => ({
  ...(await original<typeof import('./integration.queue')>()),
  getIntegrationQueue: () => ({ add: (...args: unknown[]) => queueAdd(...args) }),
}));
vi.mock('@/shared/lib/prisma', () => {
  const deletable = () => ({ deleteMany: vi.fn() });
  return {
    prisma: {
      user: { findMany: vi.fn() },
      dataDeletionRequest: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
      },
      socialIntegration: { findMany: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
      socialPost: { groupBy: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
      socialPostSale: { updateMany: vi.fn() },
      socialSalesCode: { deleteMany: vi.fn() },
      socialShortLink: { updateMany: vi.fn() },
      socialPostError: deletable(),
      socialTagsOnPosts: deletable(),
      socialExternalPost: deletable(),
      socialInsightDaily: deletable(),
      socialAudienceSnapshot: deletable(),
      socialSyncState: deletable(),
      socialLeadForm: deletable(),
      socialMetaEvent: deletable(),
      socialReviewCard: deletable(),
      socialWebhookIntegration: deletable(),
      $transaction: vi.fn(),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import { deletionRequestService } from './deletion-request.service';
import { processDeletionRequest } from './integration.worker';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;
const ORG = 'org-a';
const request = {
  id: 'r1',
  confirmationCode: 'code-1',
  email: 'owner@example.com',
  metaUserId: null,
  source: 'web_form',
  status: 'received',
  workspaceName: null,
  createdAt: new Date('2026-12-26T06:00:00Z'),
};
const channels = [
  { id: 'fb-1', name: 'Page', providerIdentifier: 'facebook' },
  { id: 'ig-1', name: 'Profile', providerIdentifier: 'instagram' },
];

beforeEach(() => {
  vi.resetAllMocks();
  db.user.findMany.mockResolvedValue([{ email: 'owner@example.com' }]);
  db.socialIntegration.findMany.mockResolvedValue(channels);
  db.socialPost.findMany.mockResolvedValue([]);
  db.socialPost.groupBy.mockResolvedValue([{ integrationId: 'fb-1', _count: { _all: 12 } }]);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('deciding a data deletion request', () => {
  it('lists requests of the workspace’s own emails with channels and post counts', async () => {
    db.dataDeletionRequest.findMany.mockResolvedValue([request]);
    const list = await deletionRequestService.listOpen(ORG);

    expect(db.user.findMany.mock.calls[0]![0].where).toEqual({
      organizationId: ORG,
      deletedAt: null,
    });
    expect(db.dataDeletionRequest.findMany.mock.calls[0]![0].where).toMatchObject({
      source: 'web_form',
      email: { in: ['owner@example.com'] },
    });
    expect(list.requests).toMatchObject([{ id: 'r1', confirmed: false }]);
    expect(list.channels.map(({ id, posts }) => [id, posts])).toEqual([
      ['fb-1', 12],
      ['ig-1', 0],
    ]);
  });

  it('refuses a request that is not from this workspace', async () => {
    db.dataDeletionRequest.findFirst.mockResolvedValue(null);
    await expect(
      deletionRequestService.confirm('org-b', 'r1', ['fb-1', 'ig-1'])
    ).rejects.toMatchObject({ status: 404 });
    await expect(deletionRequestService.decline('org-b', 'r1')).rejects.toMatchObject({
      status: 404,
    });
    expect(queueAdd).not.toHaveBeenCalled();
    expect(db.dataDeletionRequest.updateMany).not.toHaveBeenCalled();
  });

  it('asks again when the channels are not the ones shown', async () => {
    db.dataDeletionRequest.findFirst.mockResolvedValue(request);
    await expect(deletionRequestService.confirm(ORG, 'r1', ['fb-1'])).rejects.toMatchObject({
      status: 409,
    });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('does not queue a request that was closed in the meantime', async () => {
    db.dataDeletionRequest.findFirst.mockResolvedValue(request);
    db.dataDeletionRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(deletionRequestService.confirm(ORG, 'r1', ['ig-1', 'fb-1'])).rejects.toMatchObject(
      { status: 409 }
    );
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('queues exactly the confirmed channels', async () => {
    db.dataDeletionRequest.findFirst.mockResolvedValue(request);
    db.dataDeletionRequest.updateMany.mockResolvedValue({ count: 1 });
    await deletionRequestService.confirm(ORG, 'r1', ['ig-1', 'fb-1']);
    expect(db.dataDeletionRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: { in: ['received', 'processing', 'confirmed'] } },
      data: { status: 'confirmed' },
    });
    expect(queueAdd).toHaveBeenCalledWith('integration.deletion.request', {
      confirmationCode: 'code-1',
      organizationId: ORG,
      integrationIds: ['fb-1', 'ig-1'],
    });
  });

  it('declines without deleting', async () => {
    db.dataDeletionRequest.findFirst.mockResolvedValue(request);
    await deletionRequestService.decline(ORG, 'r1');
    expect(db.dataDeletionRequest.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { email: 'owner@example.com', source: 'web_form' },
      data: { status: 'declined' },
    });
    expect(queueAdd).not.toHaveBeenCalled();
  });
});

describe('the deletion job', () => {
  it.each(['received', 'processing', 'declined', 'completed'])(
    'deletes nothing for a form request that is %s',
    async (status) => {
      db.dataDeletionRequest.findUnique.mockResolvedValue({ ...request, status });
      const result = await processDeletionRequest({ confirmationCode: 'code-1' });
      expect(result).toEqual({ ok: false, reason: 'not_confirmed' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      // An old request in progress goes back to the list, where an admin decides.
      expect(db.dataDeletionRequest.update).toHaveBeenCalledTimes(status === 'processing' ? 1 : 0);
    }
  );

  it('deletes only the confirmed channels of that workspace', async () => {
    db.dataDeletionRequest.findUnique.mockResolvedValue({ ...request, status: 'confirmed' });
    await processDeletionRequest({
      confirmationCode: 'code-1',
      organizationId: ORG,
      integrationIds: ['fb-1', 'ig-1'],
    });
    expect(db.socialIntegration.findMany.mock.calls[0]![0].where).toMatchObject({
      id: { in: ['fb-1', 'ig-1'] },
      organizationId: ORG,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(db.dataDeletionRequest.updateMany.mock.calls[0]![0].data).toMatchObject({
      status: 'completed',
    });
  });

  it('takes the post out of the sales and links, and keeps codes of a post that is elsewhere too', async () => {
    db.dataDeletionRequest.findUnique.mockResolvedValue({ ...request, status: 'confirmed' });
    db.socialIntegration.findMany.mockResolvedValue([{ id: 'fb-1' }]);
    db.socialPost.findMany
      .mockResolvedValueOnce([{ group: 'only-here' }, { group: 'also-linkedin' }])
      .mockResolvedValueOnce([{ group: 'also-linkedin' }]);
    await processDeletionRequest({
      confirmationCode: 'code-1',
      organizationId: ORG,
      integrationIds: ['fb-1'],
    });
    expect(db.socialSalesCode.deleteMany).toHaveBeenCalledWith({
      where: { postGroup: { in: ['only-here'] } },
    });
    // People still click the link in the live post, so it stays, without the post.
    expect(db.socialShortLink.updateMany).toHaveBeenCalledWith({
      where: { integrationId: 'fb-1' },
      data: { postGroup: null, integrationId: null, trackKey: null },
    });
    expect(db.socialPostSale.updateMany).toHaveBeenCalledTimes(3);
  });

  it('takes the webhook events of the channel along, and nobody else’s', async () => {
    db.dataDeletionRequest.findUnique.mockResolvedValue({ ...request, status: 'confirmed' });
    db.socialIntegration.findUnique.mockResolvedValue({
      organizationId: ORG,
      internalId: 'page-1',
      providerIdentifier: 'facebook',
    });
    await processDeletionRequest({
      confirmationCode: 'code-1',
      organizationId: ORG,
      integrationIds: ['fb-1', 'ig-1'],
    });
    expect(db.socialMetaEvent.deleteMany.mock.calls[0]![0].where).toEqual({
      organizationId: ORG,
      accountId: 'page-1',
      object: 'page',
    });
    expect(db.socialLeadForm.deleteMany).toHaveBeenCalledWith({ where: { integrationId: 'fb-1' } });
    // And the reviews that were picked from its inbox, with their proof of consent.
    expect(db.socialReviewCard.deleteMany.mock.calls[0]![0].where).toEqual({
      organizationId: ORG,
      inboxMessage: { thread: { channelInternalId: 'page-1' } },
    });
  });

  it('still runs Meta’s own signed request at once', async () => {
    db.dataDeletionRequest.findUnique.mockResolvedValue({
      ...request,
      email: null,
      metaUserId: 'meta-1',
      source: 'meta_callback',
      status: 'processing',
    });
    expect(await processDeletionRequest({ confirmationCode: 'code-1' })).toEqual({
      ok: true,
      deleted: 2,
    });
    expect(db.socialIntegration.findMany.mock.calls[0]![0].where).toMatchObject({
      additionalSettings: { path: '$.metaUserId', equals: 'meta-1' },
    });
  });
});
