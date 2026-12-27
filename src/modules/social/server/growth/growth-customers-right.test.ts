import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { rights, customers } = vi.hoisted(() => ({ rights: new Set<string>(), customers: vi.fn() }));
vi.mock('@/shared/server/access', () => ({
  getAccess: async () => ({ user: { id: 'user-a', name: 'Member' }, role: 'MEMBER', can: (right: string) => rights.has(right) }),
}));
vi.mock('@/shared/server/client-scope', () => ({ resolveSelectedClientId: async () => 'client-a', scopeFromAccess: () => ({}) }));
vi.mock('./growth-scope', () => ({ growthClientFromScope: async () => ({ organizationId: 'org-a', customerId: 'client-a' }) }));
vi.mock('@/modules/social/server/growth/shopify.service', () => ({ shopifyService: { customers } }));

import { GET } from '@/app/api/social/growth/shopify/customers/route';

describe('who sees the names of a store\'s customers', () => {
  beforeEach(() => {
    rights.clear();
    customers.mockReset().mockResolvedValue(null);
  });

  it.each([
    ['view', false],
    ['approve', false],
    ['leads', true],
  ])('a member with the %s right: %s', async (right, names) => {
    rights.add(right);
    const response = await GET();
    expect(customers).toHaveBeenCalledWith('org-a', 'client-a', names);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
