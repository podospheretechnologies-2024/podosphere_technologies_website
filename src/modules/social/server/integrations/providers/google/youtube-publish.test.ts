import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { PublishItem, PublishMedia } from '../../core/social-provider.interface';
import {
  BadBodyError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} from '../../core/provider.errors';
import { YouTubeProvider } from './google.provider';

const target = { internalId: 'UC1', accessToken: 'at' };
const file = (type: 'image' | 'video', mimeType: string, content = 'file'): PublishMedia => ({
  type,
  format: 'post',
  mimeType,
  alt: null,
  url: 'https://app.test/file',
  read: async () => Buffer.from(content),
});
const film = (extra: Partial<PublishItem> = {}): PublishItem => ({
  content: 'Winter sale',
  media: [file('video', 'video/mp4')],
  ...extra,
});

const fetchMock = vi.fn();
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const session = () => json({}, 200, { location: 'https://upload.test/1' });
const googleError = (reason: string, status: number, message = 'Google words') =>
  json({ error: { code: status, message, errors: [{ reason, message }] } }, status);

let provider: YouTubeProvider;
beforeEach(() => {
  provider = new YouTubeProvider();
  // No real waiting between two looks at an upload.
  vi.spyOn(provider as unknown as { wait(): Promise<void> }, 'wait').mockResolvedValue();
  vi.stubGlobal('fetch', fetchMock.mockReset());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const metadata = () => JSON.parse(fetchMock.mock.calls[0][1].body);

describe('what a YouTube video is published with', () => {
  async function publish(item: PublishItem) {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(json({ id: 'v' }));
    await provider.post(target, item);
    return metadata();
  }

  it('sends every option, and the whole caption as the description', async () => {
    const youtube = {
      title: 'Our film',
      privacy: 'unlisted' as const,
      tags: ['sale', 'winter coats'],
      madeForKids: false,
      synthetic: true,
    };
    expect(await publish(film({ options: { youtube } }))).toEqual({
      snippet: { title: 'Our film', description: 'Winter sale', tags: ['sale', 'winter coats'] },
      status: {
        privacyStatus: 'unlisted',
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: true,
      },
    });
  });

  it('takes the start of the caption as the title and keeps the rest in the description', async () => {
    const content = `${'a'.repeat(99)}🎉 the end`;
    const { snippet } = await publish(film({ content }));
    expect(snippet).toEqual({ title: 'a'.repeat(99), description: content });
    expect((await publish(film({ content: '' }))).snippet.title).toBe('Video');
  });

  it('replaces < and >, which YouTube refuses', async () => {
    const { snippet } = await publish(film({ content: 'Under <500> only' }));
    expect(snippet).toEqual({ title: 'Under ‹500› only', description: 'Under ‹500› only' });
  });

  it('refuses a description that is too long instead of cutting it', async () => {
    fetchMock.mockReset();
    await expect(provider.post(target, film({ content: 'a'.repeat(5001) }))).rejects.toThrow(
      /at most 5000 characters \(5001 used\)/
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the thumbnail', () => {
  const live = { releaseId: 'v1', releaseUrl: 'https://www.youtube.com/watch?v=v1' };
  const setThumbnail = (thumbnail?: PublishMedia) =>
    provider.afterPublished(target, film({ thumbnail }), live);

  it('waits until the video is saved as published', async () => {
    fetchMock.mockResolvedValueOnce(session()).mockResolvedValueOnce(json({ id: 'v1' }));
    const out = await provider.post(target, film({ thumbnail: file('image', 'image/png') }));
    expect(out).toEqual(live);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockResolvedValueOnce(json({}));
    expect(await setThumbnail(file('image', 'image/png'))).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=v1'
    );
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'image/png' } });
    expect(await init.body.text()).toBe('file');

    fetchMock.mockReset();
    expect(await setThumbnail()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is given up after 30 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    fetchMock.mockImplementation(async (_url, { signal }) => {
      signal?.throwIfAborted();
      return json({});
    });
    expect(await setThumbnail(file('image', 'image/png'))).toMatch(/without its thumbnail/);
    expect(timeout).toHaveBeenCalledWith(30_000);
  });

  it('uploads the first of several videos', async () => {
    fetchMock.mockResolvedValueOnce(session()).mockResolvedValueOnce(json({ id: 'v1' }));
    const media = ['one', 'two'].map((name) => file('video', 'video/mp4', name));
    await provider.post(target, film({ media }));
    expect(await fetchMock.mock.calls[1][1].body.text()).toBe('one');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never fails the post, but says what went wrong', async () => {
    const thumbnail = file('image', 'image/jpeg');
    for (const [answer, reason] of [
      [googleError('forbidden', 403), /without its thumbnail.*youtube\.com\/verify/],
      [googleError('authError', 401), /without its thumbnail.*Connect it again/],
    ] as const) {
      fetchMock.mockReset().mockResolvedValueOnce(answer);
      expect(await setThumbnail(thumbnail)).toMatch(reason);
    }

    fetchMock.mockReset();
    expect(await setThumbnail(file('image', 'image/webp'))).toMatch(/JPG or PNG/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says so when YouTube chose another visibility', async () => {
    fetchMock
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(json({ id: 'v1', status: { privacyStatus: 'private' } }));
    expect((await provider.post(target, film())).warning).toMatch(/YouTube made it private/);
  });
});

describe('an upload whose answer got lost', () => {
  const lost = () => new TypeError('fetch failed');
  const partial = (range?: string) =>
    new Response(null, { status: 308, headers: range ? { range } : {} });
  const uploadStarts = () => fetchMock.mock.calls.filter(([, init]) => init.method === 'POST');

  it('is asked for, not sent again, when YouTube has the video', async () => {
    fetchMock
      .mockResolvedValueOnce(session())
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(json({ id: 'v1' }));
    expect((await provider.post(target, film())).releaseId).toBe('v1');
    const [url, init] = fetchMock.mock.calls[2];
    expect(url).toBe('https://upload.test/1');
    expect(init.headers).toEqual({ 'Content-Range': 'bytes */4' });
    expect(init.body).toBeUndefined();
    expect(uploadStarts()).toHaveLength(1);
  });

  it('goes on with the missing part, to the same address', async () => {
    fetchMock
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(partial('bytes=0-1'))
      .mockResolvedValueOnce(json({ id: 'v1' }));
    expect((await provider.post(target, film())).releaseId).toBe('v1');
    const [url, init] = fetchMock.mock.calls[3];
    expect(url).toBe('https://upload.test/1');
    expect(init.headers['Content-Range']).toBe('bytes 2-3/4');
    expect(await init.body.text()).toBe('le');
    expect(uploadStarts()).toHaveLength(1);
  });

  it('stays unconfirmed, and so is never published again, when YouTube cannot say', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      if (init.method === 'POST') return session();
      // Everything arrived, but there is no video yet.
      if (init.headers['Content-Range']) return partial('bytes=0-3');
      throw lost();
    });
    await expect(provider.post(target, film())).rejects.toBeInstanceOf(UnconfirmedPublishError);
    expect(uploadStarts()).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init.body instanceof Blob)).toHaveLength(1);
  });

  it('gives up after a few parts', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      if (init.method === 'POST') return session();
      if (init.body) throw lost();
      return partial();
    });
    await expect(provider.post(target, film())).rejects.toBeInstanceOf(UnconfirmedPublishError);
    expect(uploadStarts()).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([, init]) => init.body instanceof Blob)).toHaveLength(3);
  });
});

describe('errors of Google', () => {
  const refused = (reason: string, status: number, message?: string) => {
    fetchMock.mockReset().mockResolvedValueOnce(googleError(reason, status, message));
    return expect(provider.post(target, film())).rejects;
  };

  it('are told in plain words', async () => {
    await refused('quotaExceeded', 403).toThrow(/limit of this app for today is used up/);
    await refused('uploadLimitExceeded', 400).toThrow(/Try again in 24 hours/);
    await refused('forbidden', 403).toThrow(/does not allow this for the connected account/);
    await refused('insufficientPermissions', 403).toThrow(/tick every box/);
    await refused('youtubeSignupRequired', 401).toThrow(/has no YouTube channel/);
    await refused('other', 400, 'Over your <a href="/x">quota</a>').toThrow(
      'YouTube: Over your quota'
    );
  });

  it('ask for a reconnect only when that helps', async () => {
    await refused('youtubeSignupRequired', 401).toBeInstanceOf(RefreshTokenError);
    await refused('quotaExceeded', 403).toBeInstanceOf(BadBodyError);
  });

  it('too many requests at once can go again later', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => googleError('rateLimitExceeded', 403));
    const result = expect(provider.post(target, film())).rejects.toBeInstanceOf(
      TransientProviderError
    );
    await vi.runAllTimersAsync();
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

/* The same over a real connection: what Node does with a Blob and with the status 308. */
describe('over a real connection', () => {
  let server: Server;
  const seen: { headers: IncomingMessage['headers']; body: string }[] = [];

  beforeEach(async () => {
    vi.unstubAllGlobals();
    seen.length = 0;
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      seen.push({ headers: request.headers, body: Buffer.concat(chunks).toString() });
      if (seen.length === 1) response.writeHead(503).end();
      else if (seen.length === 2) response.writeHead(308, { Range: 'bytes=0-1' }).end();
      else response.end(JSON.stringify({ id: 'v1' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  it('sends the size of the file and resumes where YouTube stopped', async () => {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const sendVideo = (
      provider as unknown as { sendVideo(u: string, f: Blob, t: string): Promise<unknown> }
    ).sendVideo.bind(provider);
    expect(await sendVideo(url, new Blob(['film']), 'video/mp4')).toEqual({ id: 'v1' });
    expect(seen.map(({ body }) => body)).toEqual(['film', '', 'lm']);
    expect(seen[0].headers).toMatchObject({ 'content-length': '4', 'content-type': 'video/mp4' });
    expect(seen[1].headers).toMatchObject({ 'content-length': '0', 'content-range': 'bytes */4' });
    expect(seen[2].headers).toMatchObject({
      'content-length': '2',
      'content-range': 'bytes 2-3/4',
    });
  });
});
