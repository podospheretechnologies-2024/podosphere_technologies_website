import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({ APP_URL: 'https://app.test' }) }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: {} }));
vi.mock('./publish.repository', () => ({
  publishRepository: {
    findPost: vi.fn(),
    findGroupTexts: vi.fn().mockResolvedValue([]),
    findNext: vi.fn().mockResolvedValue(null),
    markPublished: vi.fn(),
    markFailed: vi.fn(),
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
vi.mock('../notifications/notification.service', () => ({ notificationService: {} }));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: {} }));
vi.mock('../posts/recurrence.service', () => ({
  recurrenceService: { afterGroupFinished: vi.fn() },
}));
vi.mock('../posts/post.service', () => ({ readMedia: (value: unknown) => value }));
vi.mock('../storage/storage.factory', () => ({ getStorage: vi.fn() }));
vi.mock('../webhooks/webhook.service', () => ({ webhookService: { queuePublished: vi.fn() } }));
vi.mock('./publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));
vi.mock('../post-sales/post-links', () => ({
  postLinks: { rewriteForPublish: vi.fn(), rewriteComment: vi.fn() },
}));

import { integrationRegistry } from '../integrations/core/integration.registry';
import { postLinks } from '../post-sales/post-links';
import { publishRepository } from './publish.repository';
import { publishService } from './publish.service';

const publishDate = new Date('2026-12-27T05:30:00Z');
const provider = {
  identifier: 'facebook',
  name: 'Facebook',
  maxLength: () => 100,
  post: vi.fn(),
  comment: vi.fn(),
};
const row = {
  id: 'post-1',
  group: 'group-1',
  organizationId: 'org-a',
  customerId: 'client-a',
  parentPostId: null,
  state: 'QUEUE',
  deletedAt: null,
  publishDate,
  content: 'caption',
  media: [],
  settings: {},
  firstComment: 'comment',
  customer: null,
  integration: { id: 'fb', name: 'Page', providerIdentifier: 'facebook', internalId: '1' },
};

beforeEach(() => {
  vi.mocked(publishRepository.findPost).mockResolvedValue(row as never);
  vi.mocked(integrationRegistry.get).mockReturnValue(provider as never);
  provider.post.mockResolvedValue({ releaseId: 'r', releaseUrl: 'u' });
  vi.mocked(postLinks.rewriteForPublish).mockImplementation(async (_post, item) => ({
    ...item,
    content: 'caption with own link',
  }));
  vi.mocked(postLinks.rewriteComment).mockResolvedValue('comment with own link');
});

it('sends the post and its first comment with their own links, and saves neither', async () => {
  const job = { postId: 'post-1', publishDate: publishDate.toISOString() };
  expect(await publishService.publish(job, true)).toBe('published');
  expect(postLinks.rewriteForPublish).toHaveBeenCalledWith(
    row,
    { content: 'caption', media: [] },
    provider
  );
  expect(provider.post.mock.calls[0]![1]).toEqual({ content: 'caption with own link', media: [] });
  expect(postLinks.rewriteComment).toHaveBeenCalledWith(row, 'comment', provider);
  expect(provider.comment.mock.calls[0]![2]).toEqual({
    content: 'comment with own link',
    media: [],
  });
  // What the client approved stays the text of the post.
  expect(publishRepository.markPublished).toHaveBeenCalledWith('post-1', {
    releaseId: 'r',
    releaseUrl: 'u',
  });
});
