import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const freeLostAfterMove = vi.hoisted(() => vi.fn());
vi.mock('../assign/assign-release', () => ({ freeLostAfterMove }));

import { moveChannelRows } from './channel-mapping';

describe('moving a channel to another client', () => {
  it('drops the yes of the previous client before the posts move', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = { socialPost: { updateMany } };
    const channel = {
      id: 'li',
      providerIdentifier: 'linkedin',
      internalId: 'x',
      additionalSettings: null,
    };
    const counts = await moveChannelRows(tx as never, 'org-a', channel, 'client-a', 'client-b');
    expect(counts.posts).toBe(2);
    expect(freeLostAfterMove).toHaveBeenCalledWith(tx, 'org-a', 'client-b');
    expect(updateMany.mock.calls.map(([call]) => call)).toEqual([
      {
        where: {
          organizationId: 'org-a',
          integrationId: 'li',
          customerId: 'client-a',
          state: { in: ['QUEUE', 'ERROR'] },
          approvalStep: 'APPROVED',
        },
        data: { approvalStep: null },
      },
      {
        where: { organizationId: 'org-a', integrationId: 'li', customerId: 'client-a' },
        data: { customerId: 'client-b' },
      },
    ]);
  });
});
