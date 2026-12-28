import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    adAccount: {
      findFirst: vi.fn().mockResolvedValue({ externalId: 'act_1', accessTokenEncrypted: null }),
    },
  },
}));

import { adsService } from './ads.service';

it('an ad account without a login says who can fix it, with nothing technical', async () => {
  const error = await adsService
    .requireAccountToken({ organizationId: 'org-a', customerIds: ['client-a'] }, 'act_1')
    .catch((err: Error) => err);
  expect(error).toMatchObject({
    status: 503,
    message:
      'This ad account is not connected. Ask a workspace admin to press Reconnect on the Meta Ads page.',
  });
});
