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
const {
  BadBodyError,
  RateLimitError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} = await import('../../core/provider.errors');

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
  const picture = { ...item.media[0], id: 'p1', alt: 'A clay vase', ownAlt: true };
  const second = { ...picture, id: 'p2', url: 'https://app.test/b.jpg', alt: null };
  const video = { ...picture, id: 'v1', type: 'video' as const, url: 'https://app.test/v.mp4' };
  const own = { ...target, settings: { facebookPageId: 'page-1' } };
  const at = { x: 0.2, y: 0.8 };
  const published = {
    'ig-1/media_publish': [[200, { id: 'm1' }]] as [number, unknown][],
    m1: [[200, { permalink: 'https://instagram.com/p/1' }]] as [number, unknown][],
  };
  /** Everything that a post can also go out without; the alt text is on the picture. */
  const everything = {
    userTags: [{ mediaId: 'p1', username: 'ravi', ...at }],
    locationId: 'page-1',
  };
  const refused = (code: number, message = 'Invalid user'): [number, unknown] => [
    400,
    { error: { code, message } },
  ];

  async function send(
    media: PublishItem['media'],
    instagram: object | undefined,
    {
      answers = [created],
      states = [finished],
      to = own,
    }: { answers?: [number, unknown][]; states?: [number, unknown][]; to?: PublishTarget } = {}
  ) {
    const used = graph({ 'ig-1/media': answers, c1: states, ...published });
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

  // What Meta answers, and how often it is asked before the tags are given up.
  const FAILURES = [
    ['a refused field', [refused(100)]],
    ['an invalid user', [refused(110)]],
    ['a missing permission', [refused(10)]],
    ['a permission error', [refused(200)]],
    ['no reason', [refused(-1)]],
    ['a picture it cannot take', [refused(36000)]],
    ['an unknown error', [refused(1), refused(1), refused(1)]],
    ['a service that is down', [metaDown, metaDown, metaDown]],
  ] as [string, [number, unknown][]][];

  it.each(FAILURES)('cannot stop a picture: %s', async (_what, failures) => {
    const options = { ...everything, collaborators: ['asha'] };
    const { result, sent, used } = await send([picture], options, {
      answers: [...failures, created],
    });
    expect(result).toMatchObject({
      releaseId: 'm1',
      warning: expect.stringMatching(/without the tagged people and the location and the alt text/),
    });
    expect(sent).toHaveLength(failures.length + 1);
    for (const params of sent.slice(0, -1)) expect(params).toHaveProperty('user_tags');
    expect(sent.at(-1)).toEqual({
      image_url: picture.url,
      caption: 'Hi',
      collaborators: ['asha'],
    });
    expect(used['ig-1/media_publish']).toBe(1);
  });

  it.each(FAILURES)(
    'cannot stop a carousel, on a slide or around it: %s',
    async (_what, failures) => {
      const slide = await send([picture, second], everything, {
        answers: [...failures, created],
      });
      expect(slide.result).toMatchObject({ warning: expect.stringMatching(/\(slide 1\)/) });
      expect(slide.sent).toHaveLength(failures.length + 3);
      expect(slide.sent.at(-1)).toMatchObject({ children: 'c1,c1', location_id: 'page-1' });
      expect(slide.used['ig-1/media_publish']).toBe(1);

      fetchMock.mockClear();
      const around = await send([picture, second], everything, {
        answers: [created, created, ...failures, created],
      });
      expect(around.result).toMatchObject({
        warning: expect.stringMatching(/without the location\./),
      });
      expect(around.sent.at(-1)).toEqual({
        media_type: 'CAROUSEL',
        children: 'c1,c1',
        caption: 'Hi',
      });
      expect(around.used['ig-1/media_publish']).toBe(1);
    }
  );

  it('cannot stop a post whose file is not processed with them', async () => {
    const broken: [number, unknown] = [200, { status_code: 'ERROR', status: 'Error: 2207082' }];
    const single = await send([picture], everything, { states: [broken, finished] });
    expect(single.result).toMatchObject({
      warning: expect.stringMatching(/alt text\. Instagram could not process the media/),
    });
    expect(single.sent.map((params) => 'user_tags' in params)).toEqual([true, false]);
    expect(single.used['ig-1/media_publish']).toBe(1);

    fetchMock.mockClear();
    const states = [finished, broken, finished];
    const carousel = await send([picture, { ...second, alt: 'B' }], everything, { states });
    expect(carousel.result).toMatchObject({ warning: expect.stringMatching(/\(slide 2\)/) });
    expect(carousel.sent).toHaveLength(4);
    expect(carousel.used['ig-1/media_publish']).toBe(1);

    fetchMock.mockClear();
    const without = await send([second], undefined, { states: [broken] });
    expect(without.result).toBeInstanceOf(BadBodyError);
    expect(without.sent).toHaveLength(1);
  });

  it('keep collaborators and the trial, also when the post fails with them', async () => {
    const reel = { trial: 'MANUAL', userTags: [{ mediaId: 'v1', username: 'ravi' }] };
    const { sent } = await send([video], reel, { answers: [refused(10), created] });
    expect(sent[1]).toHaveProperty('trial_params');
    expect(sent[1]).not.toHaveProperty('user_tags');
    fetchMock.mockClear();
    const options = { ...everything, collaborators: ['asha'] };
    const {
      result,
      sent: again,
      used,
    } = await send([picture], options, {
      answers: [refused(100)],
    });
    expect(String(result)).toMatch(/@asha as collaborators/);
    expect(again.map((params) => params.collaborators)).toEqual([['asha'], ['asha']]);
    expect(used['ig-1/media_publish']).toBeUndefined();
  });

  it.each([
    ['a dead login', [refused(190)], RefreshTokenError, 1],
    ['a rate limit', [refused(4)], RateLimitError, 3],
  ])('are not left out because of %s', async (_what, answers, kind, calls) => {
    const { result, sent, used } = await send([picture], everything, {
      answers: answers as [number, unknown][],
    });
    expect(result).toBeInstanceOf(kind);
    expect(sent).toHaveLength(calls);
    for (const params of sent) expect(params).toHaveProperty('user_tags');
    expect(used['ig-1/media_publish']).toBeUndefined();
  });

  it('are never the reason for a second try once the post may be live', async () => {
    const used = graph({
      'ig-1/media': [created],
      c1: [finished],
      'ig-1/media_publish': [refused(100)],
    });
    const post = { content: 'Hi', media: [picture], options: { instagram: everything } };
    expect(await publish(post, own)).toBeInstanceOf(BadBodyError);
    expect(used).toMatchObject({ 'ig-1/media': 1, 'ig-1/media_publish': 1 });
  });

  it('wait for the queue when there is no answer, and go only on its last try', async () => {
    const post = { content: 'Hi', media: [picture], options: { instagram: everything } };
    fetchMock.mockRejectedValue(new TypeError('timed out'));
    expect(await publish(post, own)).toBeInstanceOf(TransientProviderError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    graph({ 'ig-1/media': [created], c1: [finished], ...published });
    fetchMock.mockRejectedValueOnce(new TypeError('timed out'));
    expect(await publish(post, { ...own, isLastAttempt: true })).toMatchObject({
      releaseId: 'm1',
      warning: expect.stringMatching(/Instagram could not be reached\./),
    });
  });

  it('are left out when they do not fit the files, instead of failing the post', async () => {
    const long = { ...second, alt: 'x'.repeat(1001) };
    const lost = { userTags: [{ mediaId: 'gone', username: 'ravi', ...at }] };
    const { result, sent } = await send([picture, long], lost);
    expect(result).toMatchObject({
      releaseId: 'm1',
      warning: expect.stringMatching(/without the tagged people and the alt text\. Somebody/),
    });
    expect(sent.map((params) => params.alt_text)).toEqual(['A clay vase', undefined, undefined]);
    fetchMock.mockClear();
    const story = await send([{ ...picture, format: 'story' }], { locationId: 'page-1' });
    expect(story.sent).toEqual([{ media_type: 'STORIES', image_url: picture.url }]);
  });

  it('send no alt text for a post from before it was settled with the post', async () => {
    const old = { ...picture, ownAlt: undefined };
    for (const media of [[old], [old, second]]) {
      fetchMock.mockClear();
      const { result, sent } = await send(media, undefined);
      for (const params of sent) expect(params).not.toHaveProperty('alt_text');
      expect(result).not.toHaveProperty('warning');
    }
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
