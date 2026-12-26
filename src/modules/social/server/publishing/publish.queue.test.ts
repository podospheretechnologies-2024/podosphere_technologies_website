import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queue } = vi.hoisted(() => ({
  queue: { getJob: vi.fn(), remove: vi.fn(), addBulk: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('bullmq', () => ({
  Queue: class {
    getJob = queue.getJob;
    remove = queue.remove;
    addBulk = queue.addBulk;
  },
}));

const { publishQueue } = await import('./publish.queue');

const date = new Date('2026-12-26T10:00:00Z');
const job = { postId: 'post-1', publishDate: date, runAt: date };

function existingJob(state: string) {
  const existing = { getState: vi.fn().mockResolvedValue(state), remove: vi.fn() };
  queue.getJob.mockResolvedValue(existing);
  return existing;
}

beforeEach(() => {
  queue.getJob.mockReset();
  queue.remove.mockReset();
  queue.addBulk.mockReset();
});

describe('publishQueue.schedule from the sweep', () => {
  it('replaces a job that ended while its post is still waiting', async () => {
    const existing = existingJob('completed');
    await publishQueue.schedule([job], { replace: false });
    expect(existing.remove).toHaveBeenCalledTimes(1);
    expect(queue.addBulk).toHaveBeenCalledTimes(1);
  });

  it('keeps a job that is still pending or running, and one that gave up', async () => {
    for (const state of ['delayed', 'waiting', 'active', 'failed']) {
      const existing = existingJob(state);
      await publishQueue.schedule([job], { replace: false });
      expect(existing.remove).not.toHaveBeenCalled();
    }
  });

  it('finds the posts whose job gave up', async () => {
    existingJob('failed');
    expect([...(await publishQueue.findFailed(['post-1']))]).toEqual(['post-1']);
    existingJob('delayed');
    expect((await publishQueue.findFailed(['post-1'])).size).toBe(0);
  });

  it('adds a job that was lost', async () => {
    queue.getJob.mockResolvedValue(undefined);
    await publishQueue.schedule([job], { replace: false });
    expect(queue.addBulk).toHaveBeenCalledTimes(1);
  });
});
