import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const db = vi.hoisted(() => ({ user: { findFirst: vi.fn(), findMany: vi.fn() } }));
vi.mock('@/shared/lib/prisma', () => ({ prisma: db }));

import { assignableMembers } from '../../lib/inbox-access';
import { assertInboxAssignee, listInboxMembers, mayGetChat } from './inbox-members';

const person = (name: string, role: string, access: Record<string, unknown> = {}) => ({
  id: name,
  name,
  email: `${name}@example.com`,
  role,
  clientMemberships: Object.entries(access).map(([customerId, permissions]) => ({
    customerId,
    permissions,
  })),
});
const team = [
  person('Admin', 'ADMIN'),
  person('Both', 'MEMBER', { a: ['inbox'], b: ['view', 'inbox'] }),
  person('Drafts', 'MEMBER', { a: ['draft'] }),
  person('Nobody', 'MEMBER'),
  person('Other', 'MEMBER', { b: ['inbox'] }),
];

beforeEach(() => {
  db.user.findMany.mockResolvedValue(team);
  db.user.findFirst.mockImplementation(
    async ({ where }) => team.find(({ id }) => id === where.id) ?? null
  );
});

describe('who can get a chat', () => {
  it.each<[(string | null)[], string[]]>([
    [['a'], ['Admin', 'Both']],
    [['b'], ['Admin', 'Both', 'Other']],
    [
      ['a', 'b'],
      ['Admin', 'Both'],
    ],
    [[null], ['Admin']],
  ])('clients %j: the list and the server agree on %j', async (clients, names) => {
    const members = await listInboxMembers({ organizationId: 'org', customerIds: 'all' });
    expect(assignableMembers(members, clients).map(({ name }) => name)).toEqual(names);
    const accepted = await Promise.all(
      team.map(({ id }) =>
        assertInboxAssignee('org', id, clients).then(
          () => [id],
          () => []
        )
      )
    );
    expect(accepted.flat()).toEqual(names);
  });

  it('says why a person is refused', async () => {
    await expect(assertInboxAssignee('org', 'Drafts', ['a'])).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Drafts may not open this client’s inbox'),
    });
    await expect(assertInboxAssignee('org', 'stranger', ['a'])).rejects.toThrow('not a member');
    expect(await mayGetChat('org', 'stranger', 'a')).toBe(false);
  });

  it('does not tell about clients outside the scope', async () => {
    const members = await listInboxMembers({ organizationId: 'org', customerIds: ['a'] });
    expect(members.map((member) => member.inboxClients)).toEqual(['all', ['a'], [], [], []]);
  });
});
