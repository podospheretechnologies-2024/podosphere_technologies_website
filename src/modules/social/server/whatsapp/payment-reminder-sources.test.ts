import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialOpsPortalLink: { findMany: vi.fn() },
    opsClient: { findMany: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { selectReminderPayments } from './payment-reminder-sources';

type Mocked = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const db = prisma as unknown as Mocked;

const hand = (id: string, socialCustomerId = 'c1') => ({
  id,
  organizationId: 'org-a',
  externalId: null as string | null,
  client: { socialCustomerId, externalSource: null as string | null, status: 'active' },
});
const mirrored = (id: string, status = 'active', socialCustomerId = 'c1') => ({
  id,
  organizationId: 'org-a',
  externalId: id as string | null,
  client: { socialCustomerId, externalSource: 'ops_portal' as string | null, status },
});
const ids = async (rows: ReturnType<typeof hand>[]) =>
  (await selectReminderPayments(rows)).map((row) => row.id);

function setup(switchOn: boolean, mirroredCustomers: string[] = ['c1']) {
  // The query itself asks for active links with the switch on.
  db.socialOpsPortalLink.findMany.mockResolvedValue(switchOn ? [{ organizationId: 'org-a' }] : []);
  db.opsClient.findMany.mockResolvedValue(
    mirroredCustomers.map((socialCustomerId) => ({ socialCustomerId }))
  );
}

describe('payment reminders and portal bills', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks only for active links that opted in', async () => {
    setup(false);
    await ids([mirrored('m1')]);
    expect(db.socialOpsPortalLink.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: { in: ['org-a'] },
        status: 'active',
        paymentRemindersFromPortal: true,
      },
      select: { organizationId: true },
    });
  });

  it('leaves mirrored bills out without the switch or a link; hand bills are unchanged', async () => {
    setup(false);
    await expect(ids([hand('h1'), mirrored('m1')])).resolves.toEqual(['h1']);
    expect(db.opsClient.findMany).not.toHaveBeenCalled();
  });

  it('with the switch on uses only mirrored bills for a mirrored client', async () => {
    setup(true);
    await expect(ids([hand('h1'), mirrored('m1'), hand('h2', 'c2')])).resolves.toEqual([
      'm1',
      'h2',
    ]);
  });

  it.each(['lost', 'on_hold', 'completed'])(
    'skips a %s client, without falling back to the hand-entered bill',
    async (status) => {
      setup(true);
      await expect(ids([hand('h1'), mirrored('m1', status)])).resolves.toEqual([]);
    }
  );

  it('ignores a bill typed onto a mirrored row by hand', async () => {
    setup(true);
    const typed = { ...mirrored('t1'), externalId: null };
    await expect(ids([typed, mirrored('m1')])).resolves.toEqual(['m1']);
  });
});
