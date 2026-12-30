import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  canViewAds,
  clientRights,
  concreteCustomerIds,
  customerIdAllowed,
  customerIdFilter,
  requiredCustomerIdFilter,
  requirePortalLoginRight,
  scopeWhereRequired,
  singleAssignedCustomerId,
  organizationScope,
  pinSelectedClientId,
  resolveSelectedClientId,
  scopeFromAccess,
  scopeWhere,
  socialCustomerIdWhere,
  UNASSIGNED_CLIENT_SCOPE,
} from './client-scope';
import { requireClient, type AccessContext } from './access';

vi.mock('server-only', () => ({}));
vi.mock('./access', () => ({ getAccess: vi.fn(), requireClient: vi.fn() }));

const cookieGet = vi.fn();
const headerGet = vi.fn();

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: cookieGet })),
  headers: vi.fn(async () => ({ get: headerGet })),
}));

function ctx(clientIds: 'all' | string[], perms: Record<string, string[]> = {}): AccessContext {
  const held = (id: string) => perms[id] ?? ['view'];
  return {
    organization: { id: 'org-1' },
    role: clientIds === 'all' ? 'OWNER' : 'MEMBER',
    clientIds,
    can: (p: string, id: string | null) =>
      clientIds === 'all' ||
      (!!id && (held(id).includes(p) || (p === 'view' && held(id).length > 0))),
  } as unknown as AccessContext;
}

describe('client scope', () => {
  it('organizationScope is all clients unless a customerId is set', () => {
    expect(organizationScope('org-1')).toEqual({ organizationId: 'org-1', customerIds: 'all' });
    expect(organizationScope('org-1', 'client-a')).toEqual({
      organizationId: 'org-1',
      customerIds: ['client-a'],
    });
  });

  it('OWNER/ADMIN without a pick sees every client of the organization', () => {
    const scope = scopeFromAccess(ctx('all'));
    expect(scope).toEqual({ organizationId: 'org-1', customerIds: 'all' });
    expect(scopeWhere(scope)).toEqual({ organizationId: 'org-1' });
  });

  it('OWNER/ADMIN who picks a client is narrowed to that client', () => {
    const scope = scopeFromAccess(ctx('all'), 'client-a');
    expect(scopeWhere(scope)).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
  });

  it('MEMBER is limited to their own clients (never null/agency rows)', () => {
    const scope = scopeFromAccess(ctx(['client-a']));
    expect(scopeWhere(scope)).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
  });

  it('MEMBER with no clients matches nothing', () => {
    expect(scopeWhere(scopeFromAccess(ctx([])))).toEqual({
      organizationId: 'org-1',
      customerId: { in: [] },
    });
  });

  it('MEMBER of client A cannot pick client B (404)', () => {
    expect(() => scopeFromAccess(ctx(['client-a']), 'client-b')).toThrow('Not found');
  });

  it('MEMBER only gets clients where they hold the permission', () => {
    const c = ctx(['client-a', 'client-b'], { 'client-a': ['inbox'], 'client-b': ['draft'] });
    expect(scopeFromAccess(c, null, 'inbox').customerIds).toEqual(['client-a']);
    expect(() => scopeFromAccess(c, 'client-b', 'inbox')).toThrow('Ask a workspace admin');
    // A client they do not see at all stays "Not found".
    expect(() => scopeFromAccess(c, 'client-c', 'inbox')).toThrow('Not found');
  });

  it('MEMBER who holds the permission on no client is refused', () => {
    const viewer = ctx(['client-a']);
    for (const permission of ['draft', 'publish', 'inbox', 'leads', 'reports'] as const) {
      expect(() => scopeFromAccess(viewer, null, permission)).toThrow('do not have permission');
      expect(() => scopeFromAccess(ctx([]), null, permission)).toThrow('do not have permission');
    }
    expect(scopeFromAccess(viewer, null, 'view').customerIds).toEqual(['client-a']);
  });

  it('MEMBER can pick one of their own clients', () => {
    const scope = scopeFromAccess(ctx(['client-a', 'client-b']), 'client-b');
    expect(scope.customerIds).toEqual(['client-b']);
  });

  it('MEMBER with several clients and no pick is pinned to the first assigned client', () => {
    expect(scopeFromAccess(ctx(['client-a', 'client-b'])).customerIds).toEqual(['client-a']);
  });

  it('OWNER/ADMIN can pick Unassigned (customerId null)', () => {
    const scope = scopeFromAccess(ctx('all'), UNASSIGNED_CLIENT_SCOPE);
    expect(scope.customerIds).toBe('unassigned');
    expect(scopeWhere(scope)).toEqual({ organizationId: 'org-1', customerId: null });
    expect(socialCustomerIdWhere(scope)).toEqual({ id: { in: [] } });
    expect(customerIdAllowed(scope, null)).toBe(true);
    expect(customerIdAllowed(scope, 'client-a')).toBe(false);
  });

  it('MEMBER cannot pick Unassigned (404)', () => {
    expect(() => scopeFromAccess(ctx(['client-a']), UNASSIGNED_CLIENT_SCOPE)).toThrow('Not found');
  });
});

describe('own chats and leads only', () => {
  const limited = (clientIds: string[], ownOnly: [string, { seeUnassigned: boolean }][]) => ({
    ...ctx(clientIds),
    user: { id: 'me' } as AccessContext['user'],
    ownOnly: new Map(ownOnly),
  });

  it('a member carries the limit of the client on screen in every scope', () => {
    const access = limited(['client-a', 'client-b'], [['client-a', { seeUnassigned: true }]]);
    expect(scopeFromAccess(access, 'client-a').viewer).toEqual({
      userId: 'me',
      restricted: [{ customerId: 'client-a', seeUnassigned: true }],
    });
    expect(scopeFromAccess(access, null).viewer?.userId).toBe('me');
    expect(scopeFromAccess(access, 'client-b')).not.toHaveProperty('viewer');
    expect(clientRights(access, 'client-a').ownOnly).toEqual({
      userId: 'me',
      seeUnassigned: true,
    });
    expect(clientRights(access, 'client-b')).not.toHaveProperty('ownOnly');
  });

  it('owners, admins and clients without the switch have no limit', () => {
    expect(scopeFromAccess(ctx('all'), 'client-a')).not.toHaveProperty('viewer');
    expect(scopeFromAccess(limited(['client-a'], []))).not.toHaveProperty('viewer');
    expect(organizationScope('org-1', 'client-a')).not.toHaveProperty('viewer');
  });

  it('the client portal shows all, so someone with the limit gets no login to it', async () => {
    const access = limited(['client-a'], [['client-a', { seeUnassigned: false }]]);
    vi.mocked(requireClient).mockResolvedValue(access);
    await expect(requirePortalLoginRight('client-a')).rejects.toMatchObject({ status: 403 });
    vi.mocked(requireClient).mockResolvedValue(limited(['client-a'], []));
    await expect(requirePortalLoginRight('client-a')).resolves.toBeDefined();
  });
});

describe('resolveSelectedClientId', () => {
  beforeEach(() => {
    cookieGet.mockReset();
    headerGet.mockReset();
  });

  it('prefers ?client= via x-podo-client over the cookie', async () => {
    headerGet.mockReturnValue('client-from-query');
    cookieGet.mockReturnValue({ value: 'client-from-cookie' });
    await expect(resolveSelectedClientId()).resolves.toBe('client-from-query');
  });

  it('reads podo_client when no query header is set', async () => {
    headerGet.mockReturnValue(null);
    cookieGet.mockReturnValue({ value: 'client-from-cookie' });
    await expect(resolveSelectedClientId()).resolves.toBe('client-from-cookie');
  });

  it('treats empty query as All clients', async () => {
    headerGet.mockReturnValue('');
    cookieGet.mockReturnValue({ value: 'client-from-cookie' });
    await expect(resolveSelectedClientId()).resolves.toBeNull();
  });
});

describe('pinSelectedClientId', () => {
  const clients = [{ id: 'client-a' }, { id: 'client-b' }];

  it('keeps a valid cookie pick', () => {
    expect(pinSelectedClientId('ADMIN', clients, 'client-b')).toBe('client-b');
    expect(pinSelectedClientId('MEMBER', [{ id: 'client-a' }], 'client-a')).toBe('client-a');
  });

  it('drops a cookie the user cannot see', () => {
    expect(pinSelectedClientId('MEMBER', [{ id: 'client-a' }], 'client-b')).toBe('client-a');
    expect(pinSelectedClientId('ADMIN', clients, 'client-z')).toBeNull();
  });

  it('pins a MEMBER with one client so they never land on All clients', () => {
    expect(pinSelectedClientId('MEMBER', [{ id: 'client-a' }], null)).toBe('client-a');
  });

  it('pins a MEMBER with several clients to the first assigned client', () => {
    expect(pinSelectedClientId('MEMBER', clients, null)).toBe('client-a');
  });

  it('does not invent a pick for ADMIN or OWNER', () => {
    expect(pinSelectedClientId('ADMIN', clients, null)).toBeNull();
    expect(pinSelectedClientId('OWNER', [{ id: 'client-a' }], null)).toBeNull();
  });

  it('keeps Unassigned for OWNER/ADMIN and drops it for MEMBER', () => {
    expect(pinSelectedClientId('ADMIN', clients, UNASSIGNED_CLIENT_SCOPE)).toBe(
      UNASSIGNED_CLIENT_SCOPE
    );
    expect(pinSelectedClientId('OWNER', clients, UNASSIGNED_CLIENT_SCOPE)).toBe(
      UNASSIGNED_CLIENT_SCOPE
    );
    expect(pinSelectedClientId('MEMBER', clients, UNASSIGNED_CLIENT_SCOPE)).toBe('client-a');
  });
});

describe('rights on a client', () => {
  it('a list of permissions matches a client where the member holds any one of them', () => {
    const access = ctx(['client-a', 'client-b'], { 'client-a': ['view'], 'client-b': ['publish'] });
    expect(scopeFromAccess(access, 'client-b', ['draft', 'publish']).customerIds).toEqual([
      'client-b',
    ]);
    expect(() => scopeFromAccess(access, 'client-a', ['draft', 'publish'])).toThrow(
      'do not have permission'
    );
  });

  it('clientRights tells the screens what the member holds, per client', () => {
    const access = ctx(['client-a'], { 'client-a': ['draft', 'ads_view'] });
    expect(clientRights(access, 'client-a')).toEqual({
      draft: true,
      publish: false,
      approve: false,
      adsView: true,
    });
    expect(Object.values(clientRights(ctx('all'), 'client-a'))).toEqual([true, true, true, true]);
  });
});

describe('who sees ad numbers', () => {
  const scope = (customerIds: 'all' | string[]) => ({ organizationId: 'org-1', customerIds });

  it('owners and admins always, members with "View ads" on every client of the scope', () => {
    expect(canViewAds(ctx('all'), scope('all'))).toBe(true);
    const member = ctx(['client-a', 'client-b'], { 'client-a': ['view', 'ads_view'] });
    expect(canViewAds(member, scope(['client-a']))).toBe(true);
    expect(canViewAds(member, scope(['client-b']))).toBe(false);
    expect(canViewAds(member, scope(['client-a', 'client-b']))).toBe(false);
    expect(canViewAds(member, scope([]))).toBe(false);
  });
});

describe('unassigned scope filters (R2, R7)', () => {
  const unassigned = { organizationId: 'org-1', customerIds: 'unassigned' as const };
  const memberA = { organizationId: 'org-1', customerIds: ['client-a'] };

  it('nullable columns: unassigned is customerId = null, a client list is { in }', () => {
    expect(customerIdFilter('all')).toBeUndefined();
    expect(customerIdFilter('unassigned')).toBeNull();
    expect(customerIdFilter(['client-a'])).toEqual({ in: ['client-a'] });
  });

  it('required columns: unassigned matches no row', () => {
    expect(requiredCustomerIdFilter('unassigned')).toEqual({ in: [] });
    expect(scopeWhereRequired(unassigned)).toEqual({
      organizationId: 'org-1',
      customerId: { in: [] },
    });
    expect(scopeWhereRequired(memberA)).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
  });

  it('a client scope never includes null (unassigned) rows', () => {
    expect(scopeWhere(memberA)).toEqual({
      organizationId: 'org-1',
      customerId: { in: ['client-a'] },
    });
    expect(customerIdAllowed(memberA, null)).toBe(false);
  });

  it('single client helper ignores all / unassigned', () => {
    expect(singleAssignedCustomerId(unassigned)).toBeNull();
    expect(singleAssignedCustomerId({ organizationId: 'org-1', customerIds: 'all' })).toBeNull();
    expect(singleAssignedCustomerId(memberA)).toBe('client-a');
    expect(concreteCustomerIds('unassigned')).toEqual([]);
  });
});
