import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { state, service } = vi.hoisted(() => ({
  state: { rights: new Set<string>(), selected: 'client-a' as string | null, role: 'MEMBER' },
  service: {
    panel: vi.fn(),
    refresh: vi.fn(),
    addCode: vi.fn(),
    removeCode: vi.fn(),
    createLink: vi.fn(),
    setLinkTracking: vi.fn(),
  },
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => (state.selected ? { value: state.selected } : undefined) }),
}));
vi.mock('@/shared/server/access', () => ({
  getAccess: async () => ({
    user: { id: 'u1', name: 'Riya' },
    organization: { id: 'org-a' },
    role: state.role,
    clientIds: state.role === 'MEMBER' ? ['client-a'] : 'all',
    can: (right: string) =>
      state.role !== 'MEMBER' ||
      state.rights.has(right) ||
      (right === 'view' && state.rights.size > 0),
  }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: {
      findFirst: async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Asha' }),
    },
  },
}));
vi.mock('@/modules/social/server/post-sales/post-sales.service', () => ({
  postSalesService: service,
}));

import { GET } from '@/app/api/social/growth/post-sales/route';
import { POST as addCode } from '@/app/api/social/growth/post-sales/codes/route';
import { DELETE as removeCode } from '@/app/api/social/growth/post-sales/codes/[id]/route';
import { POST as createLink } from '@/app/api/social/growth/post-sales/links/route';
import { POST as refresh } from '@/app/api/social/growth/post-sales/refresh/route';
import { PUT as setSwitch } from '@/app/api/social/growth/post-sales/settings/route';

const request = (body?: unknown, query = '') =>
  new Request(`https://app.test/api${query}`, {
    method: body ? 'POST' : 'GET',
    ...(body ? { body: JSON.stringify(body) } : {}),
  }) as never;
const calls: Record<string, () => Promise<Response>> = {
  panel: () => GET(request()),
  refresh: () => refresh(),
  addCode: () => addCode(request({ postGroup: 'g', code: ' reel10 ' })),
  removeCode: () => removeCode(request(), { params: Promise.resolve({ id: 'c1' }) } as never),
  createLink: () => createLink(request({ postGroup: 'g', kind: 'bio' })),
  setLinkTracking: () => setSwitch(request({ postLinkTracking: true })),
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { rights: new Set(), selected: 'client-a', role: 'MEMBER' });
  for (const fn of Object.values(service)) fn.mockResolvedValue({});
});

describe('who may do what with sales per post', () => {
  it.each([
    ['nothing', []],
    ['view', ['panel']],
    ['draft', ['panel', 'refresh', 'addCode', 'removeCode', 'createLink']],
    ['approve', ['panel', 'setLinkTracking']],
  ])('a member with %s', async (right, allowed) => {
    if (right !== 'nothing') state.rights.add(right);
    for (const [name, call] of Object.entries(calls)) {
      const { ok } = await call();
      expect([name, ok]).toEqual([name, allowed.includes(name)]);
      expect(service[name as keyof typeof service]).toHaveBeenCalledTimes(ok ? 1 : 0);
    }
  });

  it('asks for one client', async () => {
    Object.assign(state, { role: 'OWNER', selected: null });
    for (const call of Object.values(calls)) {
      const response = await call();
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(/Pick a client/);
    }
  });

  it('checks the input and works on the selected client', async () => {
    state.role = 'OWNER';
    await calls.addCode!();
    expect(service.addCode).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-a', customerId: 'client-a' }),
      { postGroup: 'g', code: 'REEL10' }
    );
    for (const code of ['', 'a b', 'x'.repeat(65)]) {
      expect((await addCode(request({ postGroup: 'g', code }))).status).toBe(400);
    }
    const bad = { postGroup: 'g', kind: 'bio', targetUrl: 'javascript:alert(1)' };
    expect((await createLink(request(bad))).status).toBe(400);
    expect((await createLink(request({ postGroup: 'g', kind: 'post' }))).status).toBe(400);
    expect((await GET(request(undefined, '?days=365'))).status).toBe(400);
    expect((await GET(request(undefined, '?days=90'))).status).toBe(200);
    expect(service.panel).toHaveBeenCalledWith(expect.anything(), 90);
  });
});
