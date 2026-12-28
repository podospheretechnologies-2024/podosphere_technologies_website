import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./ai-media.service', () => ({
  aiMediaClient: (scope: { customerIds: string[] }) => ({ scope, customerId: scope.customerIds[0] }),
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: { socialCustomer: { count: vi.fn() } } }));
vi.mock('@/shared/server/client-scope', () => ({
  resolveSelectedClientId: vi.fn(),
  scopeFromAccess: (_: unknown, id: string) => ({ organizationId: 'org', customerIds: [id] }),
}));
vi.mock('@/shared/server/access', () => ({
  getAccess: () => Promise.resolve({ role: 'ADMIN', organization: { id: 'org' } }),
}));

import type { NextRequest } from 'next/server';
import { prisma } from '@/shared/lib/prisma';
import { aiMediaRequest } from './ai-media-request';

it('refuses a client of another workspace, for an admin too', async () => {
  const request = {
    nextUrl: new URL('https://app.test/api?client=theirs'),
  } as unknown as NextRequest;
  vi.mocked(prisma.socialCustomer.count).mockResolvedValue(0);
  await expect(aiMediaRequest(request)).rejects.toThrow('Not found');
  expect(vi.mocked(prisma.socialCustomer.count).mock.calls[0][0]?.where).toEqual({
    id: 'theirs',
    organizationId: 'org',
    deletedAt: null,
  });
  vi.mocked(prisma.socialCustomer.count).mockResolvedValue(1);
  expect((await aiMediaRequest(request)).client.customerId).toBe('theirs');
});
