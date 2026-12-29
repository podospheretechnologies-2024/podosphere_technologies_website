import { expect, it, vi } from 'vitest';

const added = vi.hoisted(() => ({ by: [] as [queue: string, id: string][], closed: 0 }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: () => ({}) }));
vi.mock('bullmq', () => ({
  Queue: class {
    constructor(private readonly name: string) {}
    addBulk(jobs: { opts: { jobId: string } }[]) {
      added.by.push(...jobs.map(({ opts }): [string, string] => [this.name, opts.jobId]));
    }
    close() {
      added.closed += 1;
    }
  },
}));

import { closeAiTeamQueues, enqueueTeamJobs } from './team.queue';

it('keeps long work out of the way of the short', async () => {
  await enqueueTeamJobs(['a', 'b']);
  await enqueueTeamJobs(['report'], true);
  expect(added.by).toEqual([
    ['social-ai-team-queue', 'a'],
    ['social-ai-team-queue', 'b'],
    ['social-ai-team-long-queue', 'report'],
  ]);
  await closeAiTeamQueues();
  expect(added.closed).toBe(2);
});
