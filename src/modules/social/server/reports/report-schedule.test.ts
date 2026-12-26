import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialCustomer: { findMany: vi.fn().mockResolvedValue([]) } },
}));
vi.mock('./report.queue', () => ({ getReportQueue: vi.fn(), REPORT_JOB: {} }));

import { prisma } from '@/shared/lib/prisma';
import { reportService } from './report.service';

it('leaves out clients whose finished month was already reported by hand', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const { periodStart, periodEnd } = await reportService.enqueueScheduledMonthlyDeliveries();
  expect(vi.mocked(prisma.socialCustomer.findMany).mock.calls[0][0]?.where).toMatchObject({
    reports: {
      none: { periodStart: new Date(periodStart), createdAt: { gt: new Date(periodEnd) } },
    },
  });
});
