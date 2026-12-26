import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialOpsPortalLink: { findUnique: vi.fn() },
    socialCustomer: { findFirst: vi.fn() },
  },
}));

import { prisma } from '@/shared/lib/prisma';
import { portalLinkService } from './portal-link.service';

const db = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;

describe('isClientUnlinked', () => {
  it.each([
    ['a portal is connected and the client is not linked', 'active', null, true],
    ['the client is linked', 'active', '7', false],
    ['the portal link is disabled', 'disabled', null, false],
  ])('%s', async (_name, status, opsPortalClientId, expected) => {
    db.socialOpsPortalLink.findUnique.mockResolvedValueOnce({ status });
    db.socialCustomer.findFirst.mockResolvedValue({ opsPortalClientId });
    await expect(portalLinkService.isClientUnlinked('org-a', 'client-a')).resolves.toBe(expected);
  });

  it('is false when no portal is connected', async () => {
    db.socialOpsPortalLink.findUnique.mockResolvedValueOnce(null);
    await expect(portalLinkService.isClientUnlinked('org-a', 'client-a')).resolves.toBe(false);
  });
});
