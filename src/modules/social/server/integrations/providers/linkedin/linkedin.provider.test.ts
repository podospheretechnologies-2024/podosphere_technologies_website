import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./images-to-pdf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./images-to-pdf')>()),
  imagesToPdf: vi.fn(async () => Buffer.from('%PDF')),
}));

import {
  BadBodyError,
  NoAccountsError,
  NotEnoughScopesError,
  RefreshTokenError,
  TransientProviderError,
  UnconfirmedPublishError,
} from '../../core/provider.errors';
import type { PublishItem, PublishMedia } from '../../core/social-provider.interface';
import { ImagePageError, imagesToPdf } from './images-to-pdf';
import { LinkedInPageProvider } from './linkedin-page.provider';
import { LinkedInProvider } from './linkedin.provider';

const REST = 'https://api.linkedin.com/rest';
const target = { internalId: '77', accessToken: 'at' };
const profile = new LinkedInProvider();
const page = new LinkedInPageProvider();

const media = (type: 'image' | 'video'): PublishMedia => ({
  type,
  format: 'post',
  mimeType: type === 'image' ? 'image/jpeg' : 'video/mp4',
  alt: null,
  url: 'https://app.test/file',
  read: async () => Buffer.from('file'),
});
const withMedia = (...types: ('image' | 'video')[]): PublishItem => ({
  content: 'Sale (today)',
  media: types.map(media),
});
const carousel: PublishItem = {
  ...withMedia('image', 'image'),
  options: { linkedin: { asDocument: true, documentTitle: 'Lookbook' } },
};

const fetchMock = vi.fn();
type Answer = [body: unknown, status?: number, headers?: Record<string, string>];
/** Answers in the order of the requests; one more request than answers fails the test. */
const answers = (...list: Answer[]) => {
  for (const [body, status = 200, headers = {}] of list) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers }));
  }
};
const LIVE: Answer = [{}, 201, { 'x-restli-id': 'urn:li:share:1' }];
const NOT_READY: Answer = [{ code: 'MEDIA_ASSET_WAITING_UPLOAD', status: 400 }, 400];
const started = (value: object): Answer => [
  { value: { uploadUrl: 'https://up.test/1', ...value } },
];

/** Method, address and JSON body of every request. */
const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => [
    init?.method ?? 'GET',
    String(url).replace(REST, ''),
    typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  ]);
const paths = () => requests().map(([method, url]) => `${method} ${url}`);
const lastBody = () => requests().at(-1)![2];

/** Skips the waits. */
async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const finish = () => {
    done = true;
  };
  work.then(finish, finish);
  while (!done) await vi.advanceTimersByTimeAsync(1000);
  return work;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('LINKEDIN_CLIENT_ID', 'profile-app');
  vi.stubEnv('LINKEDIN_CLIENT_SECRET', 'profile-secret');
  vi.stubEnv('LINKEDIN_PAGE_CLIENT_ID', 'page-app');
  vi.stubEnv('LINKEDIN_PAGE_CLIENT_SECRET', 'page-secret');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a file that is not ready', () => {
  it('never looks at the image of a personal profile, and tries the post again', async () => {
    answers(started({ image: 'urn:li:image:1' }), [{}], NOT_READY, NOT_READY, LIVE);
    const result = await settle(profile.post(target, withMedia('image')));
    expect(result.releaseId).toBe('urn:li:share:1');
    expect(paths()).toEqual([
      'POST /images?action=initializeUpload',
      'PUT https://up.test/1',
      'POST /posts',
      'POST /posts',
      'POST /posts',
    ]);
  });

  it('gives up after some minutes', async () => {
    answers(started({ image: 'urn:li:image:1' }), [{}]);
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify(NOT_READY[0]), { status: 400 })
    );
    await expect(settle(profile.post(target, withMedia('image')))).rejects.toThrow(/too long/);
    expect(fetchMock.mock.calls.length).toBeLessThan(16);
  });

  it.each([
    ['a server error', () => new Response(JSON.stringify(NOT_READY[0]), { status: 500 })],
    [
      'no answer',
      () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      },
    ],
    ['an answer without the id', () => new Response('{}', { status: 201 })],
  ])('never sends the post twice after %s', async (_name, reply) => {
    answers(started({ image: 'urn:li:image:1' }), [{}]);
    fetchMock.mockImplementation(async () => reply());
    await expect(settle(profile.post(target, withMedia('image')))).rejects.toThrow(
      UnconfirmedPublishError
    );
    expect(paths().filter((path) => path === 'POST /posts')).toHaveLength(1);
  });

  it('does not try again when LinkedIn refuses the post for another reason', async () => {
    for (const code of ['MEDIA_ASSET_PROCESSING_FAILED', 'DUPLICATE_POST']) {
      fetchMock.mockReset();
      answers(started({ image: 'urn:li:image:1' }), [{}], [{ code }, 400]);
      await expect(settle(profile.post(target, withMedia('image')))).rejects.toThrow(BadBodyError);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    }
  });

  it('waits for the image of a page, which that login may read', async () => {
    answers(
      started({ image: 'urn:li:image:1' }),
      [{}],
      [{ status: 'PROCESSING' }],
      [{ status: 'AVAILABLE' }],
      LIVE
    );
    await settle(page.post(target, withMedia('image')));
    expect(paths().filter((path) => path.startsWith('GET'))).toHaveLength(2);
    expect(lastBody()).toMatchObject({
      author: 'urn:li:organization:77',
      commentary: 'Sale \\(today\\)',
      content: { media: { id: 'urn:li:image:1' } },
    });
  });

  it('posts a video also when LinkedIn does not let the login read its status', async () => {
    const part = (firstByte: number, lastByte: number) => ({
      uploadUrl: `https://up.test/${firstByte}`,
      firstByte,
      lastByte,
    });
    answers(
      started({
        video: 'urn:li:video:1',
        uploadToken: '',
        uploadInstructions: [part(0, 1), part(2, 3)],
      }),
      [{}, 200, { etag: '"a"' }],
      [{}, 200, { etag: 'b' }],
      [{}],
      [{ code: 'ACCESS_DENIED' }, 403],
      NOT_READY,
      LIVE
    );
    await settle(profile.post(target, withMedia('video')));
    expect(requests()[3]).toEqual([
      'POST',
      '/videos?action=finalizeUpload',
      {
        finalizeUploadRequest: {
          video: 'urn:li:video:1',
          uploadToken: '',
          uploadedPartIds: ['a', 'b'],
        },
      },
    ]);
    expect(await (fetchMock.mock.calls[2][1].body as Blob).text()).toBe('le');
    expect(lastBody().content).toEqual({ media: { id: 'urn:li:video:1' } });
  });

  it('converts an image type that LinkedIn does not take', async () => {
    const create = { width: 4, height: 4, channels: 3 as const, background: 'red' };
    const webp = await sharp({ create }).webp().toBuffer();
    answers(started({ image: 'urn:li:image:1' }), [{}], LIVE);
    const image = { ...media('image'), mimeType: 'image/webp', read: async () => webp };
    vi.useRealTimers();
    await profile.post(target, { content: 'Hi', media: [image] });
    const { headers, body } = fetchMock.mock.calls[1][1];
    expect(headers['Content-Type']).toBe('image/jpeg');
    expect((await sharp(body).metadata()).format).toBe('jpeg');
  });

  it('reads a video from disk part by part, never as a whole', async () => {
    const uploadInstructions = [
      { uploadUrl: 'https://up.test/0', firstByte: 0, lastByte: 1 },
      { uploadUrl: 'https://up.test/2', firstByte: 2, lastByte: 3 },
    ];
    answers(
      started({ video: 'urn:li:video:1', uploadInstructions }),
      [{}, 200, { etag: 'a' }],
      [{}, 200, { etag: 'b' }],
      [{}],
      [{ status: 'AVAILABLE' }],
      LIVE
    );
    const read = vi.fn();
    const video = { ...media('video'), read, open: async () => new Blob(['film']) };
    await settle(profile.post(target, { content: 'Hi', media: [video] }));
    expect(read).not.toHaveBeenCalled();
    expect(requests()[0][2].initializeUploadRequest.fileSizeBytes).toBe(4);
    const parts = fetchMock.mock.calls.slice(1, 3).map(([, init]) => init.body as Blob);
    expect(await Promise.all(parts.map((part) => part.text()))).toEqual(['fi', 'lm']);
  });

  it('starts over when the upload address ran out, and keeps the channel connected', async () => {
    answers(started({ image: 'urn:li:image:1' }), [{}, 401]);
    await expect(settle(profile.post(target, withMedia('image')))).rejects.toThrow(
      TransientProviderError
    );
  });
});

describe('several images', () => {
  it('go out as one post with every image', async () => {
    answers(
      started({ image: 'urn:li:image:1' }),
      [{}],
      started({ image: 'urn:li:image:2' }),
      [{}],
      LIVE
    );
    await settle(profile.post(target, withMedia('image', 'image')));
    expect(lastBody().content).toEqual({
      multiImage: { images: [{ id: 'urn:li:image:1' }, { id: 'urn:li:image:2' }] },
    });
  });

  it.each([
    [profile, 'urn:li:person:77'],
    [page, 'urn:li:organization:77'],
  ])('go out as one document with a title', async (provider, owner) => {
    answers(started({ document: 'urn:li:document:1' }), [{}], [{ status: 'AVAILABLE' }], LIVE);
    await settle(provider.post(target, carousel));
    expect(imagesToPdf).toHaveBeenCalledWith(carousel.media, 'Lookbook');
    expect(requests()[0]).toEqual([
      'POST',
      '/documents?action=initializeUpload',
      { initializeUploadRequest: { owner } },
    ]);
    expect(fetchMock.mock.calls[1][1].headers['Content-Type']).toBe('application/pdf');
    expect(lastBody().content).toEqual({ media: { id: 'urn:li:document:1', title: 'Lookbook' } });
  });

  it('names the document after the text as written, not after its tracked links', async () => {
    answers(started({ document: 'urn:li:document:1' }), [{}], [{ status: 'AVAILABLE' }], LIVE);
    const content = 'https://app.test/l/abcd1234';
    const written = { content, writtenContent: 'https://asha.in/diwali' };
    await settle(
      page.post(target, { ...carousel, ...written, options: { linkedin: { asDocument: true } } })
    );
    expect(lastBody().commentary).toContain('app.test');
    expect(lastBody().content).toMatchObject({ media: { title: 'https://asha.in/diwali' } });
  });

  it('says which image of the document is wrong, before anything is uploaded', async () => {
    vi.mocked(imagesToPdf).mockRejectedValueOnce(new ImagePageError('Image 2 is damaged'));
    await expect(settle(page.post(target, carousel))).rejects.toThrow(
      new BadBodyError('linkedin-page', 'Image 2 is damaged')
    );
    await expect(
      settle(page.post(target, { ...carousel, media: [media('image')] }))
    ).rejects.toThrow(/2 to 20 images/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('a comment', () => {
  it('is plain text, written by the page', async () => {
    answers([{ commentUrn: 'urn:li:comment:(urn:li:activity:1,2)' }, 201]);
    const thread = { rootReleaseId: 'urn:li:share:1', parentReleaseId: 'urn:li:share:1' };
    await settle(page.comment(target, thread, { content: 'Shop (now) #sale_1', media: [] }));
    expect(requests()).toEqual([
      [
        'POST',
        '/socialActions/urn%3Ali%3Ashare%3A1/comments',
        {
          actor: 'urn:li:organization:77',
          object: 'urn:li:share:1',
          message: { text: 'Shop (now) #sale_1' },
        },
      ],
    ]);
  });

  it('is not written again when LinkedIn answers without its id', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 201 }));
    const thread = { rootReleaseId: 'urn:li:share:1', parentReleaseId: 'urn:li:share:1' };
    await expect(
      settle(profile.comment(target, thread, { content: 'Hi', media: [] }))
    ).rejects.toThrow(UnconfirmedPublishError);
  });
});

describe('errors people can read', () => {
  const text = { content: 'Hi', media: [] };

  it('a retired API version', async () => {
    answers([{ code: 'NONEXISTENT_VERSION' }, 426]);
    const failed = settle(profile.post(target, text));
    await expect(failed).rejects.toThrow(BadBodyError);
    await expect(failed).rejects.toThrow(/retired the version/);
  });

  it('a login that ended', async () => {
    answers([{ code: 'EXPIRED_ACCESS_TOKEN' }, 401]);
    const failed = settle(page.post(target, text));
    await expect(failed).rejects.toThrow(RefreshTokenError);
    await expect(failed).rejects.toThrow(/Reconnect the channel/);
  });

  it('wrong keys of the app', async () => {
    answers([{ error: 'invalid_client' }, 401]);
    await expect(
      settle(page.authenticate({ code: 'c', codeVerifier: '', redirectUri: 'https://app.test/cb' }))
    ).rejects.toThrow(/LINKEDIN_PAGE_CLIENT_ID/);
  });
});

describe('connecting company pages', () => {
  const params = { code: 'c', codeVerifier: '', redirectUri: 'https://app.test/cb' };
  const token = (scope = page.scopes.join(',')): Answer => [
    { access_token: 'page-token', expires_in: 5_184_000, scope },
  ];
  const acl = (id: string, role = 'ADMINISTRATOR', state = 'APPROVED') => ({
    role,
    state,
    organization: `urn:li:organization:${id}`,
  });

  it('asks its own app for the page permissions only', async () => {
    const { url, state } = await page.generateAuthUrl('https://app.test/cb');
    const query = new URL(url).searchParams;
    expect(query.get('client_id')).toBe('page-app');
    expect(query.get('scope')).toBe(
      'w_organization_social r_organization_social rw_organization_admin'
    );
    expect(query.get('state')).toBe(state);
    const personal = new URL((await profile.generateAuthUrl('https://app.test/cb')).url);
    expect(personal.searchParams.get('client_id')).toBe('profile-app');
    expect(personal.searchParams.get('scope')).toBe('openid profile w_member_social');
  });

  it('lists every page the person may post for, once, with name and logo', async () => {
    const logo = 'urn:li:digitalmediaAsset:L1';
    answers(
      token(),
      [
        {
          elements: [
            acl('1'),
            acl('1', 'DIRECT_SPONSORED_CONTENT_POSTER'),
            acl('2', 'CONTENT_ADMINISTRATOR'),
            acl('3', 'ANALYST'),
            acl('4', 'ADMINISTRATOR', 'REVOKED'),
            {
              role: 'ADMINISTRATOR',
              state: 'APPROVED',
              organization: 'urn:li:organizationBrand:5',
            },
          ],
        },
      ],
      [
        {
          results: {
            1: { localizedName: 'Lamps', vanityName: 'lamps', logoV2: { cropped: logo } },
          },
        },
      ],
      [{ results: { 2: { localizedName: 'Shoes' } } }],
      [{ results: { 'urn:li:image:L1': { downloadUrl: 'https://media.licdn.test/1' } } }]
    );
    const pages = await settle(page.authenticate(params));
    const shared = {
      accessToken: 'page-token',
      refreshToken: undefined,
      expiresIn: 5_184_000,
      grantedScopes: [...page.scopes],
    };
    expect(pages).toEqual([
      {
        ...shared,
        internalId: '1',
        name: 'Lamps',
        username: 'lamps',
        picture: 'https://media.licdn.test/1',
      },
      { ...shared, internalId: '2', name: 'Shoes', username: undefined, picture: undefined },
    ]);
    expect(paths().slice(1)).toEqual([
      'GET /organizationAcls?q=roleAssignee&state=APPROVED&count=100&start=0',
      'GET /organizations?ids=List(1,2)',
      'GET /organizationsLookup?ids=List(2)',
      'GET /images?ids=List(urn%3Ali%3Aimage%3AL1)',
    ]);
  });

  it('reads on when there are more than 100 roles', async () => {
    const many = Array.from({ length: 100 }, () => acl('1'));
    answers(token(), [{ elements: many }], [{ elements: [acl('2')] }], [{}, 403], [{}, 403]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pages = await settle(page.authenticate(params));
    // Without names the pages can still be told apart and connected.
    expect(pages.map(({ name }) => name)).toEqual(['LinkedIn Page 1', 'LinkedIn Page 2']);
  });

  it('says so when there is no page or a permission is missing', async () => {
    answers(token(), [{ elements: [acl('3', 'ANALYST')] }]);
    await expect(settle(page.authenticate(params))).rejects.toThrow(NoAccountsError);
    answers(token('w_organization_social'));
    await expect(settle(page.authenticate(params))).rejects.toThrow(NotEnoughScopesError);
  });

  it('renews a login where LinkedIn gives refresh tokens', async () => {
    answers([{ access_token: 'new', expires_in: 60 }]);
    expect(await settle(page.refreshToken('rt'))).toMatchObject({
      accessToken: 'new',
      refreshToken: 'rt',
      expiresIn: 60,
    });
    expect(fetchMock.mock.calls[0][1].body.get('client_id')).toBe('page-app');
  });
});
