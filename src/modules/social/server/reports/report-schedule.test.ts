import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const add = vi.fn(async (_name: string, _data: unknown, options?: { jobId?: string }) => ({
  id: options?.jobId,
}));
const findCustomers = vi.fn();

vi.mock('./report.queue', async (original) => ({
  ...(await original<typeof import('./report.queue')>()),
  getReportQueue: () => ({ add }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialCustomer: { findMany: findCustomers } },
}));

const { reportService } = await import('./report.service');

beforeEach(() => {
  add.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  findCustomers.mockResolvedValue([
    { id: 'client-A', organizationId: 'org', organization: { plan: 'AGENCY_PRO' } },
    { id: 'client-B', organizationId: 'org', organization: { plan: 'AGENCY_PRO' } },
  ]);
});

describe('monthly report schedule', () => {
  it('makes every report without sending any of them to a client', async () => {
    const result = await reportService.enqueueScheduledMonthlyDeliveries();
    expect(result.queued).toBe(2);
    expect(add).toHaveBeenCalledTimes(2);
    for (const [, data] of add.mock.calls) expect(data).not.toHaveProperty('deliverEmail');
  });
});
