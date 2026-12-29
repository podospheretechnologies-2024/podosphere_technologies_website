import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const jobs = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialAiTeamJob: jobs,
    $transaction: (work: (tx: unknown) => unknown) => work({ socialAiTeamJob: jobs }),
  },
}));
vi.mock('./team.queue', () => ({ enqueueTeamJobs: vi.fn() }));

import { failJob } from './team-jobs';

const job = {
  id: 'new',
  organizationId: 'o1',
  customerId: 'c1',
  kind: 'MAKE',
  subject: 'post-1',
  status: 'RUNNING',
  activeKey: 'c1:MAKE:post-1',
  createdAt: new Date('2027-01-02'),
};

describe('failJob', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    jobs.updateMany.mockResolvedValue({ count: 1 });
  });

  it('brings the version from before back, with the reason', async () => {
    jobs.findUnique.mockResolvedValue(job);
    jobs.findFirst.mockResolvedValue({ id: 'old' });
    await failJob('new', 'The budget is used up.');
    expect(jobs.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'FAILED',
      activeKey: null,
    });
    expect(jobs.update).toHaveBeenCalledWith({
      where: { id: 'old' },
      data: {
        activeKey: job.activeKey,
        note: 'The budget is used up. You see the version from before.',
      },
    });
  });

  it('shows the failure itself when there is nothing from before', async () => {
    jobs.findUnique.mockResolvedValue(job);
    jobs.findFirst.mockResolvedValue(null);
    await failJob('new', 'It did not work.');
    expect(jobs.updateMany.mock.calls[0][0].data).toEqual({
      status: 'FAILED',
      note: 'It did not work.',
    });
    expect(jobs.update).not.toHaveBeenCalled();
  });

  it('leaves a job alone that is finished, and brings nothing back when it was replaced', async () => {
    jobs.findUnique.mockResolvedValue({ ...job, status: 'READY' });
    await failJob('new', 'Too late.');
    expect(jobs.updateMany).not.toHaveBeenCalled();

    jobs.findUnique.mockResolvedValue(job);
    jobs.findFirst.mockResolvedValue({ id: 'old' });
    jobs.updateMany.mockResolvedValue({ count: 0 });
    await failJob('new', 'Too late.');
    expect(jobs.update).not.toHaveBeenCalled();
  });
});
