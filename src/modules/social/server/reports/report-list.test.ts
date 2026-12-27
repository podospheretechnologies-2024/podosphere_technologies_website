import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialClientReport: { findMany } } }));
vi.mock('./report.queue', () => ({ getReportQueue: vi.fn(), REPORT_JOB: {} }));

import type { ClientScope } from '@/shared/server/client-scope';
import { reportService } from './report.service';

const scope: ClientScope = { organizationId: 'org-1', customerIds: ['client-a'] };

describe('report list', () => {
  beforeEach(() => findMany.mockReset().mockResolvedValue([]));

  it('keeps the caller’s clients when a client filter is given', async () => {
    await reportService.list(scope, { customerId: 'client-b' });
    expect(findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
      AND: [{ customerId: 'client-b' }],
    });
  });
});
