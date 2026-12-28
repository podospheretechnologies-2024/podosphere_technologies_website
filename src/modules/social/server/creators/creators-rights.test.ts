import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { state, service, removal, draft } = vi.hoisted(() => ({
  state: { rights: new Set<string>(), selected: 'client-a' as string | null, role: 'MEMBER' },
  service: {
    ...{ panel: vi.fn(), search: vi.fn(), create: vi.fn(), updateCreator: vi.fn() },
    ...{ updateCollab: vi.fn(), addDeliverable: vi.fn(), updateDeliverable: vi.fn() },
    ...{ removeDeliverable: vi.fn(), addCode: vi.fn(), removeCode: vi.fn(), setLink: vi.fn() },
  },
  removal: { removeCollab: vi.fn(), removeCreator: vi.fn(), exportCreator: vi.fn() },
  draft: { draftFromDeliverable: vi.fn() },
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
    can: (right: string, clientId: string) =>
      state.role !== 'MEMBER' ||
      (clientId === 'client-a' &&
        (state.rights.has(right) || (right === 'view' && state.rights.size > 0))),
  }),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: {
    socialCustomer: {
      findFirst: async ({ where }: { where: { id: string } }) => ({ id: where.id, name: 'Asha' }),
    },
  },
}));
vi.mock('./creators.service', () => ({ creatorsService: service }));
vi.mock('./creator-removal.service', () => ({ creatorRemovalService: removal }));
vi.mock('./creator-draft.service', () => draft);

import {
  DELETE as removeCreator,
  PATCH as updateCreator,
} from '@/app/api/social/growth/creators/[id]/route';
import { GET as exportCreator } from '@/app/api/social/growth/creators/[id]/export/route';
import { DELETE as removeCode } from '@/app/api/social/growth/creators/codes/[id]/route';
import { POST as addCode } from '@/app/api/social/growth/creators/collabs/[id]/codes/route';
import { POST as addDeliverable } from '@/app/api/social/growth/creators/collabs/[id]/deliverables/route';
import { PUT as setLink } from '@/app/api/social/growth/creators/collabs/[id]/link/route';
import {
  DELETE as removeCollab,
  PATCH as updateCollab,
} from '@/app/api/social/growth/creators/collabs/[id]/route';
import { POST as makeDraft } from '@/app/api/social/growth/creators/deliverables/[id]/draft/route';
import {
  DELETE as removeDeliverable,
  PATCH as updateDeliverable,
} from '@/app/api/social/growth/creators/deliverables/[id]/route';
import { GET as panel, POST as create } from '@/app/api/social/growth/creators/route';
import { GET as search } from '@/app/api/social/growth/creators/search/route';

const request = (body?: unknown, query = '') =>
  new Request(`https://app.test/api${query}`, {
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  }) as never;
const ctx = { params: Promise.resolve({ id: 'x1' }) } as never;
const seen = { updatedAt: '2026-12-01T00:00:00.000Z' };
const collab = { title: 'Reel', dealType: 'paid' };
const calls: Record<string, [() => Promise<Response>, ReturnType<typeof vi.fn>]> = {
  panel: [() => panel(), service.panel],
  search: [() => search(request(undefined, '?q=priya')), service.search],
  create: [() => create(request({ creatorId: 'p', collab })), service.create],
  updateCreator: [() => updateCreator(request({ ...seen, name: 'P' }), ctx), service.updateCreator],
  updateCollab: [
    () => updateCollab(request({ ...seen, stage: 'agreed' }), ctx),
    service.updateCollab,
  ],
  addDeliverable: [() => addDeliverable(request({ kind: 'reel' }), ctx), service.addDeliverable],
  updateDeliverable: [
    () => updateDeliverable(request({ ...seen, status: 'posted' }), ctx),
    service.updateDeliverable,
  ],
  addCode: [() => addCode(request({ code: ' priya10 ' }), ctx), service.addCode],
  removeCode: [() => removeCode(request(), ctx), service.removeCode],
  setLink: [() => setLink(request({}), ctx), service.setLink],
  makeDraft: [() => makeDraft(request(), ctx), draft.draftFromDeliverable],
  removeDeliverable: [() => removeDeliverable(request(), ctx), service.removeDeliverable],
  removeCollab: [() => removeCollab(request(), ctx), removal.removeCollab],
  removeCreator: [() => removeCreator(request(), ctx), removal.removeCreator],
  exportCreator: [() => exportCreator(request(), ctx), removal.exportCreator],
};
const deletes = ['removeDeliverable', 'removeCollab', 'removeCreator'];
const edits = Object.keys(calls).filter(
  (name) => ![...deletes, 'panel', 'exportCreator'].includes(name)
);

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { rights: new Set(), selected: 'client-a', role: 'MEMBER' });
  for (const [, fn] of Object.values(calls)) fn.mockResolvedValue({ creator: { name: 'Priya' } });
});

describe('who may do what on the Creators tab', () => {
  it.each([
    ['nothing', [], []],
    ['view', ['view'], ['panel']],
    ['draft', ['draft'], ['panel', ...edits]],
    // The file holds contact details.
    ['approve', ['approve'], ['panel', ...deletes]],
    ['draft and approve', ['draft', 'approve'], Object.keys(calls)],
  ])('a member with %s', async (_name, rights, allowed) => {
    rights.forEach((right) => state.rights.add(right));
    for (const [name, [call, fn]] of Object.entries(calls)) {
      const { ok } = await call();
      expect([name, ok]).toEqual([name, allowed.includes(name)]);
      expect(fn).toHaveBeenCalledTimes(ok ? 1 : 0);
    }
  });

  it('refuses another client, and asks an owner to pick one', async () => {
    ['draft', 'approve'].forEach((right) => state.rights.add(right));
    state.selected = 'client-b';
    for (const [call] of Object.values(calls)) expect((await call()).status).toBe(404);
    Object.assign(state, { role: 'OWNER', selected: null });
    for (const [call] of Object.values(calls)) expect((await call()).status).toBe(400);
  });

  it('tells the services what the person may see', async () => {
    state.rights.add('view');
    expect(await (await calls.panel![0]()).json()).toMatchObject({
      ...{ canEdit: false, canApprove: false, isAdmin: false },
    });
    const here = expect.objectContaining({ organizationId: 'org-a', customerId: 'client-a' });
    const viewer = expect.objectContaining({ canDraft: false, canReview: false, isAdmin: false });
    expect(service.panel).toHaveBeenCalledWith(here, viewer);
    const { canSeeClient } = service.panel.mock.calls[0]![1];
    expect(['client-a', 'client-b'].map(canSeeClient)).toEqual([true, false]);
    ['draft', 'approve'].forEach((right) => state.rights.add(right));
    await removeCreator(request(undefined, '?everywhere=1&files=1'), ctx);
    expect(removal.removeCreator).toHaveBeenCalledWith(
      ...[here, 'x1', { everywhere: true, files: true }, false]
    );
    await calls.addCode![0]();
    expect(service.addCode).toHaveBeenCalledWith(here, 'x1', { code: 'PRIYA10' });
  });

  it('hands the export over as a file nobody keeps on the way', async () => {
    state.role = 'ADMIN';
    const { headers } = await calls.exportCreator![0]();
    expect(headers.get('content-disposition')).toBe('attachment; filename="creator-priya.json"');
    expect(headers.get('cache-control')).toContain('no-store');
  });
});
