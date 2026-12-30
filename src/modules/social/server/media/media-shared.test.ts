import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/org-time-zone', () => ({ orgTimeZone: async () => 'Asia/Kolkata' }));
vi.mock('@/shared/lib/prisma', () => {
  const socialMedia = { count: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() };
  return {
    prisma: {
      socialMedia,
      socialPost: { findMany: vi.fn(), findFirst: vi.fn() },
      $transaction: vi.fn(async () => [0, []]),
    },
  };
});

import { prisma } from '@/shared/lib/prisma';
import type { ClientScope } from '@/shared/server/client-scope';
import { mediaRepository } from './media.repository';
import { mediaService } from './media.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const CLIENT: ClientScope = { organizationId: 'org-a', customerIds: ['client-a'] };

beforeEach(() => vi.clearAllMocks());

describe('files the agency shares', () => {
  const listed = async (scope: ClientScope) => {
    await mediaService.list(scope, { page: 1 });
    return db.socialMedia.findMany.mock.calls[0][0].where;
  };

  it('are listed with the files of the client on screen, and no other client', async () => {
    expect(await listed(CLIENT)).toMatchObject({
      organizationId: 'org-a',
      OR: [{ customerId: 'client-a' }, { customerId: null }],
      deletedAt: null,
    });
  });

  it('are not listed for a member without a client', async () => {
    const where = await listed({ organizationId: 'org-a', customerIds: [] });
    expect(where).toMatchObject({ organizationId: 'org-a', customerId: { in: [] } });
    expect(where).not.toHaveProperty('OR');
  });

  it('cannot be deleted while one client is on screen', async () => {
    db.socialMedia.findFirst.mockResolvedValue(null);
    await expect(mediaService.remove(CLIENT, 'logo')).rejects.toMatchObject({ status: 404 });
    expect(db.socialMedia.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'logo',
      customerId: { in: ['client-a'] },
    });
  });
});

describe('deleting a file', () => {
  beforeEach(() => db.socialMedia.findFirst.mockResolvedValue({ id: 'pic' }));

  it('is refused while posts that are not out yet use it', async () => {
    // 20:00 UTC is already the next day in India.
    db.socialPost.findMany.mockResolvedValue([
      { publishDate: new Date('2027-01-04T20:00:00Z') },
      { publishDate: new Date('2027-01-09T05:00:00Z') },
    ]);
    await expect(mediaService.remove(CLIENT, 'pic')).rejects.toMatchObject({
      status: 409,
      message:
        '2 posts still need this file, the first one is of 5 Jan 2027. Take the file out of those posts or delete them first.',
    });
    expect(db.socialMedia.update).not.toHaveBeenCalled();
    expect(db.socialPost.findMany.mock.calls[0][0]).toMatchObject({
      where: { organizationId: 'org-a', deletedAt: null, state: { not: 'PUBLISHED' } },
      distinct: ['group'],
    });
  });

  it('works when only published posts use it', async () => {
    db.socialPost.findMany.mockResolvedValue([]);
    await mediaService.remove(CLIENT, 'pic');
    expect(db.socialMedia.update).toHaveBeenCalledTimes(1);
  });
});

describe('files in posts', () => {
  it('counts posts of every state, also as a video cover, but no deleted ones', async () => {
    db.socialPost.findFirst.mockResolvedValueOnce({ id: 'post' }).mockResolvedValueOnce(null);
    expect(await mediaRepository.usedInPosts('org-a', ['pic', 'free'])).toEqual(['pic']);
    expect(db.socialPost.findFirst.mock.calls[0][0].where).toEqual({
      organizationId: 'org-a',
      deletedAt: null,
      OR: [
        { media: { array_contains: [{ id: 'pic' }] } },
        { settings: { path: '$.options.youtube.thumbnailMediaId', equals: 'pic' } },
      ],
    });
  });
});
