import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { PublishItem, PublishMedia } from '../core/social-provider.interface';
import { YouTubeProvider } from './google/google.provider';
import { LinkedInProvider } from './linkedin/linkedin.provider';
import { PinterestProvider } from './pinterest/pinterest.provider';

/*
 * What each platform is asked for a post without channel options. This must never change by adding
 * an option: posts that are already scheduled go out this way.
 */
const media = (type: 'image' | 'video', mimeType: string): PublishMedia => ({
  type,
  format: 'post',
  mimeType,
  alt: null,
  url: 'https://app.test/file',
  read: async () => Buffer.from('file'),
});
const text = 'Our winter sale\nStarts today';
const image: PublishItem = { content: text, media: [media('image', 'image/jpeg')] };
const film: PublishItem = { content: text, media: [media('video', 'video/mp4')] };

const fetchMock = vi.fn();
const answer = (body: unknown, headers: Record<string, string> = {}) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { headers }));
/** Method, address and JSON body of every request. */
const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => [
    init?.method ?? 'GET',
    String(url),
    typeof init?.body === 'string' ? JSON.parse(init.body) : null,
  ]);

beforeEach(() => vi.stubGlobal('fetch', fetchMock.mockReset()));
afterEach(() => vi.unstubAllGlobals());

describe('a post without channel options', () => {
  it('on YouTube', async () => {
    answer({}, { location: 'https://upload.test/1' });
    answer({ id: 'v1' });
    await new YouTubeProvider().post({ internalId: 'UC1', accessToken: 'at' }, film);
    expect(requests()).toEqual([
      [
        'POST',
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        { snippet: { title: text, description: text }, status: { privacyStatus: 'public' } },
      ],
      ['PUT', 'https://upload.test/1', null],
    ]);
  });

  it('on Pinterest', async () => {
    answer({ id: 'p1' });
    const target = { internalId: 'me', accessToken: 'at', settings: { boardId: 'board-1' } };
    await new PinterestProvider().post(target, image);
    expect(requests()).toEqual([
      [
        'POST',
        'https://api.pinterest.com/v5/pins',
        {
          board_id: 'board-1',
          title: 'Our winter sale',
          description: text,
          media_source: { source_type: 'image_url', url: 'https://app.test/file' },
        },
      ],
    ]);
  });

  it('on Pinterest with several images: only the first one goes out', async () => {
    answer({ id: 'p1' });
    const target = { internalId: 'me', accessToken: 'at', settings: { boardId: 'board-1' } };
    const second = { ...media('image', 'image/jpeg'), url: 'https://app.test/second' };
    await new PinterestProvider().post(target, { ...image, media: [...image.media, second] });
    expect(requests()).toEqual([
      [
        'POST',
        'https://api.pinterest.com/v5/pins',
        {
          board_id: 'board-1',
          title: 'Our winter sale',
          description: text,
          media_source: { source_type: 'image_url', url: 'https://app.test/file' },
        },
      ],
    ]);
  });

  // Changed on purpose in December 2026: a personal login may not read /rest/images, so the image is
  // not looked at between the upload and the post, and LinkedIn retires version 202601.
  it('on LinkedIn', async () => {
    answer({ value: { uploadUrl: 'https://upload.test/2', image: 'urn:li:image:1' } });
    answer({});
    answer({}, { 'x-restli-id': 'urn:li:share:1' });
    await new LinkedInProvider().post({ internalId: 'me', accessToken: 'at' }, image);
    expect(requests()).toEqual([
      [
        'POST',
        'https://api.linkedin.com/rest/images?action=initializeUpload',
        { initializeUploadRequest: { owner: 'urn:li:person:me' } },
      ],
      ['PUT', 'https://upload.test/2', null],
      [
        'POST',
        'https://api.linkedin.com/rest/posts',
        {
          author: 'urn:li:person:me',
          commentary: text,
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          content: { media: { id: 'urn:li:image:1' } },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        },
      ],
    ]);
    const versions = fetchMock.mock.calls.map(([, init]) => init.headers['LinkedIn-Version']);
    expect(versions).toEqual(['202611', undefined, '202611']);
  });
});
