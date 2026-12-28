import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublishItem, PublishTarget } from '../../core/social-provider.interface';

vi.mock('server-only', () => ({}));
vi.mock('@/shared/lib/env', () => ({
  getServerEnv: () => ({ META_GRAPH_VERSION: 'v26.0', APP_URL: 'https://app.test' }),
}));
vi.mock('../../../media/ensure-instagram-jpeg', () => ({
  ensureInstagramPublishImage: async (media: unknown) => media,
  isMetaPostImageMime: () => true,
}));

const { InstagramProvider } = await import('./instagram.provider');
const { BadBodyError, RefreshTokenError, TransientProviderError, UnconfirmedPublishError } =
  await import('../../core/provider.errors');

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

async function publish(post: PublishItem = item, to: PublishTarget = target): Promise<unknown> {
  const result = new InstagramProvider().post(to, post).catch((error: unknown) => error);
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

describe('the options of an Instagram post', () => {
  const picture = { ...item.media[0], id: 'p1', alt: 'A clay vase' };
  const second = { ...picture, id: 'p2', url: 'https://app.test/b.jpg', alt: null };
  const video = { ...picture, id: 'v1', type: 'video' as const, url: 'https://app.test/v.mp4' };
  const own = { ...target, settings: { facebookPageId: 'page-1' } };
  const at = { x: 0.2, y: 0.8 };
  const published = {
    'ig-1/media_publish': [[200, { id: 'm1' }]] as [number, unknown][],
    m1: [[200, { permalink: 'https://instagram.com/p/1' }]] as [number, unknown][],
  };
  const refused = (code: number, message = 'Invalid user'): [number, unknown] => [
    400,
    { error: { code, message } },
  ];

  async function send(
    media: PublishItem['media'],
    instagram: object | undefined,
    { answers = [created], to = own }: { answers?: [number, unknown][]; to?: typeof own } = {}
  ) {
    const used = graph({ 'ig-1/media': answers, c1: [finished], ...published });
    const post = { content: 'Hi', media, ...(instagram ? { options: { instagram } } : {}) };
    const result = await publish(post, to);
    const sent = fetchMock.mock.calls
      .filter(([url]) => new URL(url).pathname.endsWith('/ig-1/media'))
      .map(([, init]) => {
        const params: Record<string, unknown> = Object.fromEntries(init.body as URLSearchParams);
        for (const key of ['user_tags', 'collaborators', 'trial_params']) {
          if (key in params) params[key] = JSON.parse(String(params[key]));
        }
        return params;
      });
    return { result, sent, used };
  }

  it('on a picture', async () => {
    const { sent } = await send([picture], {
      collaborators: ['asha', 'zoya'],
      userTags: [{ mediaId: 'p1', username: 'ravi', ...at }],
      locationId: 'page-1',
      locationName: 'Never sent',
    });
    expect(sent).toEqual([
      {
        image_url: picture.url,
        caption: 'Hi',
        collaborators: ['asha', 'zoya'],
        user_tags: [{ username: 'ravi', ...at }],
        location_id: 'page-1',
        alt_text: 'A clay vase',
      },
    ]);
  });

  it('on a carousel: people and alt text on the slides, the rest on the post', async () => {
    const { sent } = await send([picture, video, second], {
      collaborators: ['asha'],
      userTags: [{ mediaId: 'p2', username: 'ravi', ...at }],
      locationId: 'page-1',
    });
    const slide = { is_carousel_item: 'true' };
    expect(sent).toEqual([
      { ...slide, image_url: picture.url, alt_text: 'A clay vase' },
      { ...slide, media_type: 'VIDEO', video_url: video.url },
      { ...slide, image_url: second.url, user_tags: [{ username: 'ravi', ...at }] },
      {
        media_type: 'CAROUSEL',
        children: 'c1,c1,c1',
        caption: 'Hi',
        collaborators: ['asha'],
        location_id: 'page-1',
      },
    ]);
  });

  it('on a reel: people without a place, no alt text', async () => {
    const { sent } = await send([video], {
      collaborators: ['asha'],
      userTags: [{ mediaId: 'v1', username: 'ravi', ...at }],
    });
    expect(sent).toEqual([
      {
        media_type: 'REELS',
        video_url: video.url,
        share_to_feed: 'true',
        caption: 'Hi',
        collaborators: ['asha'],
        user_tags: [{ username: 'ravi' }],
      },
    ]);
  });

  it.each(['MANUAL', 'SS_PERFORMANCE'])('as a trial reel (%s), without the feed', async (trial) => {
    const { sent } = await send([video], { trial });
    expect(sent).toEqual([
      {
        media_type: 'REELS',
        video_url: video.url,
        caption: 'Hi',
        trial_params: { graduation_strategy: trial },
      },
    ]);
  });

  it('on a story: only people, with or without a place', async () => {
    const userTags = [
      { mediaId: 'p1', username: 'asha' },
      { mediaId: 'p1', username: 'ravi', ...at },
    ];
    const { sent } = await send([{ ...picture, format: 'story' }], { userTags });
    expect(sent).toEqual([
      {
        media_type: 'STORIES',
        image_url: picture.url,
        user_tags: [{ username: 'asha' }, { username: 'ravi', ...at }],
      },
    ]);
  });

  it('are refused before anything is sent when they do not fit', async () => {
    const { result, sent } = await send([picture], { trial: 'MANUAL' });
    expect(String(result)).toMatch(/exactly one video/);
    expect(sent).toEqual([]);
  });

  it('go out without tag, place and alt text when Instagram refuses one, and it says so', async () => {
    const options = {
      collaborators: ['asha'],
      userTags: [{ mediaId: 'p1', username: 'ravi', ...at }],
      locationId: 'page-1',
    };
    for (const code of [100, 110]) {
      fetchMock.mockClear();
      const { result, sent, used } = await send([picture], options, {
        answers: [refused(code), created],
      });
      expect(result).toEqual({
        releaseId: 'm1',
        releaseUrl: 'https://instagram.com/p/1',
        warning:
          'The post is live, but without the tagged people and the location and the alt text. Instagram says: Invalid user. You can add this to the post in the Instagram app.',
      });
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual({
        image_url: picture.url,
        caption: 'Hi',
        collaborators: ['asha'],
      });
      expect(used['ig-1/media_publish']).toBe(1);
    }
  });

  it('keep what the other slides have, and name the slide', async () => {
    const userTags = [
      { mediaId: 'p1', username: 'asha', ...at },
      { mediaId: 'p2', username: 'ravi', ...at },
    ];
    const { result, sent, used } = await send(
      [picture, second],
      { userTags },
      {
        answers: [created, refused(100), created],
      }
    );
    expect(sent.map((params) => 'user_tags' in params)).toEqual([true, true, false, false]);
    expect(result).toMatchObject({
      warning: expect.stringMatching(/without the tagged people \(slide 2\)\./),
    });
    expect(used['ig-1/media_publish']).toBe(1);
  });

  it('try only once more, and never publish when that is refused too', async () => {
    const userTags = [{ mediaId: 'p1', username: 'asha', ...at }];
    const { result, sent, used } = await send(
      [picture],
      { userTags },
      {
        answers: [refused(100), refused(100, 'Something else')],
      }
    );
    expect(String(result)).toContain('Something else');
    expect(sent).toHaveLength(2);
    expect(used['ig-1/media_publish']).toBeUndefined();
  });

  it.each([
    [
      'collaborators',
      [picture],
      { collaborators: ['asha', 'zoya'] },
      /@asha, @zoya as collaborators.*Instagram says: Invalid user/,
    ],
    [
      'a trial',
      [video],
      { trial: 'MANUAL' },
      /refused it as a trial reel.*Instagram says: Invalid user/,
    ],
  ])('stop the post when Instagram refuses %s', async (_what, media, options, message) => {
    const { result, used } = await send(media, options, { answers: [refused(100)] });
    expect(result).toBeInstanceOf(BadBodyError);
    expect(String(result)).toMatch(message);
    expect(used['ig-1/media_publish']).toBeUndefined();
  });

  it.each([
    ['a dead login', [refused(190)], RefreshTokenError, 1],
    ['a rate limit', [refused(4)], TransientProviderError, 3],
    ['Meta being down', [metaDown], TransientProviderError, 3],
    ['a picture it cannot fetch', [refused(9004)], BadBodyError, 1],
  ])('are not left out because of %s', async (_what, answers, kind, calls) => {
    const userTags = [{ mediaId: 'p1', username: 'asha', ...at }];
    const { result, sent } = await send(
      [picture],
      { userTags },
      {
        answers: answers as [number, unknown][],
      }
    );
    expect(result).toBeInstanceOf(kind);
    expect(sent).toHaveLength(calls);
    for (const params of sent) expect(params).toHaveProperty('user_tags');
  });

  it('are not sent again after no answer at all', async () => {
    fetchMock.mockRejectedValue(new TypeError('timed out'));
    const options = { instagram: { userTags: [{ mediaId: 'p1', username: 'asha', ...at }] } };
    expect(await publish({ content: 'Hi', media: [picture], options }, own)).toBeInstanceOf(
      TransientProviderError
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never use the place of another Page', async () => {
    for (const to of [
      { ...target, settings: { facebookPageId: 'page-2' } },
      { ...target, settings: {} as { facebookPageId: string } },
    ]) {
      fetchMock.mockClear();
      const { result, sent } = await send([second], { locationId: 'page-1' }, { to });
      expect(sent).toEqual([{ image_url: second.url, caption: 'Hi' }]);
      expect(result).toMatchObject({ warning: expect.stringMatching(/without the location\./) });
    }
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
