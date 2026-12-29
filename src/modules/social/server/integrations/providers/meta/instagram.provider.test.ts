import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishItem } from '../../core/social-provider.interface';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0', APP_URL: 'https://app.test' }),
}));
vi.mock('../../../media/ensure-instagram-jpeg', () => ({
  ensureInstagramPublishImage: async (media: unknown) => media,
  isMetaPostImageMime: () => true,
}));

const { InstagramProvider } = await import('./instagram.provider');
const { UnconfirmedPublishError } = await import('../../core/provider.errors');

const fetchMock = vi.fn();
const target = { internalId: 'ig-1', accessToken: 'token' };
const item = {
  content: 'Hello',
  media: [
    {
      type: 'image' as const,
      format: 'post' as const,
      mimeType: 'image/jpeg',
      alt: null,
      url: 'https://app.test/a.jpg',
      read: async () => Buffer.from(''),
    },
  ],
};

/** Answers per Graph path; each call to a path takes the next answer, the last one repeats. */
function graph(answers: Record<string, [number, unknown][]>) {
  const used: Record<string, number> = {};
  fetchMock.mockImplementation(async (input: string) => {
    const path = new URL(input).pathname.split('/').slice(2).join('/');
    const list = answers[path];
    const index = Math.min(used[path] ?? 0, list.length - 1);
    used[path] = (used[path] ?? 0) + 1;
    const [status, body] = list[index];
    return new Response(JSON.stringify(body), { status });
  });
  return used;
}

async function publish(post: PublishItem = item): Promise<unknown> {
  const result = new InstagramProvider().post(target, post).catch((error: unknown) => error);
  let done = false;
  void result.then(() => {
    done = true;
  });
  while (!done) await vi.advanceTimersByTimeAsync(5000);
  return result;
}

beforeEach(() => {
  process.env.META_APP_SECRET = 'secret';
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const created: [number, unknown] = [200, { id: 'c1' }];
const finished: [number, unknown] = [200, { status_code: 'FINISHED' }];
const metaDown: [number, unknown] = [500, { error: { code: 2, message: 'try later' } }];

describe('InstagramProvider.post', () => {
  it('keeps the post when only the link lookup fails', async () => {
    graph({
      'ig-1/media': [created],
      c1: [finished],
      'ig-1/media_publish': [[200, { id: 'm1' }]],
      m1: [[400, { error: { code: 100, message: 'nope' } }]],
    });
    expect(await publish()).toEqual({ releaseId: 'm1', releaseUrl: 'https://www.instagram.com' });
  });

  it('asks again after an unclear answer when the container is still unpublished', async () => {
    const used = graph({
      'ig-1/media': [created],
      c1: [finished],
      'ig-1/media_publish': [metaDown, [200, { id: 'm1' }]],
      m1: [[200, { permalink: 'https://instagram.com/p/1' }]],
    });
    expect(await publish()).toEqual({ releaseId: 'm1', releaseUrl: 'https://instagram.com/p/1' });
    expect(used['ig-1/media_publish']).toBe(2);
  });

  it('does not post again when the container went out', async () => {
    const used = graph({
      'ig-1/media': [created],
      c1: [finished, [200, { status_code: 'PUBLISHED' }]],
      'ig-1/media_publish': [metaDown],
    });
    expect(await publish()).toEqual({ releaseId: 'c1', releaseUrl: 'https://www.instagram.com' });
    expect(used['ig-1/media_publish']).toBe(1);
  });

  it('asks a person to check when the second answer is unclear too', async () => {
    graph({
      'ig-1/media': [created],
      c1: [finished],
      'ig-1/media_publish': [metaDown, [400, { error: { code: 4, message: 'slow down' } }]],
    });
    expect(await publish()).toBeInstanceOf(UnconfirmedPublishError);
  });
});

describe('a sound from Instagram', () => {
  const video = { ...item.media[0], type: 'video' as const, mimeType: 'video/mp4' };
  const sound = { instagram: { audioId: '77', audioTitle: 'Song', videoVolume: 20 } };

  /** The parameters of every container that was made. */
  async function containers(post: PublishItem) {
    graph({
      'ig-1/media': [created],
      c1: [finished],
      'ig-1/media_publish': [[200, { id: 'm1' }]],
      m1: [[200, {}]],
    });
    const result = await publish(post);
    const sent = fetchMock.mock.calls
      .filter(([url]) => new URL(url).pathname.endsWith('/ig-1/media'))
      .map(([, init]) => Object.fromEntries(init.body as URLSearchParams));
    return { result, sent };
  }

  it('goes out with the reel', async () => {
    const { sent } = await containers({ content: 'Hi', media: [video], options: sound });
    expect(sent).toHaveLength(1);
    const { audio_configuration: audio, ...rest } = sent[0];
    expect(JSON.parse(audio)).toEqual({ audio_id: '77', audio_volume: 100, video_volume: 20 });
    expect(rest).toEqual({
      video_url: video.url,
      media_type: 'REELS',
      share_to_feed: 'true',
      caption: 'Hi',
    });
  });

  it('changes nothing for a post without one', async () => {
    for (const media of [[video], item.media, [video, item.media[0]]]) {
      const { sent } = await containers({ content: 'Hi', media });
      expect(sent.length).toBeGreaterThan(0);
      for (const params of sent) expect(params).not.toHaveProperty('audio_configuration');
    }
  });

  it.each([
    ['a picture', item.media],
    ['a story', [{ ...video, format: 'story' as const }]],
    ['a carousel', [video, video]],
  ])('is refused for %s before anything is sent', async (_what, media) => {
    const { result, sent } = await containers({ content: 'Hi', media, options: sound });
    expect(String(result)).toMatch(/needs one video as a reel/);
    expect(sent).toEqual([]);
  });
});

describe('InstagramProvider login', () => {
  const login = (granted: string[]) => {
    graph({
      'oauth/access_token': [[200, { access_token: 'user-token' }]],
      'me/permissions': [
        [200, { data: granted.map((permission) => ({ permission, status: 'granted' })) }],
      ],
      me: [[200, { id: 'user-1' }]],
      'me/accounts': [
        [
          200,
          {
            data: [
              {
                id: 'page-1',
                name: 'Shop',
                access_token: 'page-token',
                instagram_business_account: { id: 'ig-1', username: 'shop' },
              },
            ],
          },
        ],
      ],
    });
    return new InstagramProvider().authenticate({
      code: 'code',
      redirectUri: 'https://app.test/back',
      codeVerifier: '',
    });
  };
  const provider = new InstagramProvider();

  beforeEach(() => {
    process.env.META_APP_ID = 'app';
  });

  it('asks for ads_read, but connects without it', async () => {
    const { url } = await provider.generateAuthUrl('https://app.test/back');
    expect(new URL(url).searchParams.get('scope')?.split(',')).toEqual([
      ...provider.scopes,
      'ads_read',
    ]);
    expect(await login([...provider.scopes])).toHaveLength(1);
  });

  it('still needs the insights permission', async () => {
    const granted = provider.scopes.filter((scope) => scope !== 'instagram_manage_insights');
    await expect(login([...granted, 'ads_read'])).rejects.toThrow('instagram_manage_insights');
  });
});
