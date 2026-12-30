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
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0', META_APP_SECRET: 'secret' }),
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
import { integrationRepository } from '@/modules/social/server/integrations/integration.repository';
import { integrationService } from '@/modules/social/server/integrations/integration.service';
import { GET } from './route';

const channel = {
  id: 'channel-1',
  organizationId: 'org-a',
  customerId: 'client-a' as string | null,
  name: 'Lamps India',
  providerIdentifier: 'instagram',
  internalId: 'ig-1',
  refreshNeeded: false,
  additionalSettings: { facebookPageId: 'page-1' } as object | null,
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

async function location(id = 'channel-1') {
  const response = await GET(
    new NextRequest(
      `https://social.example.com/api/social/integrations/${id}/instagram-location?id=page-2`
    ),
    { params: Promise.resolve({ id }) }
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

describe('who may read the address', () => {
  it.each(['draft', 'publish'])('a member with the "%s" right on the client', async (right) => {
    member(right);
    answer({ name: 'Shop' });
    expect((await location()).status).toBe(200);
  });

  it.each(['OWNER', 'ADMIN'] as const)('%s, also under "All clients"', async (role) => {
    signIn(role);
    session.selected = undefined;
    answer({ name: 'Shop' });
    expect((await location()).status).toBe(200);
  });

  it.each(['view', 'approve', 'reports', 'ads_manage'])(
    'not a member with only the "%s" right',
    async (right) => {
      member(right);
      expect([403, 404]).toContain((await location()).status);
    }
  );

  it('not somebody without a team login, like a client in the portal', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await location()).status).toBe(401);
  });

  it('not a member who writes for another client', async () => {
    signIn('MEMBER');
    session.memberships = [
      { customerId: 'client-a', permissions: ['view'] },
      { customerId: 'client-b', permissions: ['draft', 'publish'] },
    ];
    for (const selected of ['client-a', 'client-b', undefined]) {
      session.selected = selected;
      expect((await location()).status).toBe(404);
    }
  });

  it.each(['client-b', null])('not for a channel of %s from another client', async (customerId) => {
    stored({ customerId });
    member('draft', 'publish');
    expect((await location()).status).toBe(404);
    signIn('ADMIN');
    expect((await location()).status).toBe(404);
  });

  it('not an owner of another workspace', async () => {
    signIn('OWNER', 'org-b');
    session.selected = undefined;
    expect((await location()).status).toBe(404);
  });

  afterEach(({ task }) => {
    if (!task.name.startsWith('not ')) return;
    expect(integrationService.getAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the address of the Page', () => {
  beforeEach(() => signIn('ADMIN'));

  it('is asked for the Page of the channel, whatever the address of the request says', async () => {
    answer({
      name: ' Clay House ',
      location: { street: 'MI Road', city: 'Jaipur', country: 'India' },
    });
    expect(await location()).toEqual({
      status: 200,
      body: { location: { id: 'page-1', name: 'Clay House', address: 'MI Road, Jaipur' } },
    });
    const asked = new URL(fetchMock.mock.lastCall![0]);
    expect(asked.pathname).toBe('/v26.0/page-1');
    expect(asked.searchParams.get('fields')).toBe('name,location');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is null for a Page without one', async () => {
    for (const place of [undefined, null, {}, 'Jaipur']) {
      answer({ name: 'Shop', location: place });
      expect(await location()).toEqual({ status: 200, body: { location: null } });
    }
  });

  it('is null without asking when the channel does not know its Page', async () => {
    for (const additionalSettings of [null, {}, { facebookPageId: 5 }]) {
      stored({ additionalSettings });
      expect(await location()).toEqual({ status: 200, body: { location: null } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('copes with an address that has only a place on the map', async () => {
    answer({ location: { latitude: 26.9, longitude: 75.8 } });
    expect((await location()).body.location).toEqual({
      id: 'page-1',
      name: 'Lamps India',
      address: null,
    });
  });

  it('is only there for Instagram channels', async () => {
    stored({ providerIdentifier: 'facebook' });
    expect((await location()).status).toBe(400);
    expect((await location('channel-2')).status).toBe(404);
  });

  it('says in plain words what is wrong', async () => {
    answer({ error: { code: 190, message: 'x' } }, 400);
    expect((await location()).body.error).toMatch(/must be reconnected/);
    answer({ error: { code: 10, message: 'x' } }, 400);
    expect((await location()).body.error).toMatch(/read the address of its Facebook Page yet/);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect((await location()).status).toBe(502);
  });
});
