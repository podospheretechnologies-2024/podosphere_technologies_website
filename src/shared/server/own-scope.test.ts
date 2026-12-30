import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./access', () => ({ getAccess: vi.fn() }));

import type { ClientScope } from './client-scope';
import {
  assertMayGive,
  assertSeesAll,
  isRestricted,
  mayOpenOwn,
  ownedWhere,
  ownWhere,
} from './own-scope';

const everyone: ClientScope = { organizationId: 'org', customerIds: ['a'] };
const limited = (seeUnassigned = false, customerIds = ['a']): ClientScope => ({
  organizationId: 'org',
  customerIds,
  viewer: { userId: 'me', restricted: [{ customerId: 'a', seeUnassigned }] },
});
const inScope = { organizationId: 'org', customerId: { in: ['a'] } };

describe('what a person may see of chats and leads', () => {
  it('is everything in the scope without the switch, as before', () => {
    for (const kind of ['thread', 'whatsapp', 'lead'] as const) {
      expect(ownWhere(everyone, kind)).toEqual({});
      expect(ownedWhere(everyone, kind, { id: 'x' })).toEqual({ AND: [inScope, { id: 'x' }] });
    }
    expect(mayOpenOwn(everyone, { customerId: 'a', assigneeId: 'other' })).toBe(true);
    expect(() => assertMayGive(everyone, ['a'], null)).not.toThrow();
    expect(() => assertSeesAll(everyone, 'x')).not.toThrow();
  });

  it('is only their own with the switch, and the rest of the filter can not widen it', () => {
    const own = { OR: [{ customerId: { notIn: ['a'] } }, { assigneeId: 'me' }] };
    expect(ownWhere(limited(), 'lead')).toEqual(own);
    expect(ownWhere(limited(), 'whatsapp')).toEqual(own);
    expect(ownedWhere(limited(), 'lead', { assigneeId: 'other', OR: [{}] })).toEqual({
      AND: [inScope, own, { assigneeId: 'other', OR: [{}] }],
    });
  });

  it('is also what nobody has, where that is switched on', () => {
    expect(ownWhere(limited(true), 'lead').OR).toContainEqual({
      customerId: { in: ['a'] },
      assigneeId: null,
    });
  });

  it('a public comment is for everyone, unless the person also wrote a direct message', () => {
    expect(ownWhere(limited(), 'thread').OR).toContainEqual({
      kind: 'comment',
      messages: { none: { OR: [{ kind: null }, expect.objectContaining({ kind: 'dm' })] } },
    });
    expect(JSON.stringify(ownWhere(limited(), 'whatsapp'))).not.toContain('comment');
  });

  it('the limit counts per client', () => {
    const both = limited(false, ['a', 'b']);
    expect(isRestricted(both, 'a')).toBe(true);
    expect(isRestricted(both, 'b')).toBe(false);
    expect(mayOpenOwn(both, { customerId: 'b', assigneeId: 'other' })).toBe(true);
    expect(mayOpenOwn(both, { customerId: 'a', assigneeId: 'other' })).toBe(false);
    expect(mayOpenOwn(both, { customerId: 'a', assigneeId: null })).toBe(false);
    expect(mayOpenOwn(limited(true), { customerId: 'a', assigneeId: null })).toBe(true);
    expect(mayOpenOwn(both, { customerId: 'a', assigneeId: 'me' })).toBe(true);
  });

  it('a chat can go to someone else, but not to nobody where it would be lost', () => {
    expect(() => assertMayGive(limited(), ['a'], 'other')).not.toThrow();
    expect(() => assertMayGive(limited(), ['a'], null)).toThrow('Pick who gets it');
    expect(() => assertMayGive(limited(true), ['a'], null)).not.toThrow();
    expect(() => assertSeesAll(limited(), 'a broadcast')).toThrow('for owners and admins');
  });
});
