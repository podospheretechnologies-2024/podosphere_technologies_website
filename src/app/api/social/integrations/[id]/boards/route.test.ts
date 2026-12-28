import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  selected: 'client-a' as string | undefined,
  memberships: [] as { customerId: string; permissions: string[] }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'podo_client' && session.selected ? { value: session.selected } : undefined,
  }),
  headers: async () => new Headers(),
}));
vi.mock('@/shared/lib/prisma', () => ({
  prisma: { socialClientMember: { findMany: async () => session.memberships } },
}));
vi.mock('@/modules/auth/server/session', () => ({ getCurrentUser: vi.fn() }));
vi.mock('@/modules/social/server/posts/post.repository', () => ({ postRepository: {} }));
vi.mock('@/modules/social/server/integrations/integration.repository', () => ({
  integrationRepository: { findById: vi.fn() },
}));
vi.mock('@/modules/social/server/integrations/integration.service', () => ({
  integrationService: { getAccessToken: vi.fn() },
}));

import { getCurrentUser } from '@/modules/auth/server/session';
import {
  RefreshTokenError,
  TransientProviderError,
} from '@/modules/social/server/integrations/core/provider.errors';
import { integrationRepository } from '@/modules/social/server/integrations/integration.repository';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { GET } from './route';

const channel = {
  id: 'channel-1',
  organizationId: 'org-a',
  customerId: 'client-a' as string | null,
  name: 'Lamps India',
  providerIdentifier: 'pinterest',
  refreshNeeded: false,
  additionalSettings: { boardId: '1' },
};

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  );

function signIn(role: 'OWNER' | 'ADMIN' | 'MEMBER', organizationId = 'org-a') {
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 'user-1',
    role,
    isPlatformAdmin: false,
    organization: { id: organizationId },
  } as never);
}

function member(...permissions: string[]) {
  signIn('MEMBER');
  session.memberships = [{ customerId: 'client-a', permissions }];
}

/** Like the database: only channels of the organization that asks. */
function stored(changes: Partial<typeof channel> = {}) {
  const row = { ...channel, ...changes };
  vi.mocked(integrationRepository.findById).mockImplementation(
    async (organizationId, id) =>
      (organizationId === row.organizationId && id === row.id ? row : null) as never
  );
}

async function boards() {
  const response = await GET(
    new NextRequest('https://social.example.com/api/social/integrations/channel-1/boards'),
    { params: Promise.resolve({ id: 'channel-1' }) }
  );
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(integrationService.getAccessToken).mockResolvedValue('token');
  session.selected = 'client-a';
  session.memberships = [];
  stored();
});
afterEach(() => vi.unstubAllGlobals());

describe('who may read the boards', () => {
  it.each(['draft', 'publish'])('a member with the "%s" right on the client', async (right) => {
    member(right);
    answer({ items: [{ id: '1', name: 'Lamps' }] });
    expect((await boards()).status).toBe(200);
  });

  it.each(['OWNER', 'ADMIN'] as const)('%s, also under "All clients"', async (role) => {
    signIn(role);
    session.selected = undefined;
    answer({ items: [] });
    expect((await boards()).status).toBe(200);
  });

  it.each(['view', 'approve', 'reports', 'ads_manage'])(
    'not a member with only the "%s" right',
    async (right) => {
      member(right);
      expect([403, 404]).toContain((await boards()).status);
    }
  );

  it('not somebody without a team login, like a client in the portal', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await boards()).status).toBe(401);
  });

  it('not a member who writes for another client', async () => {
    signIn('MEMBER');
    session.memberships = [
      { customerId: 'client-a', permissions: ['view'] },
      { customerId: 'client-b', permissions: ['draft', 'publish'] },
    ];
    for (const selected of ['client-a', 'client-b', undefined]) {
      session.selected = selected;
      expect((await boards()).status).toBe(404);
    }
  });

  it.each(['client-b', null])('not for a channel of %s from another client', async (customerId) => {
    stored({ customerId });
    member('draft', 'publish');
    expect((await boards()).status).toBe(404);
    signIn('ADMIN');
    expect((await boards()).status).toBe(404);
  });

  it('not an owner of another workspace', async () => {
    signIn('OWNER', 'org-b');
    session.selected = undefined;
    expect((await boards()).status).toBe(404);
  });

  afterEach(({ task }) => {
    if (!task.name.startsWith('not ')) return;
    expect(integrationService.getAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the list', () => {
  beforeEach(() => signIn('ADMIN'));

  it('has id and name of every page, without boards for ads', async () => {
    answer({
      items: [
        { id: '1', name: ' Lamps ', description: 'x', pin_count: 4 },
        { id: '2', name: 'Ads', is_ads_only: true },
      ],
      bookmark: 'next',
    });
    answer({ items: [{ id: '3', name: 'Chairs' }], bookmark: null });
    expect(await boards()).toEqual({
      status: 200,
      body: {
        boards: [
          { id: '1', name: 'Lamps' },
          { id: '3', name: 'Chairs' },
        ],
        more: false,
        defaultBoardId: '1',
      },
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.pinterest.com/v5/boards?page_size=250',
      'https://api.pinterest.com/v5/boards?page_size=250&bookmark=next',
    ]);
  });

  it('stops after a few pages', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({ items: [{ id: '1', name: 'Lamps' }], bookmark: 'again' })
    );
    expect((await boards()).body).toMatchObject({ more: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe('when it does not work', () => {
  beforeEach(() => signIn('ADMIN'));

  it('refuses a channel of another platform', async () => {
    stored({ providerIdentifier: 'youtube' });
    expect(await boards()).toMatchObject({
      status: 400,
      body: { error: expect.stringMatching(/Pinterest/) },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for a reconnect', async () => {
    const reconnect = {
      status: 409,
      body: { error: expect.stringMatching(/Lamps India must be re/) },
    };
    stored({ refreshNeeded: true });
    expect(await boards()).toEqual(reconnect);
    stored();
    answer({ code: 2, message: 'Authentication failed.' }, 401);
    expect(await boards()).toEqual(reconnect);
    vi.mocked(integrationService.getAccessToken).mockRejectedValueOnce(
      new RefreshTokenError('pinterest', 'x')
    );
    expect(await boards()).toEqual(reconnect);
  });

  it('says in plain words what is wrong', async () => {
    const error = async () => (await boards()).body.error;
    answer({ code: 7, message: 'Not permitted.' }, 403);
    expect(await error()).toBe('Pinterest: Not permitted.');
    answer('<html>', 500);
    expect(await error()).toBe('Pinterest did not answer as expected (500)');
    answer('<html>');
    expect(await error()).toMatch(/could not be read/);
    answer({}, 429);
    expect(await error()).toMatch(/busy/);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await error()).toMatch(/could not be reached/);
    vi.mocked(integrationService.getAccessToken).mockRejectedValueOnce(
      new TransientProviderError('pinterest', 'Pinterest could not be reached')
    );
    expect(await error()).toBe('Pinterest could not be reached');
  });
});
