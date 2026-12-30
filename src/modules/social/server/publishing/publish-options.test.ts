import { beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('../media/media.repository', () => ({ mediaRepository: { findManyByIds: vi.fn() } }));
vi.mock('../notifications/notification.service', () => ({
  notificationService: {
    postFailed: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock('../ops-portal/portal-events.service', () => ({ portalEvents: { postFailed: vi.fn() } }));
vi.mock('../posts/recurrence.service', () => ({
  recurrenceService: { afterGroupFinished: vi.fn() },
}));
vi.mock('../posts/post.service', () => ({ readMedia: (value: unknown) => value }));
vi.mock('../storage/storage.factory', () => ({
  getStorage: () => ({ read: async (name: string) => Buffer.from(name) }),
}));
vi.mock('../webhooks/webhook.service', () => ({ webhookService: { queuePublished: vi.fn() } }));
vi.mock('./publish.queue', () => ({ publishQueue: { schedule: vi.fn() } }));

import { integrationRegistry } from '../integrations/core/integration.registry';
import type { PublishItem } from '../integrations/core/social-provider.interface';
import { mediaRepository } from '../media/media.repository';
import { notificationService } from '../notifications/notification.service';
import { recurrenceService } from '../posts/recurrence.service';
import { webhookService } from '../webhooks/webhook.service';
import { publishRepository } from './publish.repository';
import { publishService } from './publish.service';

const publishDate = new Date('2026-12-27T05:30:00Z');
const job = { postId: 'post-1', publishDate: publishDate.toISOString() };
const post = vi.fn();
const afterPublished = vi.fn();
const rows = {
  film: { id: 'film', name: 'film.mp4', path: '/m/film.mp4', type: 'VIDEO', format: 'POST' },
  thumb: { id: 'thumb', name: 't.png', path: '/m/t.png', type: 'IMAGE', format: 'POST' },
};

function queued(options: object | undefined, owners: Partial<Record<keyof typeof rows, string>>) {
  vi.mocked(publishRepository.findPost).mockResolvedValue({
    id: 'post-1',
    group: 'group-1',
    organizationId: 'org-a',
    customerId: 'client-a',
    parentPostId: null,
    state: 'QUEUE',
    deletedAt: null,
    publishDate,
    content: 'Our film',
    media: [{ id: 'film', type: 'video', alt: null }],
    settings: options ? { options, clientNotes: [] } : { clientNotes: [] },
    firstComment: null,
    customer: null,
    integration: { id: 'yt', name: 'TV', providerIdentifier: 'youtube', internalId: 'UC1' },
  } as never);
  vi.mocked(mediaRepository.findManyByIds).mockImplementation(
    async (_org, ids) =>
      Object.values(rows)
        .filter((row) => ids.includes(row.id))
        .map((row) => ({
          mimeType: null,
          customerId: 'client-a',
          ...row,
          ...(owners[row.id as keyof typeof rows] && {
            customerId: owners[row.id as keyof typeof rows],
          }),
        })) as never
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  post.mockResolvedValue({ releaseId: 'r', releaseUrl: 'u' });
  afterPublished.mockResolvedValue(null);
  vi.mocked(integrationRegistry.get).mockReturnValue({
    identifier: 'youtube',
    name: 'YouTube',
    post,
    afterPublished,
  } as never);
});

const item = () => post.mock.calls[0]![1] as PublishItem;

describe('publishing channel options', () => {
  it('hands a post without options to the provider exactly as before', async () => {
    for (const options of [undefined, {}, { youtube: { title: '' } }]) {
      post.mockClear();
      queued(options, {});
      expect(await publishService.publish(job, true)).toBe('published');
      expect(Object.keys(item())).toEqual(['content', 'media']);
      // Tagged people are found by the id of their picture.
      expect(item().media[0]).toMatchObject({ id: 'film' });
      expect(mediaRepository.findManyByIds).toHaveBeenLastCalledWith('org-a', ['film']);
    }
  });

  it('tells the provider whose alt text it is, and when the queue gives up', async () => {
    queued(undefined, {});
    const row = await publishRepository.findPost('post-1');
    for (const ownAlt of [true, undefined]) {
      post.mockClear();
      const media = [{ id: 'film', type: 'image', alt: 'A lamp', ...(ownAlt && { ownAlt }) }];
      vi.mocked(publishRepository.findPost).mockResolvedValue({ ...row, media } as never);
      await publishService.publish(job, Boolean(ownAlt));
      expect(item().media[0]).toMatchObject({ alt: 'A lamp' });
      expect(item().media[0]!.ownAlt).toBe(ownAlt);
      expect(post.mock.calls[0]![0]).toMatchObject({ isLastAttempt: Boolean(ownAlt) });
    }
  });

  it('hands over the options of this channel and the thumbnail file', async () => {
    queued({ youtube: { title: 'Film', thumbnailMediaId: 'thumb' }, linkedin: { x: 1 } }, {});
    expect(await publishService.publish(job, true)).toBe('published');
    expect(item().options).toEqual({ youtube: { title: 'Film', thumbnailMediaId: 'thumb' } });
    expect(item().media).toHaveLength(1);
    expect(item().thumbnail).toMatchObject({ type: 'image', url: 'https://app.test/m/t.png' });
    expect((await item().thumbnail!.read()).toString()).toBe('t.png');
  });

  it('does not publish with a thumbnail of another client', async () => {
    queued({ youtube: { thumbnailMediaId: 'thumb' } }, { thumb: 'client-b' });
    expect(await publishService.publish(job, true)).toBe('failed');
    expect(post).not.toHaveBeenCalled();
    // The channel moved to client A with its post; the files stayed where they were.
    queued({ youtube: { thumbnailMediaId: 'thumb' } }, { thumb: 'client-b', film: 'client-b' });
    expect(await publishService.publish(job, true)).toBe('published');
  });

  it('stays published and tells the team when a part of it did not work', async () => {
    queued(undefined, {});
    const release = { releaseId: 'r', releaseUrl: 'u' };
    expect(await publishService.publish(job, true)).toBe('published');
    expect(notificationService.create).not.toHaveBeenCalled();

    post.mockResolvedValue({ ...release, warning: 'No thumbnail.' });
    expect(await publishService.publish(job, true)).toBe('published');
    expect(publishRepository.markPublished).toHaveBeenLastCalledWith('post-1', release);
    expect(publishRepository.markFailed).not.toHaveBeenCalled();
    expect(notificationService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-a',
        customerId: 'client-a',
        type: 'alert',
        content: 'TV: No thumbnail.',
      })
    );
  });

  it('is saved as published, with all that follows, before the last step', async () => {
    queued({ youtube: { title: 'Film', thumbnailMediaId: 'thumb' } }, {});
    const release = { releaseId: 'r', releaseUrl: 'u' };
    afterPublished.mockImplementation(async (_target, published, result) => {
      expect(publishRepository.markPublished).toHaveBeenCalledWith('post-1', release);
      expect(recurrenceService.afterGroupFinished).toHaveBeenCalled();
      expect(webhookService.queuePublished).toHaveBeenCalled();
      expect(published.thumbnail).toBeDefined();
      expect(result).toEqual(release);
      return 'No thumbnail.';
    });
    expect(await publishService.publish(job, false)).toBe('published');
    expect(afterPublished).toHaveBeenCalledTimes(1);
    const alert = expect.objectContaining({ type: 'alert', content: 'TV: No thumbnail.' });
    expect(notificationService.create).toHaveBeenCalledWith(alert);
  });

  it('never goes out again when the last step breaks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    queued(undefined, {});
    afterPublished.mockRejectedValue(new Error('worker stopped'));
    expect(await publishService.publish(job, false)).toBe('published');
    expect(publishRepository.markFailed).not.toHaveBeenCalled();
    const content = expect.stringMatching(/live, but a part of it did not work/);
    expect(notificationService.create).toHaveBeenCalledWith(expect.objectContaining({ content }));

    // The same job once more, as after a restart halfway: the post is not in the queue any more.
    const row = await publishRepository.findPost('post-1');
    vi.mocked(publishRepository.findPost).mockResolvedValue({
      ...row,
      state: 'PUBLISHED',
    } as never);
    expect(await publishService.publish(job, false)).toBe('skipped');
    expect(post).toHaveBeenCalledTimes(1);
  });
});
