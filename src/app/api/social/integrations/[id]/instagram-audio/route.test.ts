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

import { channelOptionsSchema } from '@/modules/social/config/channel-options';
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
  providerIdentifier: 'instagram',
  internalId: 'ig-1',
  refreshNeeded: false,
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

async function sounds(search = '') {
  const response = await GET(
    new NextRequest(
      `https://social.example.com/api/social/integrations/channel-1/instagram-audio${search}`
    ),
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

describe('who may read the sounds', () => {
  it.each(['draft', 'publish'])('a member with the "%s" right on the client', async (right) => {
    member(right);
    answer({ audio: [{ audio_id: '1' }] });
    expect((await sounds()).status).toBe(200);
  });

  it.each(['OWNER', 'ADMIN'] as const)('%s, also under "All clients"', async (role) => {
    signIn(role);
    session.selected = undefined;
    answer({ audio: [] });
    expect((await sounds()).status).toBe(200);
  });

  it.each(['view', 'approve', 'reports', 'ads_manage'])(
    'not a member with only the "%s" right',
    async (right) => {
      member(right);
      expect([403, 404]).toContain((await sounds()).status);
    }
  );

  it('not somebody without a team login, like a client in the portal', async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    expect((await sounds()).status).toBe(401);
  });

  it('not a member who writes for another client', async () => {
    signIn('MEMBER');
    session.memberships = [
      { customerId: 'client-a', permissions: ['view'] },
      { customerId: 'client-b', permissions: ['draft', 'publish'] },
    ];
    for (const selected of ['client-a', 'client-b', undefined]) {
      session.selected = selected;
      expect((await sounds()).status).toBe(404);
    }
  });

  it.each(['client-b', null])('not for a channel of %s from another client', async (customerId) => {
    stored({ customerId });
    member('draft', 'publish');
    expect((await sounds()).status).toBe(404);
    signIn('ADMIN');
    expect((await sounds()).status).toBe(404);
  });

  it('not an owner of another workspace', async () => {
    signIn('OWNER', 'org-b');
    session.selected = undefined;
    expect((await sounds()).status).toBe(404);
  });

  afterEach(({ task }) => {
    if (!task.name.startsWith('not ')) return;
    expect(integrationService.getAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the list', () => {
  beforeEach(() => signIn('ADMIN'));

  const asked = () => new URL(fetchMock.mock.lastCall![0]);

  it('asks for trending music, or for what was searched', async () => {
    answer({ audio: [] });
    expect(await sounds()).toEqual({ status: 200, body: { sounds: [] } });
    expect(asked().pathname).toBe('/v26.0/ig_audio');
    const { appsecret_proof: proof, ...params } = Object.fromEntries(asked().searchParams);
    expect(params).toEqual({ audio_type: 'music', user_id: 'ig-1', access_token: 'token' });
    expect(proof).toMatch(/^[0-9a-f]{64}$/);

    answer({ audio: [] });
    await sounds('?type=original_sound&q=%20diwali%20');
    expect(asked().searchParams.get('audio_type')).toBe('original_sound');
    expect(asked().searchParams.get('search_query')).toBe('diwali');
  });

  it('refuses a kind or a search that Instagram does not know', async () => {
    expect((await sounds('?type=podcast')).status).toBe(400);
    expect((await sounds(`?q=${'x'.repeat(101)}`)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('has the same fields for both kinds', async () => {
    answer({
      audio: [
        {
          audio_id: '1',
          title: ' Song ',
          display_artist: 'Band',
          cover_artwork_thumbnail_uri: 'https://cdn.test/c.jpg',
          duration_in_ms: 30400,
          download_url: 'https://cdn.test/a.mp4',
          on_platform_audio_preview_link: 'https://www.instagram.com/reels/audio/1',
          is_ads_eligible: true,
        },
      ],
    });
    expect((await sounds()).body.sounds).toEqual([
      {
        id: '1',
        title: 'Song',
        artist: 'Band',
        seconds: 30,
        cover: 'https://cdn.test/c.jpg',
        previewUrl: 'https://cdn.test/a.mp4',
        kind: 'music',
      },
    ]);
    answer({
      audio: [
        { audio_id: '2', ig_username: 'lamps', profile_picture_url: 'https://cdn.test/p.jpg' },
      ],
    });
    expect((await sounds('?type=original_sound')).body.sounds).toEqual([
      {
        id: '2',
        title: null,
        artist: '@lamps',
        seconds: null,
        cover: 'https://cdn.test/p.jpg',
        previewUrl: null,
        kind: 'original_sound',
      },
    ]);
  });

  it('trusts nothing in the answer, and cuts names so that a pick can be saved', async () => {
    const long = `${'x'.repeat(149)}🪔`;
    answer({
      audio: [
        null,
        'x',
        { title: 'No id' },
        { audio_id: 5 },
        { audio_id: 'x'.repeat(65) },
        {
          audio_id: '1',
          title: long,
          display_artist: { a: 1 },
          duration_in_ms: 'long',
          cover_artwork_thumbnail_uri: 'http://cdn.test/c.jpg',
          download_url: 'javascript:alert(1)',
        },
        { audio_id: '1', title: long },
      ],
    });
    const { body } = await sounds();
    expect(body.sounds).toEqual([
      {
        id: '1',
        title: 'x'.repeat(149),
        artist: null,
        seconds: null,
        cover: null,
        previewUrl: null,
        kind: 'music',
      },
    ]);
    const { id: audioId, title: audioTitle } = body.sounds[0];
    expect(channelOptionsSchema.safeParse({ instagram: { audioId, audioTitle } }).success).toBe(
      true
    );
  });
});

describe('when it does not work', () => {
  beforeEach(() => signIn('ADMIN'));

  const refuse = (error: object) => answer({ error }, 400);

  it('refuses a channel of another platform', async () => {
    stored({ providerIdentifier: 'facebook' });
    expect(await sounds()).toEqual({
      status: 400,
      body: { error: 'This is not an Instagram channel' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for a reconnect', async () => {
    const reconnect = {
      status: 409,
      body: { error: 'Lamps India must be reconnected on the Channels page' },
    };
    stored({ refreshNeeded: true });
    expect(await sounds()).toEqual(reconnect);
    stored();
    refuse({ code: 190, message: 'Malformed access token token' });
    expect(await sounds()).toEqual(reconnect);
    vi.mocked(integrationService.getAccessToken).mockRejectedValueOnce(
      new RefreshTokenError('instagram', 'x')
    );
    expect(await sounds()).toEqual(reconnect);
  });

  it('says when a permission is missing', async () => {
    for (const code of [10, 200]) {
      refuse({ code, message: '(#10) Application does not have permission' });
      expect(await sounds()).toEqual({
        status: 409,
        body: { error: expect.stringMatching(/Reconnect it .* and allow all permissions/) },
      });
    }
  });

  it('takes an answer without a list as no sounds', async () => {
    answer({});
    expect(await sounds()).toEqual({ status: 200, body: { sounds: [] } });
  });

  it('says in plain words what is wrong', async () => {
    const error = async () => (await sounds()).body.error;
    refuse({ code: 100, message: 'Invalid parameter', error_user_msg: 'Try other words.' });
    expect(await error()).toBe('Instagram: Try other words.');
    refuse({ code: 4, message: 'limit' });
    expect(await error()).toMatch(/busy/);
    answer('<html>', 500);
    expect(await error()).toBe('Instagram did not answer as expected (500)');
    answer({ audio: {} });
    expect(await error()).toMatch(/could not be read/);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await error()).toMatch(/could not be reached/);
    vi.mocked(integrationService.getAccessToken).mockRejectedValueOnce(
      new TransientProviderError('instagram', 'Instagram could not be reached')
    );
    expect(await error()).toBe('Instagram could not be reached');
  });
});
