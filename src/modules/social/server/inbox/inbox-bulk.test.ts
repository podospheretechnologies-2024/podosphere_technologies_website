import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/server/access', () => ({ getAccess: vi.fn() }));

const db = vi.hoisted(() => ({
  socialInboxThread: { count: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
  socialInboxThreadLabel: { createMany: vi.fn() },
  user: { findFirst: vi.fn() },
}));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import type { InboxBulkInput } from '../../types/inbox-tools';
import { inboxBulkSchema, updateInboxThreads } from './inbox-bulk.service';

const scope = { organizationId: 'org-1', customerIds: ['client-1'] };
const uuid = (n: number) => `3f2a9c1e-0b7d-4a55-9e1f-${String(n).padStart(12, '0')}`;
const run = (input: Omit<InboxBulkInput, 'ids'>, ids = ['a', 'b']) =>
  updateInboxThreads(scope, { ids, ...input });
const labels = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ label: `label ${index}` }));

beforeEach(() => {
  vi.resetAllMocks();
  db.socialInboxThread.count.mockResolvedValue(2);
  db.socialInboxThread.findMany.mockResolvedValue([{ customerId: 'client-1' }]);
});

describe('bulk actions', () => {
  it('only touch chats inside the scope and report the rest as skipped', async () => {
    db.socialInboxThread.count.mockResolvedValue(1);
    expect(await run({ action: 'read' }, ['a', 'other-client', 'a'])).toEqual({
      updated: 1,
      skipped: 1,
    });
    const where = {
      AND: [
        { organizationId: 'org-1', customerId: { in: ['client-1'] } },
        { id: { in: ['a', 'other-client'] } },
      ],
    };
    expect(db.socialInboxThread.count).toHaveBeenCalledWith({ where });
    expect(db.socialInboxThread.updateMany).toHaveBeenCalledWith({
      where,
      data: { unread: false },
    });
  });

  it.each([
    ['close', { status: 'closed', unread: false, autoPausedAt: null }],
    ['open', { status: 'open' }],
    ['unread', { unread: true }],
  ] as const)('%s changes only what it says', async (action, data) => {
    await run({ action });
    expect(db.socialInboxThread.updateMany.mock.calls[0][0].data).toEqual(data);
  });

  it('assign to a member of the organization, or to nobody', async () => {
    db.user.findFirst.mockResolvedValue({ role: 'ADMIN', clientMemberships: [] });
    await run({ action: 'assign', assigneeId: 'user-1' });
    await run({ action: 'assign', assigneeId: null });
    expect(db.user.findFirst).toHaveBeenCalledTimes(1);
    expect(db.user.findFirst.mock.calls[0][0].where).toMatchObject({ organizationId: 'org-1' });
    expect(db.socialInboxThread.updateMany.mock.calls.map(([args]) => args.data)).toEqual([
      { assigneeId: 'user-1', assignedAt: expect.any(Date), takenByMember: false },
      { assigneeId: null, assignedAt: null, takenByMember: false },
    ]);
  });

  it('take no comment that a colleague has, for someone who sees only their own', async () => {
    db.user.findFirst.mockResolvedValue({ role: 'ADMIN', clientMemberships: [] });
    const restricted = [{ customerId: 'client-1', seeUnassigned: false }];
    const limited = { ...scope, viewer: { userId: 'me', restricted } };
    await updateInboxThreads(limited, { ids: ['a'], action: 'assign', assigneeId: 'me' });
    const [{ where, data }] = db.socialInboxThread.updateMany.mock.calls[0];
    expect(where.AND).toContainEqual({
      OR: [{ customerId: { notIn: ['client-1'] } }, { assigneeId: 'me' }, { assigneeId: null }],
    });
    expect(data.takenByMember).toBe(true);
  });

  it('refuse an assignee from somewhere else', async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(run({ action: 'assign', assigneeId: 'stranger' })).rejects.toThrow('not a member');
    expect(db.socialInboxThread.updateMany).not.toHaveBeenCalled();
  });

  it('refuse someone who may not open the inbox of every client in the pick', async () => {
    const member = (...clients: string[]) => ({
      name: 'Riya',
      role: 'MEMBER',
      clientMemberships: clients.map((customerId) => ({ customerId, permissions: ['inbox'] })),
    });
    db.socialInboxThread.findMany.mockResolvedValue([
      { customerId: 'client-1' },
      { customerId: 'client-2' },
    ]);
    db.user.findFirst.mockResolvedValue(member('client-1'));
    await expect(run({ action: 'assign', assigneeId: 'user-1' })).rejects.toThrow(
      'Riya may not open this client’s inbox'
    );
    expect(db.socialInboxThread.updateMany).not.toHaveBeenCalled();
    db.user.findFirst.mockResolvedValue(member('client-1', 'client-2'));
    await run({ action: 'assign', assigneeId: 'user-1' });
    expect(db.socialInboxThread.updateMany).toHaveBeenCalledOnce();
  });

  it('add a label where there is room and it is not there yet', async () => {
    db.socialInboxThread.findMany.mockResolvedValue([
      { id: 'empty', labels: [] },
      { id: 'has-it', labels: [{ label: 'vip' }, ...labels(9)] },
      { id: 'full', labels: labels(10) },
    ]);
    const result = await run({ action: 'label', label: 'VIP' }, ['empty', 'has-it', 'full', 'x']);
    expect(result).toEqual({ updated: 2, skipped: 2 });
    expect(db.socialInboxThreadLabel.createMany).toHaveBeenCalledWith({
      data: [{ threadId: 'empty', label: 'VIP' }],
      skipDuplicates: true,
    });
  });
});

describe('inboxBulkSchema', () => {
  const ids = (count: number) => Array.from({ length: count }, (_, index) => uuid(index));
  const accepts = (input: object) => inboxBulkSchema.safeParse({ ids: ids(1), ...input }).success;

  it('takes 1 to 100 chats', () => {
    expect(accepts({ action: 'close', ids: ids(100) })).toBe(true);
    expect(accepts({ action: 'close', ids: ids(101) })).toBe(false);
    expect(accepts({ action: 'close', ids: [] })).toBe(false);
  });

  it('needs what the action needs', () => {
    expect(accepts({ action: 'delete' })).toBe(false);
    expect(accepts({ action: 'assign' })).toBe(false);
    expect(accepts({ action: 'assign', assigneeId: null })).toBe(true);
    expect(accepts({ action: 'label', label: '  ' })).toBe(false);
  });

  it('cuts a long label', () => {
    const { label } = inboxBulkSchema.parse({
      ids: ids(1),
      action: 'label',
      label: ` ${'x'.repeat(60)}`,
    });
    expect(label).toBe('x'.repeat(40));
  });
});
