import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({ getServerEnv: () => ({}) }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('../inbox/inbox.service', () => ({ backfillInboxContactNames: vi.fn() }));
vi.mock('./youtube-sync', () => ({ syncYouTube: vi.fn() }));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialIntegration: { findMany: vi.fn().mockResolvedValue([]) },
    socialExternalPost: { findMany: vi.fn().mockResolvedValue([]) },
    socialCompetitor: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { ANALYTICS_JOB } from './analytics.queue';
import { processJob } from './analytics.worker';
import { syncLinkedIn } from './linkedin-sync';
import { syncYouTube } from './youtube-sync';

const { syncPosts, syncPostMetrics, syncDailyInsights } = ANALYTICS_JOB;

async function workspacesRead(data: object | undefined) {
  for (const name of [syncPosts, syncPostMetrics, syncDailyInsights]) {
    await processJob({ name, data });
  }
  return [prisma.socialIntegration.findMany, prisma.socialCompetitor.findMany].flatMap((find) =>
    vi.mocked(find).mock.calls.map(([query]) => query?.where?.organizationId)
  );
}

describe('Facebook and Instagram sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('reads one workspace when a person started it', async () => {
    const own = 'org-a';
    expect(await workspacesRead({ organizationId: own })).toEqual([own, own, own, own]);
  });

  it('reads every workspace on its own timer', async () => {
    expect(await workspacesRead(undefined)).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('sync of other platforms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('runs with the same job, once, and never fails it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(syncYouTube).mockRejectedValueOnce(new Error('quota'));
    const data = { organizationId: 'org-a' };
    await processJob({ name: syncPosts, data });
    await processJob({ name: syncDailyInsights, data });
    await processJob({ name: syncPostMetrics, data, attemptsMade: 1 });
    await processJob({ name: ANALYTICS_JOB.inboxNamesBackfill, data });
    expect(vi.mocked(syncYouTube).mock.calls).toEqual([
      ['posts', data],
      ['daily-numbers', data],
    ]);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('LinkedIn is not supported yet and reads nothing', async () => {
    await expect(syncLinkedIn('posts', {})).resolves.toMatchObject({ supported: false });
    expect(prisma.socialIntegration.findMany).not.toHaveBeenCalled();
  });
});
