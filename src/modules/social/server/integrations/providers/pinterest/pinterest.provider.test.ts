import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { PinterestOptions } from '../../../../config/channel-options';
import {
  BadBodyError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} from '../../core/provider.errors';
import type { PublishMedia } from '../../core/social-provider.interface';
import { PinterestProvider } from './pinterest.provider';

const API = 'https://api.pinterest.com/v5';
const UPLOAD_URL = 'https://storage.test/upload';
const MINUTE_MS = 60 * 1000;

const file = (type: 'image' | 'video', name: string): PublishMedia => ({
  type,
  format: 'post',
  mimeType: type === 'video' ? 'video/mp4' : 'image/jpeg',
  alt: 'Alt of the file',
  url: `https://app.test/${name}`,
  read: async () => Buffer.from(`bytes of ${name}`),
});
const image = (name = 'a.jpg') => file('image', name);
const video = () => file('video', 'film.mp4');

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}
type Answer = [status: number, body?: unknown] | Error;

let calls: Call[] = [];

/** Answers per "METHOD address"; each call takes the next answer, the last one repeats. */
function pinterest(answers: Record<string, Answer[]>) {
  const used: Record<string, number> = {};
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const key = `${method} ${url.replace(API, '')}`;
    const { body } = init;
    calls.push({
      method,
      url,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof body === 'string' ? JSON.parse(body) : body,
    });
    const list = answers[key];
    if (!list) throw new Error(`Unexpected request: ${key}`);
    const answer = list[Math.min(used[key] ?? 0, list.length - 1)];
    used[key] = (used[key] ?? 0) + 1;
    if (answer instanceof Error) throw answer;
    const [status, content] = answer;
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    return new Response(status === 204 ? null : text, { status });
  });
}

/** What `POST /media` and the storage answer when all is well. */
const upload = {
  'POST /media': [
    [
      201,
      {
        media_id: '77',
        media_type: 'video',
        upload_url: UPLOAD_URL,
        upload_parameters: { key: 'uploads/77', policy: 'signed' },
      },
    ],
  ],
  [`POST ${UPLOAD_URL}`]: [[204]],
} satisfies Record<string, Answer[]>;
const made = { 'POST /pins': [[201, { id: '900' }]] } satisfies Record<string, Answer[]>;

/** Runs through every wait at once; gives back the result or the error. */
async function publish(
  media: PublishMedia[],
  options?: PinterestOptions,
  settings: Record<string, unknown> | undefined = { boardId: '10' }
): Promise<unknown> {
  let done = false;
  const result = new PinterestProvider()
    .post(
      { internalId: 'me', accessToken: 'token', settings },
      {
        content: 'Our lamps\nMade by hand',
        media,
        ...(options ? { options: { pinterest: options } } : {}),
      }
    )
    .catch((error: unknown) => error)
    .finally(() => {
      done = true;
    });
  while (!done) await vi.advanceTimersByTimeAsync(5000);
  return result;
}

const pins = () => calls.filter((call) => call.url === `${API}/pins`);
const pin = () => pins()[0].body;

beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a pin with one image', () => {
  it('is asked for as before when there are no options, also when the file has an alt text', async () => {
    pinterest(made);
    expect(await publish([image()])).toEqual({
      releaseId: '900',
      releaseUrl: 'https://www.pinterest.com/pin/900/',
    });
    expect(calls).toHaveLength(1);
    expect(pin()).toEqual({
      board_id: '10',
      title: 'Our lamps',
      description: 'Our lamps\nMade by hand',
      media_source: { source_type: 'image_url', url: 'https://app.test/a.jpg' },
    });
  });

  it('takes board, title, link and alt text from the options, and never sends the board name', async () => {
    pinterest(made);
    await publish([image()], {
      boardId: '20',
      boardName: 'Lamps',
      title: 'Table lamp',
      link: 'https://shop.test/lamp',
      altText: 'A brass lamp',
    });
    expect(calls).toHaveLength(1);
    expect(pin()).toEqual({
      board_id: '20',
      title: 'Table lamp',
      description: 'Our lamps\nMade by hand',
      link: 'https://shop.test/lamp',
      alt_text: 'A brass lamp',
      media_source: { source_type: 'image_url', url: 'https://app.test/a.jpg' },
    });
  });

  it('goes to the first board when neither the post nor the channel has one', async () => {
    pinterest({ ...made, 'GET /boards?page_size=25': [[200, { items: [{ id: '30' }] }]] });
    await publish([image()], { title: 'T' }, {});
    expect(pin()).toMatchObject({ board_id: '30', title: 'T' });
  });
});

it('publishes several images as a carousel when asked, in their order', async () => {
  pinterest(made);
  await publish([image('a.jpg'), image('b.jpg'), image('c.jpg')], { carousel: true });
  expect(calls).toHaveLength(1);
  expect(pin()).toMatchObject({
    media_source: {
      source_type: 'multiple_image_urls',
      items: [
        { url: 'https://app.test/a.jpg' },
        { url: 'https://app.test/b.jpg' },
        { url: 'https://app.test/c.jpg' },
      ],
    },
  });
});

it('publishes the first five images of a longer carousel', async () => {
  pinterest(made);
  const images = ['1', '2', '3', '4', '5', '6'].map((name) => image(`${name}.jpg`));
  await publish(images, { carousel: true });
  expect(pins()).toHaveLength(1);
  const items = (pin() as { media_source: { items: { url: string }[] } }).media_source.items;
  expect(items.map(({ url }) => url)).toEqual(
    ['1', '2', '3', '4', '5'].map((name) => `https://app.test/${name}.jpg`)
  );
});

it('asks Pinterest nothing when the media cannot be a pin', async () => {
  pinterest({});
  for (const media of [[], [video(), video()]]) {
    expect(await publish(media)).toBeInstanceOf(BadBodyError);
  }
  expect(calls).toEqual([]);
});

describe('a video pin', () => {
  it('uploads the file, waits for Pinterest and then makes the pin', async () => {
    pinterest({
      ...upload,
      ...made,
      'GET /media/77': [
        [200, { status: 'registered' }],
        [200, { status: 'processing' }],
        [200, { status: 'succeeded' }],
      ],
    });
    expect(await publish([video()])).toMatchObject({ releaseId: '900' });
    expect(calls.map(({ method, url }) => `${method} ${url.replace(API, '')}`)).toEqual([
      'POST /media',
      `POST ${UPLOAD_URL}`,
      'GET /media/77',
      'GET /media/77',
      'GET /media/77',
      'POST /pins',
    ]);
    expect(calls[0].body).toEqual({ media_type: 'video' });

    const form = calls[1].body as FormData;
    expect([...form.keys()]).toEqual(['key', 'policy', 'file']);
    expect(await (form.get('file') as File).text()).toBe('bytes of film.mp4');
    // The token of the account is not for the storage.
    expect(calls[1].headers).toEqual({});

    expect(pin()).toMatchObject({
      media_source: { source_type: 'video_id', media_id: '77', cover_image_key_frame_time: 1 },
    });
  });

  it('has the attached image as its cover, whichever comes first', async () => {
    const answers: Record<string, Answer[]> = {
      ...upload,
      ...made,
      'GET /media/77': [[200, { status: 'succeeded' }]],
    };
    pinterest(answers);
    await publish([image('cover.jpg'), video()]);
    await publish([video(), image('cover.jpg')]);
    for (const { body } of pins()) {
      expect((body as { media_source: unknown }).media_source).toEqual({
        source_type: 'video_id',
        media_id: '77',
        cover_image_url: 'https://app.test/cover.jpg',
      });
    }
    expect(pins()).toHaveLength(2);
  });

  it('is not made when Pinterest cannot process the file', async () => {
    pinterest({ ...upload, 'GET /media/77': [[200, { status: 'failed' }]] });
    const error = await publish([video()]);
    expect(error).toBeInstanceOf(BadBodyError);
    expect(String(error)).toMatch(/could not process the video/);
  });

  it('stops waiting after a while and says that nothing was posted', async () => {
    pinterest({ ...upload, 'GET /media/77': [[200, { status: 'processing' }]] });
    const start = Date.now();
    const error = await publish([video()]);
    expect(error).toBeInstanceOf(BadBodyError);
    expect(String(error)).toMatch(/No pin was made/);
    expect(Date.now() - start).toBeLessThanOrEqual(11 * MINUTE_MS);
  });

  it('can be tried again when the upload is cut off: there is no pin yet', async () => {
    pinterest({ ...upload, [`POST ${UPLOAD_URL}`]: [new TypeError('fetch failed')] });
    expect(await publish([video()])).toBeInstanceOf(TransientProviderError);
    expect(pins()).toEqual([]);
  });

  it('does not upload to an address that is not https', async () => {
    pinterest({ 'POST /media': [[201, { media_id: '77', upload_url: 'http://storage.test' }]] });
    expect(await publish([video()])).toBeInstanceOf(BadBodyError);
    expect(calls).toHaveLength(1);
  });
});

describe('a login', () => {
  it('brings every board of the account, so a board that is gone is not kept', async () => {
    vi.stubEnv('PINTEREST_CLIENT_ID', 'id');
    vi.stubEnv('PINTEREST_CLIENT_SECRET', 'secret');
    const scope = new PinterestProvider().scopes.join(',');
    pinterest({
      'POST /oauth/token': [[200, { access_token: 'at', scope }]],
      'GET /user_account': [[200, { id: 'me', username: 'lamps' }]],
      'GET /boards?page_size=25': [[200, { items: [{ id: '1' }, { id: '2' }] }]],
      'GET /boards?page_size=250': [[200, { items: [{ id: '1' }, { id: '2' }], bookmark: 'b' }]],
      'GET /boards?page_size=250&bookmark=b': [[200, { items: [{ id: '3' }], bookmark: null }]],
    });
    const params = { code: 'c', codeVerifier: '', redirectUri: 'https://app.test/cb' };
    expect(await new PinterestProvider().authenticate(params)).toMatchObject({
      metadata: { boardId: '1' },
      validSettings: { boardId: ['1', '2', '3'] },
    });
    vi.unstubAllEnvs();
  });
});

describe('never posts twice', () => {
  it.each<[string, Answer]>([
    ['no answer', new TypeError('fetch failed')],
    ['an error on their side', [500, { code: 0, message: 'Oops' }]],
    ['an answer that cannot be read', [201, '<html>']],
    ['an answer without an id', [201, {}]],
  ])('%s ends the job after one request', async (_name, answer) => {
    pinterest({ 'POST /pins': [answer] });
    // Not a TransientProviderError and not a plain Error: the queue tries those again.
    expect(await publish([image()])).toBeInstanceOf(UnconfirmedPublishError);
    expect(pins()).toHaveLength(1);
  });

  it('asks again only when Pinterest turned the request away', async () => {
    pinterest({
      'POST /pins': [
        [429, { message: 'Slow down' }],
        [201, { id: '900' }],
      ],
    });
    expect(await publish([image()])).toMatchObject({ releaseId: '900' });
    expect(pins()).toHaveLength(2);
  });
});

describe('errors for people', () => {
  it('says that the app has Trial access', async () => {
    const message =
      'Apps with Trial access may not create Pins in production. Use the API Sandbox instead.';
    pinterest({ 'POST /pins': [[403, { code: 29, message }]] });
    const error = await publish([image()]);
    expect(error).toBeInstanceOf(BadBodyError);
    expect(String(error)).toMatch(/still has Trial access at Pinterest.*Standard access/);
  });

  it('passes on what Pinterest says about the pin', async () => {
    pinterest({ 'POST /pins': [[404, { code: 40, message: 'Board not found.' }]] });
    expect(String(await publish([image()]))).toContain('Pinterest: Board not found.');
  });

  it('still sees a login that has ended', async () => {
    pinterest({ 'POST /pins': [[401, { code: 2, message: 'Authentication failed.' }]] });
    expect(await publish([image()])).toBeInstanceOf(RefreshTokenError);
  });
});
