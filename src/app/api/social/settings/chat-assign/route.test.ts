import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers({ 'x-podo-client': 'client-a' }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialClientMember: {
      findMany: async () => [{ customerId: 'client-a', permissions: ['inbox', 'leads'] }],
    },
  },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
const service = vi.hoisted(() => ({
  overview: vi.fn(),
  saveSettings: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  removeRule: vi.fn(),
  orderRules: vi.fn(),
}));
const shareOut = vi.hoisted(() => vi.fn());
vi.mock('@/modules/social/server/assign/assign-settings.service', () => ({
  chatAssignSettingsService: service,
}));
vi.mock('@/modules/social/server/assign/assign-share-out', () => ({ shareOut }));

import { getCurrentUser } from '@/modules/auth/server/session';
import { GET, PUT } from './route';
import { DELETE as removeRule, PUT as editRule } from './rules/[id]/route';
import { PUT as order } from './rules/order/route';
import { POST as addRule } from './rules/route';
import { POST as share } from './share-out/route';

const request = () =>
  new NextRequest('https://social.example.com/x', { method: 'PUT', body: '{}' });
const rule = { params: Promise.resolve({ id: 'rule-1' }) };

beforeEach(() => vi.clearAllMocks());

it('a member, also one with the inbox right, may do none of it', async () => {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role: 'MEMBER',
    isPlatformAdmin: false,
    organization: { id: 'org-a' },
  } as never);
  const answers = await Promise.all([
    GET(),
    PUT(request()),
    addRule(request()),
    editRule(request(), rule),
    removeRule(request(), rule),
    order(request()),
    share(),
  ]);
  expect(answers.map(({ status }) => status)).toEqual(Array(7).fill(403));
  for (const call of [...Object.values(service), shareOut]) expect(call).not.toHaveBeenCalled();
});
