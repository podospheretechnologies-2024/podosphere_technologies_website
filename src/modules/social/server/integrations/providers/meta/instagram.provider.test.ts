import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

async function publish(): Promise<unknown> {
  const result = new InstagramProvider().post(target, item).catch((error: unknown) => error);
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
