import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('bullmq', () => ({ Worker: vi.fn(), Queue: vi.fn() }));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: vi.fn() }));
vi.mock('./campaign-theme.drafts', () => ({ campaignDraftService: { draftWeek: vi.fn() } }));
vi.mock('./weekly-plan.service', () => ({ weeklyPlanService: { generateForClient: vi.fn() } }));

import type { Job } from 'bullmq';
import { campaignDraftService } from './campaign-theme.drafts';
import { AI_WEEKLY_PLAN_JOB } from './weekly-plan.queue';
import { weeklyPlanService } from './weekly-plan.service';
import { processJob } from './weekly-plan.worker';

const generate = vi.mocked(weeklyPlanService.generateForClient);
const draftWeek = vi.mocked(campaignDraftService.draftWeek);
const job = (name: string, customerId: string) =>
  ({ name, data: { customerId }, attemptsMade: 1, opts: { attempts: 2 } }) as unknown as Job;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => vi.resetAllMocks());

describe('weekly plan worker', () => {
  it('never plans one client twice at the same time, also after a failure', async () => {
    let fail: (error: Error) => void = () => undefined;
    generate.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)));
    const friday = processJob(job(AI_WEEKLY_PLAN_JOB.generate, 'client-a'));
    const campaign = processJob(job(AI_WEEKLY_PLAN_JOB.campaignWeek, 'client-a'));
    const other = processJob(job(AI_WEEKLY_PLAN_JOB.campaignWeek, 'client-b'));
    await settle();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(draftWeek.mock.calls).toEqual([[{ customerId: 'client-b' }, true]]);

    fail(new Error('away'));
    await expect(friday).rejects.toThrow('away');
    await Promise.all([campaign, other]);
    expect(draftWeek).toHaveBeenLastCalledWith({ customerId: 'client-a' }, true);
  });
});
