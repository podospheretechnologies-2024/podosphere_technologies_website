import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
type Process = (job: unknown, token?: string) => Promise<unknown>;
let process: Process;
vi.mock('bullmq', () => ({
  DelayedError: class DelayedError extends Error {},
  Queue: class {},
  Worker: class {
    constructor(_queue: string, processJob: Process) {
      process = processJob;
    }
    on() {}
  },
}));
vi.mock('@/shared/lib/queue', () => ({ createQueueConnection: () => ({}) }));
const run = vi.fn();
vi.mock('./inbox-auto.service', () => ({
  inboxAutoService: { run: (...a: unknown[]) => run(...a) },
}));

import { DelayedError } from 'bullmq';
import { startInboxWorker } from './inbox-auto.worker';

const data = { organizationId: 'o', customerId: 'c', threadId: 't', messageId: 'm' };
const job = {
  name: 'inbox.autoReply',
  data,
  attemptsMade: 0,
  opts: { attempts: 3 },
  updateData: vi.fn(),
  moveToDelayed: vi.fn(),
};

beforeEach(async () => {
  vi.clearAllMocks();
  await startInboxWorker();
});

describe('inbox worker', () => {
  it('puts a comment that waits for a limit back in the queue, with the rule it waits for', async () => {
    run.mockResolvedValue({ waitingForRule: 'rule-1' });
    const before = Date.now();
    await expect(process(job, 'token')).rejects.toBeInstanceOf(DelayedError);
    expect(job.updateData).toHaveBeenCalledWith({ ...data, heldForRule: 'rule-1' });
    const [until, token] = job.moveToDelayed.mock.calls[0];
    expect(until - before).toBeGreaterThanOrEqual(15 * 60_000);
    expect(until - before).toBeLessThanOrEqual(21 * 60_000);
    expect(token).toBe('token');
  });

  it('finishes every other job', async () => {
    run.mockResolvedValue('sent');
    expect(await process({ ...job, attemptsMade: 2 })).toBe('sent');
    expect(run).toHaveBeenCalledWith(data, { lastAttempt: true });
    expect(job.moveToDelayed).not.toHaveBeenCalled();
  });
});
